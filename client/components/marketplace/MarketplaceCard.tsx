import React, { useEffect, useRef, useState } from 'react';
import { getSupabaseClient } from '../../lib/supabase/client';
import { resolveStoredPhotoUrl, PHOTO_WIDTH } from '../resolveStoredPhotoUrl';
import { loadPublicListingVideo, type ListingVideo } from '../../lib/media/listingVideo';
import {
  cardFeatures, cardLocation, categoryLabel, categoryTone, formatPrice, normalizeListingTitle, type MarketplaceListing,
} from '../../lib/marketplace/marketplace';
import {
  ICON_BATH, ICON_BED, ICON_BOOKMARK_FILLED, ICON_BOOKMARK_OUTLINE, ICON_CHEVRON_LEFT, ICON_CHEVRON_RIGHT, ICON_PIN,
} from './marketplaceIcons';
import { isMarkedStatus, statusLabel } from '../../lib/listings/listingAction';
import { MarkedText, VerifiedListingMark } from '../ui/VerifiedMarks';
import { orderedPhotos } from '../../lib/listings/photoOrder';
import { amenityIcon } from '../../lib/marketplace/amenityIcons';

// One Marketplace listing card: a full-bleed photo (or the listing's muted
// looping video once the card is near the viewport), a category tag, and a
// floating panel: the title, location and save button, a rule, then the price
// with up to five features beside it (beds, baths, main amenities).

// One observer for every card on the page.
const nearViewCallbacks = new Map<Element, () => void>();
let nearViewObserver: IntersectionObserver | null = null;

function observeNearView(element: Element, callback: () => void): () => void {
  if (typeof IntersectionObserver === 'undefined') {
    callback();
    return () => {};
  }
  if (!nearViewObserver) {
    nearViewObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const run = nearViewCallbacks.get(entry.target);
        nearViewCallbacks.delete(entry.target);
        nearViewObserver?.unobserve(entry.target);
        run?.();
      });
    }, { rootMargin: '240px' });
  }
  nearViewCallbacks.set(element, callback);
  nearViewObserver.observe(element);
  return () => {
    nearViewCallbacks.delete(element);
    nearViewObserver?.unobserve(element);
  };
}

const svg = (markup: string) => ({ __html: markup });

/** The owner's controls on their own card (/profile): the ⋮ menu, the status and where the card leads. */
export interface CardOwnerControls {
  menu: React.ReactNode;
  status: { label: string; className: string; style?: Record<string, string> };
  /** Where opening the card goes (a listing with a saved draft opens the draft). */
  href?: string;
  /** Something this listing still needs, as a chip that does it (an unpinned location). */
  notice?: { label: string; title?: string; onClick: () => void };
}

interface Props {
  listing: MarketplaceListing;
  saved: boolean;
  token: string | null;
  onOpen: (href: string) => void;
  onSave: (listingId: string) => void;
  /** Present on the owner's own profile: replaces the save button. */
  owner?: CardOwnerControls;
  /** How far it is from the viewer ("~5 km away"), when they have shared where they are. */
  distance?: string | null;
  /** Picked out on the Marketplace map: this is the place whose marker was chosen. */
  chosen?: boolean;
}

/** One photo slide, with its own loading and failure states. */
function CardPhoto({ url, alt, fallback, eager }: { url: string; alt: string; fallback: string; eager: boolean }) {
  const [state, setState] = useState<'loading' | 'loaded' | 'error'>('loading');
  if (state === 'error') return <div className="card-slide"><span className="image-fallback"><div className="placeholder">{fallback}</div></span></div>;
  return (
    <div className="card-slide">
      {state === 'loading' && <div className="card-media-loading" aria-hidden="true" />}
      <img
        src={url}
        alt={alt}
        loading={eager ? 'eager' : 'lazy'}
        draggable={false}
        style={{ opacity: state === 'loaded' ? 1 : 0, transition: 'opacity .2s ease' }}
        onLoad={() => setState('loaded')}
        onError={() => setState('error')}
      />
    </div>
  );
}

export default function MarketplaceCard({ listing, saved, token, onOpen, onSave, owner, distance = null, chosen = false }: Props) {
  const mediaRef = useRef<HTMLDivElement>(null);
  const slidesRef = useRef<HTMLDivElement>(null);
  const [slide, setSlide] = useState(0);
  const [video, setVideo] = useState<ListingVideo | null>(null);
  const [videoPending, setVideoPending] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const element = mediaRef.current;
    if (!element) return undefined;
    let cancelled = false;
    const stop = observeNearView(element, () => {
      setVideoPending(true);
      loadPublicListingVideo(listing.id, token).then((result) => {
        if (cancelled) return;
        setVideo(result && result.videoUrl ? result : null);
        if (!result || !result.videoUrl) setVideoPending(false);
      });
    });
    return () => { cancelled = true; stop(); };
    // One lookup per listing; the token only authorises it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listing.id]);

  const title = normalizeListingTitle(listing.title || '');
  const label = categoryLabel(listing.category);
  const href = (owner && owner.href) || `/booking?listing=${listing.id}`;
  const client = getSupabaseClient();
  const photoUrls = orderedPhotos(listing.listing_photos)
    .filter((item) => item && item.storage_path)
    .map((item) => resolveStoredPhotoUrl(item.storage_path, 'listing-photos', client, PHOTO_WIDTH.card))
    .filter((url): url is string => Boolean(url));
  const price = formatPrice(listing.listing_booking_details, listing.category, listing.listing_purpose);
  // A guest's saved card says when it is gone; any card shows a sale under offer.
  const flag = isMarkedStatus(listing.availability_status) ? statusLabel(listing.availability_status) : listing.under_offer ? 'Under offer' : null;
  const location = cardLocation(listing);
  const features = cardFeatures(listing);
  const showVideo = Boolean(video && video.videoUrl && !videoFailed);
  const slideCount = photoUrls.length + (showVideo ? 1 : 0);

  // Swipe (touch) or the arrows (pointer) move through the slides; the
  // counter follows the scroll position.
  const go = (step: number) => {
    const strip = slidesRef.current;
    if (strip) strip.scrollBy({ left: step * strip.clientWidth, behavior: 'smooth' });
  };
  const onSlidesScroll = () => {
    const strip = slidesRef.current;
    if (strip && strip.clientWidth) setSlide(Math.round(strip.scrollLeft / strip.clientWidth));
  };

  const media: React.ReactNode = slideCount === 0
    ? <div className="card-media-empty" aria-hidden="true" />
    : (
      <div className="card-slides" ref={slidesRef} onScroll={onSlidesScroll}>
        {showVideo && (
          <div className="card-slide">
            <video
              ref={videoRef}
              className="card-video"
              muted
              playsInline
              autoPlay
              loop
              preload="auto"
              poster={video?.thumbnailUrl || undefined}
              src={video?.videoUrl || undefined}
              onLoadedData={() => {
                setVideoPending(false);
                videoRef.current?.play().catch((error: Error) => console.warn('Marketplace video autoplay unavailable:', error.message));
              }}
              onError={() => { setVideoPending(false); setVideoFailed(true); }}
            />
          </div>
        )}
        {photoUrls.map((url, index) => (
          <CardPhoto key={url} url={url} alt={index ? `${title} (photo ${index + 1})` : title} fallback={label} eager={index === 0} />
        ))}
      </div>
    );

  return (
    <div
      className={`card${owner ? ' has-owner' : ''}${chosen ? ' is-chosen' : ''}`}
      data-listing-id={listing.id}
      tabIndex={0}
      role="link"
      aria-label={`Open listing: ${title}`}
      onClick={(event) => {
        if ((event.target as Element).closest('.card-save, .card-nav, .card-owner')) return;
        event.preventDefault();
        onOpen(href);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        if ((event.target as Element).closest('.card-save, .card-nav, .card-owner')) return;
        event.preventDefault();
        onOpen(href);
      }}
    >
      <div className={`card-media${videoPending ? ' is-loading' : ''}`} data-media-listing-id={listing.id} ref={mediaRef}>
        {media}
      </div>
      {slideCount > 1 && (
        <>
          <span className="card-count" aria-hidden="true">{`${Math.min(slide, slideCount - 1) + 1}/${slideCount}`}</span>
          <button type="button" className="card-nav card-nav--prev" aria-label="Previous photo" disabled={slide === 0} onClick={() => go(-1)} dangerouslySetInnerHTML={svg(ICON_CHEVRON_LEFT)} />
          <button type="button" className="card-nav card-nav--next" aria-label="Next photo" disabled={slide >= slideCount - 1} onClick={() => go(1)} dangerouslySetInnerHTML={svg(ICON_CHEVRON_RIGHT)} />
        </>
      )}
      <span className={`card-category card-category--${categoryTone(listing.category)}`}>{label}</span>
      {owner && <div className="card-owner">{owner.menu}</div>}
      <div className="card-body">
        <div className="card-text">
          <div className="card-title"><MarkedText mark={<VerifiedListingMark verified={listing.host?.verified && listing.rights_verified} size={14} />}>{title}</MarkedText></div>
          {(location || distance) && (
            <div className="card-loc">
              <span className="card-loc-pin" aria-hidden="true" dangerouslySetInnerHTML={svg(ICON_PIN)} />
              <span className="card-loc-text">{location}</span>
              {distance && <span className="card-loc-distance">{distance}</span>}
            </div>
          )}
        </div>
        {owner ? (
          <>
            {owner.notice && (
              <button
                type="button"
                className="vr-listing-pin-notice card-nav"
                title={owner.notice.title}
                onClick={(event) => { event.preventDefault(); event.stopPropagation(); owner.notice?.onClick(); }}
              >{owner.notice.label}</button>
            )}
            <span className={`card-status ${owner.status.className}`.trim()} data-listing-status style={owner.status.style}>{owner.status.label}</span>
          </>
        ) : (
        <button
          type="button"
          className={`card-save${saved ? ' saved' : ''}`}
          data-listing-id={listing.id}
          aria-label={saved ? 'Remove from saved' : 'Save'}
          aria-pressed={saved}
          onClick={(event) => { event.stopPropagation(); onSave(listing.id); }}
          dangerouslySetInnerHTML={svg(saved ? ICON_BOOKMARK_FILLED : ICON_BOOKMARK_OUTLINE)}
        />
        )}
        <div className="card-foot">
          <div className="card-price-row">
            {price
              ? (price.isSale
                ? <div className="card-price">{`${price.isStarting ? 'From ' : ''}KSh ${price.amount.toLocaleString()}`}</div>
                : <div className="card-price">{`KSh ${price.amount.toLocaleString()}`}<span>{`/${price.unit}`}</span></div>)
              : <div className="card-price"><span>Price on request</span></div>}
            {features.length > 0 && (
              // Those that do not fit beside the price drop out whole, from the end.
              <div className="card-features">
                {features.map((feature) => (
                  <span key={feature.key} className="card-feature" role="img" aria-label={feature.label} title={feature.label}>
                    <span className="card-feature-icon" aria-hidden="true"
                      dangerouslySetInnerHTML={svg(feature.key === 'beds' ? ICON_BED : feature.key === 'baths' ? ICON_BATH : amenityIcon(feature.key))} />
                    {feature.count}
                  </span>
                ))}
              </div>
            )}
          </div>
          {!owner && flag && <div className="card-flag">{flag}</div>}
        </div>
      </div>
    </div>
  );
}
