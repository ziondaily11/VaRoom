import React, { useEffect, useState } from 'react';
import type { BookingKind, BookingListing } from '../../lib/booking/bookingListing';

// The price and a button (Book now, for stays) that jumps to the booking
// widget's dates, whenever the widget is off screen. Phones: a bar at the bottom (the widget sits at the
// end of a long page). Computers: a header at the top, once the booking card
// has scrolled away above the map and reviews, with the cover photo and the
// listing's title. It
// slides away while the widget itself is on screen (animation.md §8.5); with
// reduced motion it simply hides.

function priceText(kind: BookingKind): string {
  const { details } = kind;
  const money = (value: unknown) => `KSh ${Number(value).toLocaleString()}`;
  const hasRent = details.price_amount != null && details.price_amount !== '' && Number.isFinite(Number(details.price_amount));
  const hasSale = details.sale_price_amount != null && details.sale_price_amount !== '' && Number.isFinite(Number(details.sale_price_amount));
  if (kind.isProperty) {
    if (kind.propertyPurpose === 'sale') return hasSale ? money(details.sale_price_amount) : 'Price on request';
    return hasRent ? `${money(details.price_amount)} / month` : 'Price on request';
  }
  if (!kind.supportsStay && kind.supportsTableReservation) return 'Table reservations';
  return hasRent ? `${money(details.price_amount)} / ${details.price_unit || 'night'}` : 'Price on request';
}

function actionText(kind: BookingKind): string {
  if (!kind.supportsStay && kind.supportsTableReservation) return 'Reserve a table';
  if (kind.isShortStay) return 'Book now';
  if (kind.isProperty) return kind.propertyPurpose === 'sale' ? 'See details' : 'See options';
  return 'Choose a start date';
}

export default function BookingBar({ listing, kind, photoUrl }: { listing: BookingListing; kind: BookingKind; photoUrl: string | null }) {
  const [widgetInView, setWidgetInView] = useState(false);

  useEffect(() => {
    const widget = document.getElementById('col-side');
    if (!widget || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => setWidgetInView(entries.some((entry) => entry.isIntersecting)), { threshold: 0.15 });
    observer.observe(widget);
    return () => observer.disconnect();
  }, [listing.id]);

  // To the dates (the widget's first picker: the calendar for stays).
  const goToDates = () => {
    const widget = document.getElementById('col-side');
    if (!widget) return;
    const first = (selector: string) => widget.querySelector<HTMLElement>(selector);
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    (first('.picker-title') || widget).scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
    // Keyboard and screen-reader users land on the chosen day, or the first open one.
    window.setTimeout(() => (first('.cal-day[aria-pressed="true"]') || first('button.cal-day:not(:disabled)') || first('button:not(:disabled), input, [tabindex]'))?.focus({ preventScroll: true }), reduced ? 0 : 450);
  };

  return (
    <div className={`booking-bar${widgetInView ? ' is-hidden' : ''}`} aria-hidden={widgetInView} inert={widgetInView}>
      <div className="booking-bar-head">
        {photoUrl && <img className="booking-bar-photo" src={photoUrl} alt="" loading="lazy" decoding="async" />}
        <p className="booking-bar-title">{listing.title}</p>
      </div>
      <div className="booking-bar-price">
        <strong>{priceText(kind)}</strong>
        {kind.listingUnavailable ? <span>Not taking bookings</span> : <span className="is-title">{listing.title}</span>}
      </div>
      <button type="button" className="booking-bar-btn" onClick={goToDates}>{actionText(kind)}</button>
    </div>
  );
}
