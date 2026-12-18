import React, { useEffect, useState } from 'react';
import { getSupabaseClient } from '../../lib/supabase/client';
import { PHOTO_WIDTH, resolveStoredPhotoUrl } from '../resolveStoredPhotoUrl';
import { orderedPhotos } from '../../lib/listings/photoOrder';
import { listingAction } from '../../lib/listings/listingAction';
import {
  cardLocation, categoryLabel, formatPrice, normalizeListingTitle, propertyRooms, type BookingDetails, type MarketplaceListing,
} from '../../lib/marketplace/marketplace';
import { PROPERTY_TYPES } from '../../lib/marketplace/drilldown';
import { amenityLabel } from '../../lib/marketplace/filters';
import { amenityIcon } from '../../lib/marketplace/amenityIcons';
import Svg from '../booking/Svg';
import { pinOfListing, type MapPin } from '../../lib/marketplace/mapPins';
import { listingPoint } from '../../lib/marketplace/nearMe';
import { MarkedText, VerifiedListingMark } from '../ui/VerifiedMarks';
import MarketplaceMap from './MarketplaceMap';

// The custom filter's right column: the place that best matches the filters
// (the top of the list), or the card the guest picked, with what it costs, a
// short description, the facts that matter, and only the two things to do
// next — ask the host, or send the request. Under it, a small map of the
// places nearby that match the same filters.
//
// Everything shown here came with the card; the column reads nothing of its
// own. The map loads only when there is a marked place to show, and stays the
// same map while the featured place changes.

export interface FeaturedListingProps {
  listing: MarketplaceListing | null;
  loading: boolean;
  /** Every pinned place in this search; null while they load. */
  pins: MapPin[] | null;
  /** The viewer's own listing: no request, no chat with oneself. */
  isOwner: boolean;
  /** Opens the listing's page (where the request itself is made). */
  onOpen: () => void;
  /** Opens a chat with the host about it; rejects with a message to show. */
  onContact: () => Promise<void>;
  onPickPin: (pin: MapPin) => void;
  onOpenMap: () => void;
  /** Laptops too narrow for the column: it slides over the page and closes. */
  onClose?: () => void;
}

const PinIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11Z" /><circle cx="12" cy="10" r="2.5" /></svg>
);

/** "Request to rent", "Request to buy", "Book now": the wording of the listing's own page. */
function requestLabel(listing: MarketplaceListing): string {
  const action = listingAction(listing);
  if (action === 'Book') return 'Book now';
  if (action === 'Reserve') return 'Reserve a table';
  return `Request to ${action.toLowerCase()}`;
}

/** Beds, baths, its type, how many it takes, and a few amenities (with their icons). */
function facts(listing: MarketplaceListing): Array<{ text: string; icon?: string }> {
  const raw = listing.listing_booking_details;
  const details: BookingDetails = (Array.isArray(raw) ? raw[0] : raw) || {};
  const rooms = propertyRooms(listing);
  const type = PROPERTY_TYPES.find(([value]) => value === details.property_type);
  return [
    ...[
      type ? type[1] : '',
      rooms.beds ? (/^\d+$/.test(rooms.beds) ? `${rooms.beds} ${rooms.beds === '1' ? 'bedroom' : 'bedrooms'}` : rooms.beds) : '',
      rooms.baths != null ? `${rooms.baths} ${rooms.baths === 1 ? 'bath' : 'baths'}` : '',
      details.max_guests ? `Up to ${details.max_guests} guests` : '',
    ].filter(Boolean).map((text) => ({ text })),
    ...(details.amenities || []).filter((key) => amenityLabel(key)).slice(0, 3).map((key) => ({ text: amenityLabel(key), icon: amenityIcon(key) })),
  ];
}

export default function FeaturedListing({ listing, loading, pins, isOwner, onOpen, onContact, onPickPin, onOpenMap, onClose }: FeaturedListingProps) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  useEffect(() => { setBusy(false); setProblem(''); }, [listing?.id]);

  const client = getSupabaseClient();
  const photos = listing ? orderedPhotos(listing.listing_photos).filter((photo) => photo && photo.storage_path).slice(0, 3)
    .map((photo, index) => resolveStoredPhotoUrl(photo.storage_path, 'listing-photos', client, index ? PHOTO_WIDTH.thumb : PHOTO_WIDTH.card))
    .filter((url): url is string => Boolean(url)) : [];
  const price = listing ? formatPrice(listing.listing_booking_details, listing.category, listing.listing_purpose) : null;
  const point = listing ? listingPoint(listing) : null;
  const chosenPin = pins && listing ? pinOfListing(pins, listing.id) : null;
  const title = listing ? normalizeListingTitle(listing.title || '') : '';

  const contact = () => {
    setBusy(true);
    setProblem('');
    onContact().catch((error: unknown) => {
      setBusy(false);
      setProblem((error instanceof Error && error.message) || 'The chat could not open. Please try again.');
    });
  };

  return (
    <div className="mkt-featured" aria-live="polite" aria-busy={loading && !listing}>
      <style dangerouslySetInnerHTML={{ __html: FEATURED_STYLES }} />
      {onClose && <button type="button" className="mkt-featured-close" aria-label="Close" onClick={onClose}>×</button>}
      {!listing ? (
        loading ? (
          <div className="mkt-featured-card" aria-hidden="true"><div className="mkt-featured-photos skeleton" /><div className="skeleton skeleton-line title" /><div className="skeleton skeleton-line host" /></div>
        ) : (
          <div className="mkt-featured-card mkt-featured-none"><h2>Nothing to show yet</h2><p>The closest match for these filters appears here.</p></div>
        )
      ) : (
        <article className="mkt-featured-card" aria-label={title}>
          <div className={`mkt-featured-photos count-${photos.length}`}>
            {/* A photo that will not load leaves its tile plain, not a broken-image mark. */}
            {photos.length ? photos.map((url, index) => (
              <img key={url} src={url} alt={index ? '' : title} loading={index ? 'lazy' : 'eager'} decoding="async"
                onError={(event) => { event.currentTarget.style.visibility = 'hidden'; }} />
            ))
              : <span className="mkt-featured-nophoto">{categoryLabel(listing.category)}</span>}
          </div>
          <div className="mkt-featured-head">
            <h2><button type="button" onClick={onOpen}><MarkedText mark={<VerifiedListingMark verified={listing.host?.verified && listing.rights_verified} size={15} />}>{title}</MarkedText></button></h2>
            {price && (
              <p className="mkt-featured-price">
                {price.isSale ? `${price.isStarting ? 'From ' : ''}KSh ${price.amount.toLocaleString()}` : `KSh ${price.amount.toLocaleString()}`}
                {!price.isSale && <span>/{price.unit}</span>}
              </p>
            )}
          </div>
          {cardLocation(listing) && <p className="mkt-featured-loc"><PinIcon />{cardLocation(listing)}</p>}
          {listing.description && <p className="mkt-featured-desc">{listing.description}</p>}
          {facts(listing).length > 0 && <ul className="mkt-featured-facts">{facts(listing).map(({ text, icon }) => <li key={text}>{icon && <Svg markup={icon} />}{text}</li>)}</ul>}
          <div className="mkt-featured-actions">
            {isOwner ? (
              <button type="button" className="pill-btn primary" onClick={onOpen}>View your listing</button>
            ) : (
              <>
                <button type="button" className="pill-btn" disabled={busy} onClick={contact}>{busy ? 'Opening chat…' : 'Contact host'}</button>
                <button type="button" className="pill-btn primary" onClick={onOpen}>{requestLabel(listing)}</button>
              </>
            )}
          </div>
          {problem && <p className="mkt-featured-problem" role="alert">{problem}</p>}
        </article>
      )}

      <section className="mkt-featured-near" aria-label="Places nearby on the map">
        <div className="mkt-featured-near-head">
          <h3>Nearby matches</h3>
          {pins && pins.length > 0 && <button type="button" className="mkt-featured-mapbtn" onClick={onOpenMap}>Open map</button>}
        </div>
        {pins && pins.length > 0 ? (
          <div className="mkt-featured-map">
            <MarketplaceMap pins={pins} selectedKey={chosenPin ? chosenPin.key : null} near={null} fitKey={listing ? listing.id : ''} focus={point} onPick={onPickPin} />
          </div>
        ) : (
          <p className="mkt-featured-nomap">{pins === null ? 'Loading the map…' : 'None of these places is marked on the map yet.'}</p>
        )}
      </section>
    </div>
  );
}

/** The column's own look, inside .marketplace-page (its colours are the page's). */
export const FEATURED_STYLES = `
  .marketplace-page .mkt-featured{ position:relative; display:flex; flex-direction:column; gap:14px; }
  .marketplace-page .mkt-featured-card{ display:flex; flex-direction:column; gap:10px; padding:12px; border-radius:16px; background:var(--card); border:1px solid var(--line); }
  .marketplace-page .mkt-featured-none{ align-items:center; padding:36px 18px; text-align:center; }
  .marketplace-page .mkt-featured-none h2{ font-size:1rem; font-weight:700; }
  .marketplace-page .mkt-featured-none p{ font-size:.84rem; color:var(--muted); }
  .marketplace-page .mkt-featured-photos{ display:grid; gap:6px; height:200px; border-radius:12px; overflow:hidden; background:var(--soft); }
  .marketplace-page .mkt-featured-photos.count-2{ grid-template-columns:2fr 1fr; }
  .marketplace-page .mkt-featured-photos.count-3{ grid-template-columns:2fr 1fr; grid-template-rows:1fr 1fr; }
  .marketplace-page .mkt-featured-photos.count-3 img:first-child{ grid-row:1 / 3; }
  .marketplace-page .mkt-featured-photos img{ width:100%; height:100%; object-fit:cover; display:block; }
  .marketplace-page .mkt-featured-nophoto{ display:grid; place-items:center; height:100%; color:var(--muted); font-weight:600; }
  .marketplace-page .mkt-featured-head{ display:flex; align-items:flex-start; justify-content:space-between; gap:12px; }
  .marketplace-page .mkt-featured-head h2{ min-width:0; font-size:1.05rem; font-weight:700; line-height:1.3; }
  .marketplace-page .mkt-featured-head h2 button{ display:block; max-width:100%; border:0; background:none; padding:0; text-align:left; font:inherit; color:inherit; }
  @media (hover:hover){ .marketplace-page .mkt-featured-head h2 button:hover{ text-decoration:underline; } }
  .marketplace-page .mkt-featured-price{ flex:none; font-size:1.05rem; font-weight:800; white-space:nowrap; }
  .marketplace-page .mkt-featured-price span{ font-size:.78rem; font-weight:500; color:var(--muted); }
  .marketplace-page .mkt-featured-loc{ display:flex; align-items:center; gap:5px; font-size:.8rem; color:var(--muted); }
  .marketplace-page .mkt-featured-desc{ font-size:.84rem; line-height:1.5; color:var(--ink); display:-webkit-box; -webkit-line-clamp:4; -webkit-box-orient:vertical; overflow:hidden; white-space:pre-line; }
  .marketplace-page .mkt-featured-facts{ display:flex; flex-wrap:wrap; gap:6px; margin:0; padding:0; list-style:none; }
  .marketplace-page .mkt-featured-facts li{ display:inline-flex; align-items:center; gap:5px; padding:5px 10px; border-radius:999px; background:var(--soft); font-size:.75rem; font-weight:600; }
  .marketplace-page .mkt-featured-facts svg{ flex:none; width:14px; height:14px; }
  .marketplace-page .mkt-featured-actions{ display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-top:4px; }
  .marketplace-page .mkt-featured-actions .pill-btn{ min-height:42px; padding:0 12px; }
  .marketplace-page .mkt-featured-actions .pill-btn:only-child{ grid-column:1 / -1; }
  .marketplace-page .mkt-featured-problem{ font-size:.78rem; color:var(--red); }
  .marketplace-page .mkt-featured-near{ display:flex; flex-direction:column; gap:8px; }
  .marketplace-page .mkt-featured-near-head{ display:flex; align-items:center; justify-content:space-between; }
  .marketplace-page .mkt-featured-near-head h3{ margin:0; font-size:.86rem; font-weight:700; }
  .marketplace-page .mkt-featured-mapbtn{ border:0; background:none; padding:2px 4px; font-size:.8rem; font-weight:600; color:var(--red); }
  .marketplace-page .mkt-featured-map{ position:relative; height:230px; border-radius:14px; overflow:hidden; background:var(--soft); }
  .marketplace-page .mkt-featured-nomap{ padding:18px 14px; border-radius:14px; background:var(--soft); font-size:.8rem; color:var(--muted); text-align:center; }
  .marketplace-page .mkt-featured-close{ position:absolute; top:-4px; right:-4px; z-index:3; width:34px; height:34px; border:0; border-radius:50%;
    background:var(--card); color:var(--ink); font-size:1.3rem; line-height:1; box-shadow:0 2px 8px rgba(26,18,16,.2); }
  .marketplace-page .mkt-featured-photos.skeleton{ height:200px; }
`;
