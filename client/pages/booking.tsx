import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { useAuth } from '../lib/auth/AuthProvider';
import { getSupabaseClient } from '../lib/supabase/client';
import { loginUrl } from '../lib/safeRedirect';
import { getListingFeedCache } from '../lib/listingFeedCache';
import { NO_CONTACT } from '../lib/reachOut/reachOut';
import { loadListingVideo, getCachedVideo, type ListingVideo } from '../lib/media/listingVideo';
import { useListingLike } from '../lib/listings/listingLikes';
import { recordListingEvent } from '../lib/analytics/listingEvents';
import {
  bookingFailureText, bookingKind, EMPTY_CALENDAR, bookingPageError, bookingPayload, isOwnListing, fetchCalendar, fetchDocuments, fetchReviews, forgetListingBundle,
  loadListingBundle, MESSAGES, openConversation, peekExtras, peekListingBundle, rememberExtras, sendTableRequest,
  type CalendarDates, type DocumentsResult, type ListingBundle, type ReviewsResult, type StayChoice, type TableRequest,
} from '../lib/booking/bookingListing';
import { resolveAvatarUrl, resolveStoredPhotoUrl } from '../components/resolveStoredPhotoUrl';
import BookingGallery from '../components/booking/BookingGallery';
import ListingDetails, { ListingReviews, ratingInfo } from '../components/booking/ListingDetails';
import ListingMap from '../components/booking/ListingMap';
import ListingLinks from '../components/booking/ListingLinks';
import BookingWidget from '../components/booking/BookingWidget';
import { TableReservationDialog } from '../components/booking/ReservationDialogs';
import { BOOKING_STYLES } from '../components/booking/bookingStyles';
import BookingBar from '../components/booking/BookingBar';
import TrailNav, { TRAIL_STYLES } from '../components/marketplace/TrailNav';
import { crumbs, decodeTrail, marketplaceHref } from '../lib/marketplace/drilldown';
import { sideOfCategory } from '../lib/marketplace/sides';
import { CATEGORY_LABELS } from '../lib/marketplace/marketplace';

// Booking (migrated from legacy-pages/booking.html): one listing's details
// and its booking widget. On phones a bar at the bottom shows the price and
// scrolls to the widget. Identity comes from AuthProvider. The page shows
// as soon as the listing is loaded (kept for two minutes per account, so a
// revisit shows at once); reviews, documents, the video, likes and the open
// dates load alongside and fill in place. The open dates are always read again.

function Skeleton() {
  return (
    <div id="skeleton" className="skel-shell">
      <div>
        <div className="skel skel-gallery" />
        <div className="skel skel-line tall w-60" />
        <div className="skel skel-line w-40" style={{ marginBottom: '.6rem' }} />
        <div style={{ display: 'flex', alignItems: 'center', gap: '.7rem', marginBottom: '.7rem' }}>
          <div className="skel skel-avatar" />
          <div style={{ flex: 1 }}><div className="skel skel-line w-40" /></div>
        </div>
        <div className="skel skel-line w-100" />
        <div className="skel skel-line w-90" />
        <div className="skel skel-line w-60" />
      </div>
      <div className="skel-card">
        <div className="skel skel-line tall w-60" />
        <div className="skel-cal-grid">
          {Array.from({ length: 14 }, (_, index) => <div className="skel skel-cal-cell" key={index} />)}
        </div>
        <div className="skel skel-button" />
      </div>
    </div>
  );
}

export default function BookingPage() {
  const router = useRouter();
  const { status, user, session, profile } = useAuth();
  const client = getSupabaseClient();
  const userId = user?.id || null;
  const token = session?.access_token || null;
  const role: 'host' | 'client' | null = profile ? (profile.role === 'host' ? 'host' : 'client') : null;
  const listingId = typeof router.query.listing === 'string' && router.query.listing ? router.query.listing : null;
  // Opened from a Marketplace category or step: the breadcrumb back to it.
  const trail = useMemo(() => {
    const from = decodeTrail(router.query.trail, (key) => Object.prototype.hasOwnProperty.call(CATEGORY_LABELS, key));
    return from ? crumbs(from.category, CATEGORY_LABELS[from.category], from.path) : [];
  }, [router.query.trail]);

  const [bundle, setBundle] = useState<ListingBundle | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reviews, setReviews] = useState<ReviewsResult | null>(null);
  const [documents, setDocuments] = useState<DocumentsResult | null>(null);
  const [video, setVideo] = useState<ListingVideo | null>(null);
  const [calendar, setCalendar] = useState<CalendarDates | null>(null);
  const [messaging, setMessaging] = useState(false);
  const [tableOpen, setTableOpen] = useState(false);
  // The table form starts with the guest's phone, read when first opened.
  const [phone, setPhone] = useState<string | null>(null);
  // A short message at the bottom of the screen (a chat that could not start).
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<number | null>(null);
  const showNotice = useCallback((text: string) => {
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    setNotice(text);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 4000);
  }, []);
  useEffect(() => () => { if (noticeTimer.current) window.clearTimeout(noticeTimer.current); }, []);

  useEffect(() => {
    if (status === 'signed-out') void router.replace(loginUrl(router.asPath));
  }, [status, router]);

  // The listing: from the cache when visited recently, else one load.
  useEffect(() => {
    if (!client || !userId || !listingId) return undefined;
    let active = true;
    setLoadFailed(false);
    setBundle(peekListingBundle(userId, listingId));
    loadListingBundle(client, userId, listingId).then((next) => { if (active) setBundle(next); }, (error: unknown) => {
      console.error('Booking: the listing could not be loaded:', error);
      if (active) setLoadFailed(true);
    });
    return () => { active = false; };
  }, [client, userId, listingId]);

  const listing = bundle ? bundle.listing : null;
  // The listing's own side (Stays or Properties), or /marketplace, which opens the guest's.
  const browseHref = marketplaceHref('all', [], {}, sideOfCategory(listing && listing.category));
  const pageError = !router.isReady || !userId || !role ? null
    : !listingId ? MESSAGES.noListing
    : loadFailed ? MESSAGES.loadFailed
    : bundle ? bookingPageError(bundle) : null;
  const showable = Boolean(listing && !pageError);
  // The owner sees the page as guests do, with notes instead of the actions.
  const isOwner = Boolean(listing && isOwnListing(listing, userId));
  const kind = useMemo(() => (listing ? bookingKind(listing) : null), [listing]);

  // Everything else, in parallel once the listing can be shown.
  useEffect(() => {
    if (!showable || !client || !userId || !listingId || !kind) return undefined;
    let active = true;
    const cached = peekExtras(userId, listingId);
    setReviews(cached.reviews || null);
    setDocuments(cached.documents || null);
    setVideo(getCachedVideo(listingId) || null);
    setCalendar(null);
    if (!cached.reviews) {
      void fetchReviews(listingId).then((result) => { if (active) { setReviews(result); rememberExtras(userId, listingId, { reviews: result }); } });
    }
    if (!cached.documents) {
      void fetchDocuments(listingId, token).then((result) => { if (active) { setDocuments(result); rememberExtras(userId, listingId, { documents: result }); } });
    }
    void loadListingVideo(listingId, token).then((result) => { if (active) setVideo(result); });
    if (kind.isShortStay) {
      fetchCalendar(client, listingId).then((dates) => { if (active) setCalendar(dates); }, (error: unknown) => {
        console.error('Booking: open dates could not be loaded:', error);
        if (active) setCalendar(EMPTY_CALENDAR);
      });
    }
    return () => { active = false; };
    // Once per listing; the token refreshing doesn't reload anything.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showable, client, userId, listingId, kind]);

  const like = useListingLike(showable ? client : null, showable ? listingId : null);

  // A listing view for the host's analytics, once the listing is on screen.
  // The database skips the host's own views and repeats.
  useEffect(() => {
    if (showable && listingId) recordListingEvent(client, listingId, 'view');
  }, [showable, client, listingId]);

  const messageHost = useCallback(async () => {
    if (!client || !listing || !userId || isOwner) return;
    setMessaging(true);
    try {
      void router.push(await openConversation(listing));
    } catch (error) {
      console.error('Booking: the chat could not start:', error);
      showNotice("We couldn't open the chat. Please try again.");
    } finally {
      setMessaging(false);
    }
  }, [client, listing, userId, router, isOwner, showNotice]);

  const book = useCallback(async (choice: StayChoice, total: number): Promise<string | null> => {
    if (!client || !listing || !kind || !userId) return 'Not signed in.';
    if (isOwner) return MESSAGES.ownListing(listing);
    // The database tells the host (booking notifications are created with the booking).
    const { error } = await client.from('bookings').insert(bookingPayload(listing, kind, userId, total, choice));
    if (error) return bookingFailureText(error.message);
    // Booking availability is reflected by the next feed revalidation.
    const feed = getListingFeedCache();
    if (feed) feed.invalidateAll();
    forgetListingBundle(userId, listing.id);
    return null;
  }, [client, listing, kind, userId, isOwner]);

  const openTable = useCallback(async () => {
    if (phone === null && client && userId) {
      const { data } = await client.from('profiles').select('phone').eq('id', userId).maybeSingle();
      setPhone(((data as { phone?: string | null } | null) && (data as { phone?: string | null }).phone) || '');
    }
    setTableOpen(true);
  }, [phone, client, userId]);

  const closeTable = useCallback(() => setTableOpen(false), []);

  // The listing opened in a tab of its own: ✕ closes it. A tab the browser
  // will not let the page close (one with pages behind it) goes to the list.
  const closeGallery = useCallback(() => {
    window.close();
    if (!window.closed) void router.push(browseHref);
  }, [router, browseHref]);

  // Computers: a booking card taller than the window sticks by its bottom
  // (CSS reads --side-top), so its button is always in reach.
  useEffect(() => {
    const side = document.getElementById('col-side');
    const shell = side && side.closest<HTMLElement>('.page-shell');
    if (!side || !shell || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => side.style.setProperty('--side-top', `${Math.min(20, shell.clientHeight - side.offsetHeight - 20)}px`));
    observer.observe(side);
    observer.observe(shell);
    return () => observer.disconnect();
  }, [showable]);

  const photoUrls = useMemo(() => (listing && listing.listing_photos || [])
    .map((photo) => resolveStoredPhotoUrl(photo.storage_path, 'listing-photos', client))
    .filter((url): url is string => Boolean(url)), [listing, client]);
  const resolveAvatar = useCallback((value: string | null | undefined) => resolveAvatarUrl(value, client), [client]);
  const galleryVideo = video && video.videoUrl ? { videoUrl: video.videoUrl, thumbnailUrl: video.thumbnailUrl } : null;

  return (
    <>
      <Head>
        <title>{listing ? `${listing.title} · VaRoom` : 'Book · VaRoom'}</title>
      </Head>
      <style dangerouslySetInnerHTML={{ __html: BOOKING_STYLES + TRAIL_STYLES }} />
      <div className="page-shell booking-page">
        {showable && listing && kind && <BookingBar listing={listing} kind={kind} photoUrl={photoUrls[0] || null} />}
        <div className="main-shell">
          {!showable && !pageError && <Skeleton />}
          <div id="booking-page" style={{ display: showable ? 'block' : 'none', height: '100%' }}>
            {showable && listing && kind && (
              <div className="content-grid">
                <div className="booking-top">
                  <div className="col-main" id="col-main">
                    {trail.length > 0 && <TrailNav crumbs={trail} current={listing.title} />}
                    <BookingGallery title={listing.title} photoUrls={photoUrls} video={galleryVideo} like={like} onToggleLike={like.toggle} onClose={closeGallery} />
                    <ListingDetails
                      listing={listing}
                      kind={kind}
                      reviews={reviews}
                      hostAvatarUrl={resolveAvatar(listing.host.avatar_url)}
                      contact={bundle ? bundle.contact : NO_CONTACT}
                      isOwner={isOwner}
                      messaging={messaging}
                      onMessageHost={() => { void messageHost(); }}
                    />
                  </div>
                  <div className="col-side" id="col-side">
                    <BookingWidget
                      listing={listing}
                      kind={kind}
                      rating={ratingInfo(reviews)}
                      calendar={calendar}
                      documents={documents}
                      dining={bundle ? bundle.diningConfig : null}
                      isOwner={isOwner}
                      onBook={book}
                      onOpenTable={() => { void openTable(); }}
                      onMessageHost={() => { void messageHost(); }}
                    />
                  </div>
                </div>
                <div className="col-wide">
                  <ListingMap listingId={listing.id} />
                  <ListingReviews kind={kind} reviews={reviews} resolveAvatar={resolveAvatar} />
                </div>
                <ListingLinks saleOnly={kind.isPropertySaleOnly} />
              </div>
            )}
          </div>
          {pageError && (
            <div id="page-error" className="page-error" role="alert">
              <p>{pageError}</p>
              <button type="button" className="page-error-btn" onClick={() => { void router.push(browseHref); }}>Explore spaces</button>
            </div>
          )}
        </div>
        <div className={`booking-toast${notice ? ' show' : ''}`} role="status" aria-live="polite">{notice || ''}</div>
      </div>
      {tableOpen && !isOwner && listing && bundle && bundle.diningConfig && (
        <div className="booking-layer booking-page">
        <TableReservationDialog
          listingId={listing.id}
          dining={bundle.diningConfig}
          clientName={profile?.full_name || ''}
          clientPhone={phone || ''}
          onSend={(request: TableRequest) => (token ? sendTableRequest(request, token) : Promise.resolve('Network error — please try again.'))}
          onClose={closeTable}
        />
        </div>
      )}
    </>
  );
}

