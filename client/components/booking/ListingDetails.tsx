import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { MESSAGES, reviewCount, reviewsOptional, spaceChips, type BookingKind, type BookingListing, type ReviewsResult } from '../../lib/booking/bookingListing';
import { listingUrl, mailtoHref, telHref, whatsappHref, type ListingContact } from '../../lib/reachOut/reachOut';
import { recordListingEvent, type ListingEventType } from '../../lib/analytics/listingEvents';
import { getSupabaseClient } from '../../lib/supabase/client';
import { hostProfilePath } from '../../lib/profile/usernames';
import { commercialDetails, commercialLabel, SUBTYPE_LABELS } from '../../lib/booking/commercial';
import { descriptionPreviewChars, getCleanTruncatedDescription, visibleParagraphs } from '../../lib/booking/description';
import {
  AMENITY_ICON, AMENITY_LABEL, HOTEL_AMENITY_ICON, HOTEL_AMENITY_LABEL, ICON_GENERIC_AMENITY, ICON_LOCATION, ICON_MESSAGE,
  ICON_PHONE, ICON_SHARE, ICON_STAR,
} from '../../lib/booking/bookingIcons';
import CommercialSections from './CommercialSections';
import { LISTING_MAP_ID } from './ListingMap';
import { prefersReducedMotion } from '../../lib/motion/reducedMotion';
import Svg from './Svg';
import { VerifiedBadge, VerifiedListingMark } from '../ui/VerifiedMarks';

// The booking page's main column under the gallery: title and Share, rating
// (only once there are reviews), location, badges and chips, the host card
// (photo and name open the host's profile), the description, then amenities
// (or the commercial sections). The map ("View on map" scrolls to it) and
// ListingReviews follow on their own, full width on a computer.
// `reviews` is null while they load.
// Properties, offices and shops show nothing about reviews until one exists;
// other listings invite the first review. The WhatsApp / email / phone
// controls follow the host's Reach Out settings: a channel that is off or has
// no value isn't shown (the phone number itself is the Call button).

export interface RatingInfo { count: number; text: string; countText: string }

export function ratingInfo(reviews: ReviewsResult | null): RatingInfo | null {
  if (!reviews) return null;
  const count = Number(reviews.summary.review_count || reviews.reviews.length);
  const average = Number(reviews.summary.average_rating);
  return {
    count,
    text: reviews.error ? 'Reviews unavailable' : count && Number.isFinite(average) ? average.toFixed(1) : 'No reviews yet',
    countText: count ? `(${count} ${count === 1 ? 'review' : 'reviews'})` : '',
  };
}

const initialsOf = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase();

function Stars({ rating }: { rating: number }) {
  const rounded = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
  return <>{Array.from({ length: rounded }, (_, index) => <Svg key={index} markup={ICON_STAR} />)}</>;
}

/**
 * No reviews yet on a listing guests stay in: an invitation instead of a
 * bare "No reviews yet". Five outlined stars take a soft tint one after
 * another (30 ms apart, once) when the card first comes into view; with
 * reduced motion they are simply tinted.
 */
function ReviewsEmpty({ isHotel }: { isHotel: boolean }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') { setSeen(true); return undefined; }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) { setSeen(true); observer.disconnect(); }
    }, { threshold: 0.4 });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <div className={`reviews-empty${seen ? ' is-seen' : ''}`} ref={ref} role="status">
      <div className="reviews-empty-stars" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((index) => (
          <svg key={index} viewBox="0 0 24 24" style={{ '--i': index } as React.CSSProperties}>
            <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
          </svg>
        ))}
      </div>
      <p className="reviews-empty-title">{isHotel ? 'Be the first to review this hotel' : 'Be the first to review this place'}</p>
      <p className="reviews-empty-text">Guests can leave a review after their stay. Every great place starts with a first one.</p>
    </div>
  );
}

function Description({ text, isHotel }: { text: string; isHotel: boolean }) {
  const [preview] = useState(() => getCleanTruncatedDescription(text, descriptionPreviewChars(typeof window !== 'undefined' ? window.innerWidth : null), 3));
  const [expanded, setExpanded] = useState(false);
  const block = useRef<HTMLDivElement>(null);
  const collapsed = useRef(false);

  // Showing less: bring the description back into view if it scrolled above.
  useEffect(() => {
    if (!collapsed.current) return;
    collapsed.current = false;
    const aboutBlock = block.current && block.current.closest('.about-block');
    if (aboutBlock && aboutBlock.getBoundingClientRect().top < 0) aboutBlock.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [expanded]);

  if (!text) {
    return <div className="about-text"><span style={{ color: 'var(--muted)' }}>{isHotel ? "The hotel hasn't added room details yet." : "The host hasn't added details about this place yet."}</span></div>;
  }
  const paragraphs = visibleParagraphs(text, preview, expanded);
  return (
    <div className="about-text" id="about-desc-container" ref={block}>
      {paragraphs.map((paragraph, index) => (
        <p className="about-paragraph" key={index}>
          {paragraph}
          {index === paragraphs.length - 1 && preview.hasOverflow && (
            <>
              {' '}
              <button type="button" className="about-toggle-btn" id="about-desc-toggle" aria-expanded={expanded} onClick={(event) => {
                event.preventDefault();
                if (expanded) collapsed.current = true;
                setExpanded(!expanded);
              }}>{expanded ? 'Show less' : 'Read more'}</button>
            </>
          )}
        </p>
      ))}
    </div>
  );
}

interface Props {
  listing: BookingListing;
  kind: BookingKind;
  reviews: ReviewsResult | null;
  hostAvatarUrl: string | null;
  contact: ListingContact;
  /** The signed-in account owns this listing: its contact controls show as the owner's own, not as actions. */
  isOwner: boolean;
  messaging: boolean;
  onMessageHost: () => void;
}

export default function ListingDetails({ listing, kind, reviews, hostAvatarUrl, contact, isOwner, messaging, onMessageHost }: Props) {
  const { details, isHotel, isOfficeShop, officeShop, propertyPurpose } = kind;
  const [copied, setCopied] = useState(false);
  const rating = ratingInfo(reviews);
  const count = reviewCount(reviews);

  // The seal is VaRoom's mark for a verified host only; GPS verified keeps the pin.
  const badges: Array<{ label: string; icon: React.ReactNode }> = [];
  if (listing.verified) badges.push({ label: 'GPS verified', icon: <Svg markup={ICON_LOCATION} /> });
  if (listing.host.verified) badges.push({ label: 'Verified host', icon: <VerifiedBadge verified size={14} /> });

  const chips: string[] = [];
  if (listing.category) chips.push(listing.category.charAt(0).toUpperCase() + listing.category.slice(1));
  if (listing.category === 'property') {
    chips.push(propertyPurpose === 'rent' ? 'For rent' : (propertyPurpose === 'sale' ? 'For sale' : 'Rent & sale'));
    if (details.units_available) chips.push(`${details.units_available} unit${details.units_available === 1 ? '' : 's'} available`);
    if (details.bathrooms != null) chips.push(`${details.bathrooms} bathroom${Number(details.bathrooms) === 1 ? '' : 's'}`);
  }
  if (officeShop && officeShop.subtype) chips.push(commercialLabel(officeShop.subtype, SUBTYPE_LABELS) as string);
  // Offices and shops keep their subtype key in size_or_type: the label above already shows it.
  if (listing.category === 'property') { if (details.size_or_type) chips.push(details.size_or_type); }
  else if (!officeShop) chips.push(...spaceChips(listing.category, details));

  const hostName = listing.host.full_name || 'Host';
  const hostPhone = String(contact.phone || '').trim();
  const hostProfile = hostProfilePath(listing.host_id, listing.host && listing.host.username);
  const enquiry = { title: listing.title, url: listingUrl(typeof window === 'undefined' ? '' : window.location.origin, listing.id), forSale: propertyPurpose === 'sale' };
  const locationText = (isOfficeShop ? [listing.neighborhood, listing.city].filter(Boolean).join(', ') : '') || listing.location_text || '';
  const amenities = Array.isArray(details.amenities) ? details.amenities : [];

  // Contact taps and shares count toward the host's analytics; the links
  // themselves behave exactly as before.
  const track = (type: ListingEventType) => recordListingEvent(getSupabaseClient(), listing.id, type);

  // Phones open the system share sheet; elsewhere the link is copied.
  const share = async () => {
    const url = window.location.href;
    const nav = navigator as Navigator & { share?: (data: { title?: string; url?: string }) => Promise<void> };
    if (typeof nav.share === 'function' && window.matchMedia && window.matchMedia('(pointer: coarse)').matches) {
      try {
        await nav.share({ title: listing.title, url });
        track('share');
      } catch { /* the guest closed the share sheet */ }
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      track('share');
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard unavailable */ }
  };

  return (
    <>
      <div className="title-row">
        <h1 className="listing-title">{listing.title}<VerifiedListingMark verified={listing.host.verified && listing.rights_verified} size={22} /></h1>
        <div className="title-actions">
          <button type="button" className="action-btn" id="share-btn" aria-label="Share listing" onClick={() => { void share(); }}>
            <Svg markup={ICON_SHARE} />
            <span aria-live="polite">{copied ? 'Link copied' : 'Share'}</span>
          </button>
        </div>
      </div>
      {/* The rating shows once there are reviews; nothing while there are none. */}
      {rating && count > 0 && <div className="rating-row"><Svg markup={ICON_STAR} /><span>{rating.text}</span><span>{rating.countText}</span></div>}
      <p className="listing-loc"><Svg markup={ICON_LOCATION} /><span>{locationText}</span><a className="map-link-inline" href={`#${LISTING_MAP_ID}`} onClick={(event) => {
        event.preventDefault();
        document.getElementById(LISTING_MAP_ID)?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
      }}>View on map</a></p>
      {badges.length > 0 && <div className="badge-row">{badges.map((badge) => <span className="mini-badge" key={badge.label}>{badge.icon}{badge.label}</span>)}</div>}
      {chips.length > 0 && <div className="info-chip-row">{chips.map((chip, index) => <span className="info-chip" key={index}>{chip}</span>)}</div>}
      <hr className="divider" />
      <div className="host-about-row">
        <div className="host-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: '.8rem' }}>
            {/* The photo opens the profile too; one tab stop (the name) is enough for keyboards and screen readers. */}
            <Link className="host-avatar host-avatar-link" href={hostProfile} tabIndex={-1} aria-hidden="true">{hostAvatarUrl ? <img src={hostAvatarUrl} alt="" /> : initialsOf(hostName)}</Link>
            <Link className="host-name" href={hostProfile}>
              {isHotel ? 'Managed by ' : 'Hosted by '}{hostName}<VerifiedBadge verified={listing.host.verified} size={17} />
            </Link>
          </div>
          {isOwner ? (
            <>
              <div className="contact-controls is-owner" role="group" aria-label="Your contact options, as guests see them">
                {contact.whatsapp && <span className="contact-control" aria-disabled="true" title={MESSAGES.ownContact}><img src="/assets/whatsapp.svg" alt="WhatsApp" /></span>}
                {contact.email && <span className="contact-control" aria-disabled="true" title={MESSAGES.ownContact}><img src="/assets/gmail.svg" alt="Email" /></span>}
                {hostPhone && <span className="contact-control" aria-disabled="true" title={MESSAGES.ownContact}><Svg markup={ICON_PHONE} /><span className="sr-only">Call</span></span>}
                <span className="contact-control" aria-disabled="true" title={MESSAGES.ownContact}><Svg markup={ICON_MESSAGE} /><span className="sr-only">Message</span></span>
              </div>
              <p className="owner-note owner-note--contact" role="note">{MESSAGES.ownContact}</p>
            </>
          ) : (
          <div className="contact-controls" role="group" aria-label="Contact host options">
            {contact.whatsapp && <a className="contact-control" href={whatsappHref(contact.whatsapp, enquiry)} target="_blank" rel="noopener noreferrer" aria-label="WhatsApp the host" title="WhatsApp" onClick={() => track('contact_whatsapp')}><img src="/assets/whatsapp.svg" alt="" aria-hidden="true" /></a>}
            {contact.email && <a className="contact-control" href={mailtoHref(contact.email, enquiry)} aria-label="Email the host" title="Email" onClick={() => track('contact_email')}><img src="/assets/gmail.svg" alt="" aria-hidden="true" /></a>}
            {hostPhone && <a className="contact-control" href={telHref(hostPhone)} aria-label="Call the host" title="Call" onClick={() => track('contact_phone')}><Svg markup={ICON_PHONE} /></a>}
            <button type="button" className="contact-control" id="contact-host-btn" aria-label="Message host" title={isHotel ? 'Message hotel' : 'Message host'} disabled={messaging} onClick={onMessageHost}><Svg markup={ICON_MESSAGE} /></button>
          </div>
          )}
        </div>
        <div className="about-block">
          <h2 className="about-title">{isHotel ? 'About this room' : (isOfficeShop ? 'About this commercial space' : 'About this place')}</h2>
          <Description text={listing.property_description || listing.description || ''} isHotel={isHotel} />
          {isOfficeShop
            ? (officeShop ? <CommercialSections details={commercialDetails(listing, officeShop)} /> : null)
            : (
              <>
                <h2 className="section-title" style={{ marginTop: '.8rem' }}>{isHotel ? 'Room & hotel amenities' : 'Top amenities'}</h2>
                {amenities.length ? (
                  <div className="amenity-grid">
                    {amenities.map((key) => {
                      const icon = (isHotel ? (HOTEL_AMENITY_ICON[key] || AMENITY_ICON[key]) : AMENITY_ICON[key]) || ICON_GENERIC_AMENITY;
                      const label = (isHotel ? (HOTEL_AMENITY_LABEL[key] || AMENITY_LABEL[key]) : AMENITY_LABEL[key]) || (key.charAt(0).toUpperCase() + key.slice(1));
                      return <div className="amenity-item" key={key}><Svg markup={icon} /><span>{label}</span></div>;
                    })}
                  </div>
                ) : <p style={{ fontSize: '.8rem', color: 'var(--muted)' }}>No amenities have been listed for {isHotel ? 'this hotel room' : 'this space'} yet.</p>}
              </>
            )}
        </div>
      </div>
    </>
  );
}

/** The reviews, under the map. Properties, offices and shops show none until one exists; other listings invite the first. */
export function ListingReviews({ kind, reviews, resolveAvatar }: Pick<Props, 'kind' | 'reviews'> & { resolveAvatar: (value: string | null | undefined) => string | null }) {
  const { isHotel } = kind;
  const rating = ratingInfo(reviews);
  const count = reviewCount(reviews);
  const showReviews = !reviewsOptional(kind) || count > 0;
  if (!showReviews) return null;
  return (
    <>
      <hr className="divider" />
      <div className="reviews-header">
        <h2 className="section-title">
          What guests say
          {rating && count > 0 && <>{' · '}<Svg markup={ICON_STAR} />{` ${rating.text} ${rating.countText}`}</>}
        </h2>
      </div>
      <div className="review-strip">
        {!reviews ? <p className="reviews-state">Loading reviews…</p>
          : reviews.error ? <p className="reviews-state" role="alert">{reviews.error}</p>
          : reviews.reviews.length ? reviews.reviews.map((review, index) => {
            const client = review.client || {};
            const name = client.full_name || 'Anonymous guest';
            const avatar = resolveAvatar(client.avatar_url);
            return (
              <div className="review-card" key={review.id || index}>
                <div className="review-top">
                  <span className="review-avatar">{avatar ? <img src={avatar} alt="" /> : (name.replace(/[^A-Za-z]/g, '').slice(0, 2).toUpperCase() || '?')}</span>
                  <div><div className="review-name">{name}</div><div className="review-time">{(() => { const date = new Date(review.created_at); return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); })()}</div></div>
                </div>
                <div className="review-stars"><Stars rating={review.rating} /></div>
                <div className="review-text">{review.comment}</div>
              </div>
            );
          }) : <ReviewsEmpty isHotel={isHotel} />}
      </div>
    </>
  );
}
