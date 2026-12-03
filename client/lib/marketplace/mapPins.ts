import { formatPrice, type MarketplaceListing, type PinRow } from './marketplace';
import { listingPoint, type ViewerPoint } from './nearMe';

// The Marketplace map's markers.
//
// A listing's public point is the pin snapped to a ~1.1 km cell (migration
// 000108), which is the most a browser is ever given. Two places 300 m apart
// therefore share one point exactly, so a marker stands for a cell and not for
// an address: one listing in a cell shows its price, several show how many
// there are. Nothing here ever draws a pin at a doorstep, because it has never
// been told where the doorstep is.

/** A marker on the map: a cell, what is in it, and what to write on it. */
export interface MapPin {
  /** The cell, as a stable key (the rounded point). */
  key: string;
  lat: number;
  lng: number;
  /** The listings in this cell, most prominent first (the query's own order). */
  ids: string[];
  /** A price when the cell holds one place, a count when it holds several. */
  label: string;
}

/**
 * A short price for a marker: "KSh 45K", "KSh 1.2M". A marker has room for a
 * few characters, and the cell it sits on is only good to about a kilometre,
 * so a figure to the shilling would claim a precision the position lacks.
 */
export function shortPrice(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '';
  const strip = (value: number) => String(Number(value.toFixed(1)));
  if (amount >= 1_000_000) return `KSh ${strip(amount / 1_000_000)}M`;
  if (amount >= 1_000) return `KSh ${strip(amount / 1_000)}K`;
  return `KSh ${Math.round(amount)}`;
}

/** A pinned row's point, rounded to the cell it shares with its neighbours (~11 m). */
const cellKey = (lat: number, lng: number) => `${lat.toFixed(4)},${lng.toFixed(4)}`;

/**
 * One marker per cell, in the order the rows arrived (so the first listing of
 * a cell is the one whose price it shows, and Gold still comes first).
 */
export function groupPins(rows: PinRow[]): MapPin[] {
  const cells = new Map<string, MapPin>();
  rows.forEach((row) => {
    // One rule reads a listing's point, the same one "near me" measures from:
    // an unpinned place has none, and Number(null) being 0 would have put it
    // in the Gulf of Guinea.
    const point = listingPoint(row as MarketplaceListing);
    if (!point) return;
    const { lat, lng } = point;
    const key = cellKey(lat, lng);
    const found = cells.get(key);
    if (found) {
      found.ids.push(row.id);
      found.label = `${found.ids.length} spaces`;
      return;
    }
    const price = formatPrice(row.listing_booking_details, row.category || null, row.listing_purpose);
    cells.set(key, {
      key,
      lat,
      lng,
      ids: [row.id],
      // A place whose host has not priced it yet still earns a marker.
      label: (price && shortPrice(price.amount)) || 'View',
    });
  });
  return Array.from(cells.values());
}

/** The pin a listing belongs to, so choosing a card lights up its marker. */
export const pinOfListing = (pins: MapPin[], listingId: string | null): MapPin | null =>
  (listingId ? pins.find((pin) => pin.ids.includes(listingId)) || null : null);

/** The box every marker fits in, for the map's opening view. */
export function pinBounds(pins: MapPin[]): { south: number; west: number; north: number; east: number } | null {
  if (!pins.length) return null;
  return pins.reduce((box, pin) => ({
    south: Math.min(box.south, pin.lat),
    west: Math.min(box.west, pin.lng),
    north: Math.max(box.north, pin.lat),
    east: Math.max(box.east, pin.lng),
  }), { south: pins[0].lat, west: pins[0].lng, north: pins[0].lat, east: pins[0].lng });
}

/** Where the map opens: on the viewer when Near me is on, else on the places themselves. */
export function openingCenter(pins: MapPin[], near: ViewerPoint | null): ViewerPoint | null {
  if (near) return near;
  const box = pinBounds(pins);
  return box ? { lat: (box.south + box.north) / 2, lng: (box.west + box.east) / 2 } : null;
}

/**
 * The places of a chosen marker that have to be read, as one cache key, or ''
 * when the page being shown already holds them.
 *
 * The map draws every place in the search while the cards stay paged, so most
 * markers stand for a place that is not on the page in front of the viewer.
 * Reading only the markers that hold two or more left all the others doing
 * nothing at all when they were tapped.
 */
export function spotToRead(spot: MapPin | null, pageIds: ReadonlySet<string>): string {
  if (!spot || !spot.ids.length) return '';
  return spot.ids.length > 1 || !pageIds.has(spot.ids[0]) ? spot.ids.join(',') : '';
}
