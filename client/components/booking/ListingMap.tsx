import React, { useEffect, useRef, useState } from 'react';
import LocationPanel from '../maps/LocationPanel';
import { observeNearView } from '../../lib/media/nearView';

// The listing's map, after its details (full width on a computer): the
// general area, or the exact place once the guest's booking is approved (the
// server decides). Google Maps loads only when the map comes near the screen,
// so a guest who never scrolls to it costs no map load. Plain scrolling moves
// the page, not the map.

/** "View on map" scrolls here. */
export const LISTING_MAP_ID = 'listing-map';

export default function ListingMap({ listingId }: { listingId: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => (box.current ? observeNearView(box.current, () => setNear(true)) : undefined), []);
  return (
    <section className="listing-map-section" id={LISTING_MAP_ID} aria-labelledby="listing-map-title">
      <h2 className="section-title" id="listing-map-title">Location</h2>
      <div className="listing-map" ref={box}>
        <LocationPanel target={near ? { kind: 'listing', id: listingId } : undefined} cooperative />
      </div>
    </section>
  );
}
