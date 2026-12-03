import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { ChevronDown, Mail, MessageCircle, MessagesSquare, Pencil } from 'lucide-react';
import { useAuth } from '../../lib/auth/AuthProvider';
import { getSupabaseClient } from '../../lib/supabase/client';
import { loginUrl } from '../../lib/safeRedirect';
import {
  hostProfilePath, isPrivateProfileError, loadHostCardListings, loadHostContact, loadHostProfile, loadHostReviews, peek, peekHostProfile, toProfileListing,
  type HostProfileRow, type HostReview, type ReviewSummary,
} from '../../lib/profile/hostProfile';
import { NICHE_LABELS } from '../../lib/profile/profilePage';
import { hostChatPath } from '../../lib/profile/hostChat';
import { toggleBookmark } from '../../lib/bookmarks/bookmarks';
import { useSavedListingIds } from '../../lib/bookmarks/useSavedListingIds';
import { NO_CONTACT, profileMailtoHref, profileWhatsappHref, type ListingContact } from '../../lib/reachOut/reachOut';
import { usePresence } from '../../lib/motion/usePresence';
import { DURATION, exitMs } from '../../lib/motion/tokens';
import { cardLocation, normalizeListingTitle, type MarketplaceListing } from '../../lib/marketplace/marketplace';
import { orderedPhotos } from '../../lib/listings/photoOrder';
import { resolveAvatarUrl, resolveStoredPhotoUrl, PHOTO_WIDTH } from '../resolveStoredPhotoUrl';
import MarketplaceCard from '../marketplace/MarketplaceCard';
import { useCardGrid } from '../marketplace/useCardGrid';
import { listingCardStyles } from '../listings/listingCardStyles';
import PrivateProfileNotice from './PrivateProfileNotice';
import ProfileHero from './ProfileHero';
import ProfileFigures, { hostFigures } from './ProfileFigures';
import Stars from './Stars';
import { HOST_PROFILE_STYLES } from './hostProfileStyles';
import ProfileCategoryNav, { type ProfileTab } from './ProfileCategoryNav';

// A host's public profile: varoom.co.ke/<username> (or /host/<id> for a host
// without a username). One page for every visitor, merged from the in-app
// host view and the shared-link public page:
// - Signed in: the account's own shell (host or client sidebar) from _app,
//   which stays mounted while moving between pages.
// - Signed out: no app sidebar; a sign-in rail (desktop) and a sign-in sheet
//   (phones) bring the visitor back here once signed in.
// - The host: an Edit profile link, the banner editor and the category manager.
//
// The page leads with the host's best photo (ProfileHero), then three figures,
// the bio, the category tabs, the listing cards, one review and the contact
// dock. Listings use the Marketplace card: about 280px wide on larger screens
// (the first of three or more spans two columns), one full-width card per row
// on phones (useCardGrid's one ResizeObserver). Profile, listings and reviews
// are cached per viewer and reused when the visitor comes back; reviews update
// live while the page is open.

/** Phones: one card per row and the compact header (same width as the header's own rules). */
const MOBILE_QUERY = '(max-width: 760px)';

/** The sign-in sheet opens in 250 ms and closes about 20% faster. */
const SHEET_EXIT_MS = exitMs(DURATION.standard);

/** A review worth quoting has something to say. */
const QUOTABLE_LENGTH = 40;

/**
 * The Marketplace card's styles for this page, with the page tokens they use.
 * A plain style element (as on Marketplace): styled-jsx drops interpolated CSS.
 */
const CARD_STYLES = `
  .host-profile-cards{ --ink:var(--host-profile-text); --paper:var(--host-profile-page); --font-display:-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
  .host-profile-cards .card, .host-profile-cards .card *{ margin:0; padding:0; box-sizing:border-box; }
  .host-profile-cards .card button{ font-family:inherit; }
  ${listingCardStyles('.host-profile-cards')}
  /* The host's first space leads the grid: two columns wide, in a wider crop.
     Only with three columns or more, and only with enough cards to fill the
     row, so no gap is left beside it. */
  @media (min-width: 761px){
    .host-profile-cards .grid.has-feature[data-cols="3"] > .card:first-child,
    .host-profile-cards .grid.has-feature[data-cols="4"] > .card:first-child{ grid-column:span 2; aspect-ratio:16/10; }
  }
  @media ${MOBILE_QUERY}{
    /* One full-width card per row (useCardGrid sets one column too). */
    .host-profile-cards .grid{ grid-template-columns:minmax(0,1fr); }
  }
`;

function GoogleIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" aria-hidden="true">
      <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.9c1.7-1.57 2.7-3.88 2.7-6.62z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.9-2.26c-.8.54-1.84.86-3.06.86-2.35 0-4.34-1.59-5.05-3.72H.96v2.33A9 9 0 0 0 9 18z" />
      <path fill="#FBBC05" d="M3.95 10.7A5.4 5.4 0 0 1 3.67 9c0-.59.1-1.17.28-1.7V4.97H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.03l2.99-2.33z" />
      <path fill="#EA4335" d="M9 3.58c1.32 0 2.51.46 3.44 1.35l2.58-2.58C13.46.89 11.43 0 9 0A9 9 0 0 0 .96 4.97l2.99 2.33C4.66 5.17 6.65 3.58 9 3.58z" />
    </svg>
  );
}

function ProfileSkeleton() {
  return (
    <div className="host-profile-skeleton" role="status" aria-label="Loading host profile" aria-busy="true">
      <span className="host-profile-skeleton-sr">Loading host profile</span>
      <div className="host-profile-skeleton-hero" aria-hidden="true">
        <div className="host-profile-skeleton-identity">
          <div className="host-profile-skeleton-avatar" />
          <div className="host-profile-skeleton-details">
            <div className="host-profile-skeleton-line host-profile-skeleton-name" />
            <div className="host-profile-skeleton-line host-profile-skeleton-handle" />
          </div>
        </div>
      </div>
      <div className="host-profile-skeleton-figures" aria-hidden="true">
        {[0, 1, 2].map((item) => (
          <div className="host-profile-skeleton-figure-cell" key={item}><div className="host-profile-skeleton-figure" /></div>
        ))}
      </div>
      <div className="host-profile-skeleton-body" aria-hidden="true">
        <div className="host-profile-skeleton-line host-profile-skeleton-bio" />
        <div className="host-profile-skeleton-line host-profile-skeleton-bio-short" />
        <div className="host-profile-skeleton-tabs">
          <div className="host-profile-skeleton-line" />
          <div className="host-profile-skeleton-line" />
          <div className="host-profile-skeleton-line" />
        </div>
        <div className="host-profile-skeleton-grid">
          {[0, 1, 2, 3].map((item) => <div className="host-profile-skeleton-card" key={item} />)}
        </div>
      </div>
    </div>
  );
}

/**
 * The listing cards. Its own component so the grid's size observer starts
 * when the grid appears (after loading, and when returning from Reviews).
 */
function ListingGrid({ listings, empty, saved, token, onOpen, onSave }: {
  listings: MarketplaceListing[];
  empty: string;
  saved: ReadonlySet<string>;
  token: string | null;
  onOpen: (href: string) => void;
  onSave: (listingId: string) => void;
}) {
  const gridRef = useRef<HTMLDivElement>(null);
  useCardGrid(gridRef, { minColumns: 1, singleColumnQuery: MOBILE_QUERY });
  return (
    <div className={`grid${listings.length >= 3 ? ' has-feature' : ''}`} ref={gridRef}>
      {listings.map((listing) => (
        <MarketplaceCard key={listing.id} listing={listing} saved={saved.has(listing.id)} token={token} onOpen={onOpen} onSave={onSave} />
      ))}
      {listings.length === 0 && <p className="host-profile-load-muted" style={{ gridColumn: '1/-1' }}>{empty}</p>}
    </div>
  );
}

/**
 * One "Get in touch" button in place of Message, WhatsApp and email. It opens
 * the ways this visitor can reach the host: Message (not for other hosts, as
 * before) and the channels the host left on in Reach Out. A signed-out
 * visitor is asked to sign in (the channels are only read for signed-in
 * people). Nothing to offer: no button. A menu over the button in the dock on
 * wide screens, a sheet from the bottom on phones; Escape or a click outside closes it.
 */
function GetInTouch({ canMessage, contact, signedOut, enquiry, onMessage, onSignIn, onOpenChange }: {
  canMessage: boolean;
  contact: ListingContact;
  signedOut: boolean;
  enquiry: { name: string; url: string };
  onMessage: () => void;
  onSignIn: () => void;
  onOpenChange: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const setMenu = useCallback((next: boolean) => { setOpen(next); onOpenChange(next); }, [onOpenChange]);

  useEffect(() => {
    if (!open) return undefined;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onDocument = (event: MouseEvent) => { if (!wrapRef.current?.contains(event.target as Node)) setMenu(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { setMenu(false); buttonRef.current?.focus(); } };
    document.addEventListener('click', onDocument);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('click', onDocument); document.removeEventListener('keydown', onKey); };
  }, [open, setMenu]);

  const options: React.ReactNode[] = [];
  if (!signedOut) {
    if (canMessage) {
      options.push(<button key="message" type="button" role="menuitem" className="host-profile-touch-option" onClick={() => { setMenu(false); onMessage(); }}><span className="host-profile-touch-icon"><MessageCircle size={18} aria-hidden="true" /></span>Message</button>);
    }
    if (contact.whatsapp) {
      options.push(<a key="whatsapp" role="menuitem" className="host-profile-touch-option" href={profileWhatsappHref(contact.whatsapp, enquiry)} target="_blank" rel="noopener noreferrer" onClick={() => setMenu(false)}><span className="host-profile-touch-icon"><img src="/assets/whatsapp.svg" alt="" aria-hidden="true" /></span>WhatsApp</a>);
    }
    if (contact.email) {
      options.push(<a key="email" role="menuitem" className="host-profile-touch-option" href={profileMailtoHref(contact.email, enquiry)} onClick={() => setMenu(false)}><span className="host-profile-touch-icon"><img src="/assets/gmail.svg" alt="" aria-hidden="true" /></span>Email</a>);
    }
    if (!options.length) return null;
  }

  return (
    <div className="host-profile-touch" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className="host-profile-message"
        aria-haspopup={signedOut ? 'dialog' : 'menu'}
        aria-expanded={signedOut ? undefined : open}
        aria-controls={signedOut ? undefined : 'host-profile-touch-menu'}
        onClick={() => { if (signedOut) onSignIn(); else setMenu(!open); }}
      >
        <MessagesSquare size={16} aria-hidden="true" />
        Get in touch
      </button>
      {open && (
        <>
          <div className="host-profile-touch-scrim" aria-hidden="true" onClick={() => setMenu(false)} />
          <div className="host-profile-touch-menu" id="host-profile-touch-menu" role="menu" aria-label={`Ways to reach ${enquiry.name}`} ref={menuRef}>
            <p className="host-profile-touch-title" aria-hidden="true">Get in touch with {enquiry.name}</p>
            {options}
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Signed-out visitors: who to sign in as, then back to this profile. A
 * centred dialog on wide screens and a bottom sheet on phones; both play
 * their exit (animation.md §8.3) and give focus back to the button that
 * opened them.
 */
function SignInDialog({ open, firstName, onSignIn, onClose }: { open: boolean; firstName: string; onSignIn: () => void; onClose: () => void }) {
  const { mounted, closing } = usePresence(open, SHEET_EXIT_MS);
  const panelRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!open) return undefined;
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panelRef.current?.querySelector<HTMLElement>('.host-profile-sign-in-option')?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); returnFocus.current?.focus(); };
  }, [open, onClose]);
  if (!mounted) return null;
  return (
    <div className={`host-profile-sign-in-overlay${closing ? ' is-closing' : ''}`} role="dialog" aria-modal="true" aria-labelledby="host-profile-sign-in-title" onClick={onClose}>
      <div className="host-profile-sign-in-modal" ref={panelRef} onClick={(event) => event.stopPropagation()}>
        <button type="button" className="host-profile-sign-in-close" aria-label="Close sign-in prompt" onClick={onClose}>×</button>
        <h2 id="host-profile-sign-in-title">Sign in to contact {firstName}</h2>
        <p>You&apos;ll be redirected to this host&apos;s profile once you&apos;re signed in.</p>
        <button type="button" className="host-profile-sign-in-option" onClick={onSignIn}><GoogleIcon /> Continue with Google</button>
        <button type="button" className="host-profile-sign-in-option" onClick={onSignIn}><Mail size={16} aria-hidden="true" /> Continue with Email</button>
      </div>
    </div>
  );
}

export default function HostProfile({ hostKey }: {
  /** The host to show: { username } from /<username>, { id } from /host/<id>; null until the route is ready. */
  hostKey: { id: string } | { username: string } | null;
}) {
  const router = useRouter();
  const { status, user, session, profile: viewerProfile } = useAuth();
  const viewerId = user?.id || null;
  const token = session?.access_token || null;
  const authReady = status !== 'loading';
  const signedOut = status === 'signed-out';
  const byId = hostKey && 'id' in hostKey ? hostKey.id : null;
  const byUsername = hostKey && 'username' in hostKey ? hostKey.username : null;

  const [tab, setTab] = useState<ProfileTab>('listings');
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [categoryListings, setCategoryListings] = useState<Record<string, string[]>>({});
  const [visibleReviews, setVisibleReviews] = useState(3);
  const [profile, setProfile] = useState<HostProfileRow | null>(null);
  const [listings, setListings] = useState<MarketplaceListing[] | null>(null);
  const [reviews, setReviews] = useState<HostReview[]>([]);
  const [reviewSummary, setReviewSummary] = useState<ReviewSummary>({ average_rating: null, review_count: 0, distribution: [] });
  const [reviewsError, setReviewsError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [isPrivate, setIsPrivate] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const [touchOpen, setTouchOpen] = useState(false);
  const [contact, setContact] = useState<ListingContact>(NO_CONTACT);
  const saved = useSavedListingIds(viewerId);

  // The profile, by username or id; a cached copy shows at once.
  useEffect(() => {
    if (!byId && !byUsername) return undefined;
    if (!authReady) return undefined;
    const by = byId ? { id: byId } : { username: byUsername as string };
    let cancelled = false;
    setLoadError('');
    setIsPrivate(false);
    setProfile(peekHostProfile(viewerId, by) || null);
    loadHostProfile(token, viewerId, by).then((row) => {
      if (cancelled) return;
      if (row) setProfile(row); else setLoadError('This host profile could not be found.');
    }).catch((error) => {
      if (cancelled) return;
      // A private profile (Settings → Privacy) replaces anything shown from the cache.
      if (isPrivateProfileError(error)) { setProfile(null); setLoadError('This profile is private.'); setIsPrivate(true); return; }
      console.error('Unable to load host profile', error);
      setLoadError('Could not load this host profile.');
    });
    return () => { cancelled = true; };
  }, [byId, byUsername, authReady, viewerId, token]);

  // One address per host: /<username> (an id address or another letter case
  // becomes it, without reloading the data).
  useEffect(() => {
    if (!profile) return;
    const target = hostProfilePath(profile.id, profile.username);
    const current = (router.asPath || '').split(/[?#]/)[0];
    // Shallow only within /<username> (another letter case); from /host/<id> it is a page change, served from the cache.
    if (current && current !== target) void router.replace(target, undefined, { shallow: router.pathname === '/[username]', scroll: false });
  }, [profile, router]);

  // Listings and reviews, keyed by the host's id (an id address starts them at once).
  const hostId = byId || (profile ? profile.id : null);
  const isOwner = Boolean(viewerId && hostId && viewerId === hostId);
  useEffect(() => {
    if (!hostId || !authReady) return undefined;
    const client = getSupabaseClient();
    if (!client) { setLoadError('Host profiles are unavailable right now.'); return undefined; }
    let cancelled = false;
    setReviewsError('');
    setListings(peek<MarketplaceListing[]>(viewerId, hostId, isOwner ? 'cards:owner' : 'cards') || null);
    loadHostCardListings(client, viewerId, hostId, isOwner).then((rows) => { if (!cancelled) setListings(rows); }).catch((error) => {
      console.error('Unable to load host listings', error);
      if (!cancelled) setListings([]);
    });

    const loadReviews = (force = false) => loadHostReviews(viewerId, hostId, force).then((result) => {
      if (cancelled) return;
      setReviews(result.reviews);
      setReviewSummary(result.summary);
      setReviewsError('');
    }).catch(() => { if (!cancelled) setReviewsError('Reviews could not be loaded right now.'); });
    void loadReviews();

    // New and changed reviews appear while the page is open.
    const channel = client.channel(`host-profile-reviews-${hostId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'reviews', filter: `host_id=eq.${hostId}` }, () => { void loadReviews(true); })
      .subscribe();
    return () => { cancelled = true; void client.removeChannel(channel); };
  }, [hostId, authReady, viewerId, isOwner]);

  // Reach Out (WhatsApp, email) next to Message: signed-in visitors only, as on the booking page.
  useEffect(() => {
    setContact(NO_CONTACT);
    if (!hostId || !viewerId || isOwner || !authReady) return undefined;
    let cancelled = false;
    void loadHostContact(viewerId, hostId, token).then((value) => { if (!cancelled) setContact(value); });
    return () => { cancelled = true; };
  }, [hostId, viewerId, isOwner, authReady, token]);

  // The category tabs work on ids; the cards need the full rows.
  const navListings = useMemo(() => (listings || []).map((listing) => toProfileListing(listing as unknown as Record<string, unknown>)), [listings]);

  const host = profile;
  const reviewCount = Number(reviewSummary.review_count || reviews.length);
  const averageRating = reviewSummary.average_rating == null ? null : Number(reviewSummary.average_rating);
  const ratingBreakdown = [5, 4, 3, 2, 1].map((star) => ({
    star,
    pct: reviewCount ? Math.round((((reviewSummary.distribution || []).find((item) => Number(item.star) === star)?.count || 0) / reviewCount) * 100) : 0,
  }));
  const client = getSupabaseClient();
  const avatarUrl = host && host.avatar_url ? resolveAvatarUrl(host.avatar_url, client) : null;
  const specializations = host && Array.isArray(host.listing_categories)
    ? Array.from(new Set(host.listing_categories.map((category) => NICHE_LABELS[category] || category)))
    : [];
  const firstName = host ? (host.full_name || 'Host').split(' ')[0] : 'this host';
  // Hosts don't message other hosts from here (as before); signed-out visitors are asked to sign in.
  const viewerRole = viewerProfile?.role === 'host' ? 'host' : 'client';
  const canMessageHost = Boolean(host) && !isOwner && (signedOut || viewerRole !== 'host');
  // What the dock would hold: with nothing to offer there is no dock, as there was no button.
  const canReachHost = signedOut || canMessageHost || Boolean(contact.whatsapp) || Boolean(contact.email);
  const shownListings = (listings || []).filter((listing) => !selectedCategory || (categoryListings[selectedCategory] || []).includes(listing.id));
  const isLoading = !loadError && (!authReady || !profile || listings === null);
  const handle = byUsername || null;

  // The hero photo when the host set no banner: their first listing's first
  // photo, at the width a full-bleed hero shows.
  const heroListing = (listings || []).find((listing) => orderedPhotos(listing.listing_photos).some((photo) => photo && photo.storage_path)) || null;
  const heroPhoto = heroListing
    ? resolveStoredPhotoUrl(orderedPhotos(heroListing.listing_photos).find((photo) => photo && photo.storage_path)?.storage_path, 'listing-photos', client, PHOTO_WIDTH.feed)
    : null;
  const heroCaption = heroListing
    ? [normalizeListingTitle(heroListing.title), cardLocation(heroListing)].filter(Boolean).join(' · ')
    : null;

  // The review to quote: the warmest one with something to say.
  const quote = useMemo(() => [...reviews]
    .filter((review) => (review.comment || '').trim().length >= QUOTABLE_LENGTH)
    .sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0) || (b.comment || '').length - (a.comment || '').length)[0] || null, [reviews]);

  const here = () => (host ? hostProfilePath(host.id, host.username) : (router.asPath || '/'));
  const signIn = () => { void router.push(loginUrl(here())); };
  const askToSignIn = useCallback(() => setSignInOpen(true), []);
  const closeSignIn = useCallback(() => setSignInOpen(false), []);

  const startChat = async () => {
    if (!hostId) return;
    if (!viewerId) { setSignInOpen(true); return; }
    const listing = (listings || [])[0];
    try {
      void router.push(await hostChatPath(hostId, listing ? listing.id : null));
    } catch (error) {
      window.alert(error instanceof Error ? error.message : String(error));
    }
  };
  const openListing = (href: string) => { void router.push(viewerId ? href : loginUrl(href)); };
  const saveListing = (listingId: string) => {
    if (!viewerId || !client) { void router.push(loginUrl(here())); return; }
    toggleBookmark(client, viewerId, listingId).catch((error) => console.error('Listing bookmark could not be updated:', error));
  };

  const reachOut = host ? (
    <GetInTouch
      canMessage={canMessageHost}
      contact={contact}
      signedOut={signedOut}
      enquiry={{ name: firstName, url: typeof window !== 'undefined' ? `${window.location.origin}${hostProfilePath(host.id, host.username)}` : '' }}
      onMessage={() => { void startChat(); }}
      onSignIn={askToSignIn}
      onOpenChange={setTouchOpen}
    />
  ) : null;

  let content: React.ReactNode;
  if (isPrivate) {
    content = <PrivateProfileNotice handle={handle} signedIn={Boolean(viewerId)} />;
  } else if (loadError) {
    content = <p className="host-profile-load-error" role="alert" style={{ padding: 24 }}>{loadError}</p>;
  } else if (isLoading || !host) {
    content = <ProfileSkeleton />;
  } else {
    content = (
      <>
        <ProfileHero
          host={host}
          avatarUrl={avatarUrl}
          heroPhoto={heroPhoto}
          heroCaption={heroCaption}
          isOwner={isOwner}
          token={token}
          viewerId={viewerId}
          rating={averageRating}
          reviewCount={reviewCount}
          actions={isOwner ? (
            <Link href="/profile" className="host-profile-message" aria-label="Edit profile">
              <Pencil size={15} aria-hidden="true" />
              Edit profile
            </Link>
          ) : null}
          onBannerChange={(banner_image_key) => setProfile((current) => (current ? { ...current, banner_image_key } : current))}
        />
        <ProfileFigures figures={hostFigures({ spaces: (listings || []).length, rating: averageRating, reviewCount, createdAt: host.created_at })} />
        {(host.bio || specializations.length > 0) && (
          <div className="host-profile-about">
            {host.bio && <p className="host-profile-bio">{host.bio}</p>}
            {specializations.length > 0 && <p className="host-profile-specialises">Specializes in {specializations.join(', ')}</p>}
          </div>
        )}
        {isOwner && <p className="host-profile-owner-note">This is your public profile: how people see you when you share your profile link.</p>}
        <div className="host-profile-body">
          <ProfileCategoryNav
            hostId={host.id}
            viewerId={viewerId}
            listings={navListings}
            isOwner={isOwner}
            value={selectedCategory}
            activeTab={tab}
            onTabChange={setTab}
            onChange={(id) => { setSelectedCategory(id); setTab('listings'); }}
            onCategoryListings={setCategoryListings}
          />
        </div>

        {tab === 'listings' && (
          <div id="host-profile-listings" role="tabpanel" aria-label="Spaces" className="host-profile-listings-panel host-profile-cards">
            <ListingGrid
              listings={shownListings}
              empty={selectedCategory ? 'No listings in this category yet.' : 'No listings available.'}
              saved={saved}
              token={token}
              onOpen={openListing}
              onSave={saveListing}
            />
          </div>
        )}

        {tab === 'listings' && quote && (
          <section className="host-profile-quote" aria-label="What guests say">
            <figure>
              <blockquote>{(quote.comment || '').trim()}</blockquote>
              <figcaption className="host-profile-quote-by">
                <span className="host-profile-reviewer" aria-hidden="true">
                  {(((quote.client && quote.client.full_name) || 'Guest').split(' ').map((part) => part.charAt(0)).join('').slice(0, 2) || 'G').toUpperCase()}
                </span>
                <span>
                  {(quote.client && quote.client.full_name) || 'Guest'}
                  {quote.created_at ? ` · ${new Date(quote.created_at).toLocaleDateString()}` : ''}
                </span>
              </figcaption>
            </figure>
            {reviewCount > 1 && (
              <div className="host-profile-quote-more">
                <button type="button" className="host-profile-more-reviews" onClick={() => setTab('reviews')}>
                  All {reviewCount} reviews
                  <ChevronDown size={14} aria-hidden="true" />
                </button>
              </div>
            )}
          </section>
        )}

        {tab === 'reviews' && (
          <div id="host-profile-reviews" role="tabpanel" aria-label="Reviews" className="host-profile-listings-panel">
            <div className="host-profile-review-summary">
              <div className="host-profile-review-score">
                <div className="host-profile-review-average">{averageRating ? averageRating.toFixed(1) : '—'}</div>
                <Stars count={averageRating ? Math.round(averageRating) : 0} />
                <div className="host-profile-load-muted host-profile-review-date host-profile-review-count">{reviewCount ? `${reviewCount} reviews` : 'No reviews yet'}</div>
              </div>
              <div className="host-profile-review-rows">
                {ratingBreakdown.map((row) => (
                  <div className="host-profile-review-row" key={row.star}>
                    <span className="host-profile-review-row-star">{row.star}</span>
                    <div className="host-profile-review-row-track">
                      <div className="host-profile-review-row-fill" style={{ width: `${row.pct}%` }} />
                    </div>
                    <span className="host-profile-review-row-pct">{row.pct}%</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="host-profile-review-list">
              {reviewsError && <p role="alert" className="host-profile-load-error">{reviewsError}</p>}
              {!reviewsError && reviews.length === 0 && <p className="host-profile-load-muted">No reviews yet.</p>}
              {reviews.slice(0, visibleReviews).map((review) => {
                const name = (review.client && review.client.full_name) || 'Guest';
                const initials = (name.split(' ').map((part) => part.charAt(0)).join('').slice(0, 2) || 'G').toUpperCase();
                const reviewer = review.client && review.client.avatar_url ? resolveAvatarUrl(review.client.avatar_url, client) : null;
                return (
                  <div key={review.id} className="host-profile-review">
                    <div className="host-profile-review-head">
                      <div className="host-profile-reviewer">
                        {reviewer ? <img src={reviewer} alt="" /> : initials}
                      </div>
                      <div className="host-profile-review-who">
                        <div className="host-profile-review-name">{name}</div>
                        <div className="host-profile-review-date">{review.created_at ? new Date(review.created_at).toLocaleDateString() : ''}</div>
                      </div>
                      <Stars count={Number(review.rating) || 0} />
                    </div>
                    <p className="host-profile-review-text">{review.comment || ''}</p>
                  </div>
                );
              })}
            </div>
            {visibleReviews < reviews.length && (
              <button type="button" onClick={() => setVisibleReviews(reviews.length)} className="host-profile-more-reviews host-profile-more-reviews-center">
                Show all {reviews.length} reviews
                <ChevronDown size={14} />
              </button>
            )}
          </div>
        )}

        {/* The one action on the page, reachable through the whole scroll. */}
        {!isOwner && canReachHost && (
          <>
            <div className="host-profile-dock-pad" aria-hidden="true" />
            <div className={`host-profile-dock${touchOpen ? ' is-touch-open' : ''}`}>
              <div className="host-profile-dock-bar host-profile-actions" role="group" aria-label={`Contact ${host.full_name || 'host'}`}>
                {reachOut}
              </div>
            </div>
          </>
        )}
      </>
    );
  }

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: HOST_PROFILE_STYLES }} />
      <style dangerouslySetInnerHTML={{ __html: CARD_STYLES }} />
      <div className="host-profile-shell">
        <main className="host-profile-main">
          <div className="host-profile-content">{content}</div>
        </main>
      </div>
      {signedOut && <SignInDialog open={signInOpen} firstName={firstName} onSignIn={signIn} onClose={closeSignIn} />}
    </>
  );
}
