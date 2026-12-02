import type { MarketplaceListing } from './marketplace';

// "Near me" in the Marketplace: how far each place is, and nearest first.
//
// It works on listings.approx_lat / approx_lng — the pin snapped to a ~1.1 km
// cell, which is the most a browser is ever given (migration 000108). That is
// why distances are rounded to the kilometre: the point itself is only good to
// about half of one, and a figure like "4.8 km" would claim precision the data
// does not have. The viewer's own position never leaves their browser.

/** How far "near me" reaches. */
export const NEAR_RADIUS_KM = 50;
/** The most listings read to order by distance (the box usually bounds it first). */
export const NEAR_SCAN_LIMIT = 1000;

export interface ViewerPoint { lat: number; lng: number }

/** Distance in kilometres between two points. */
export function haversineKm(from: ViewerPoint, to: ViewerPoint): number {
  const toRad = (degrees: number) => (degrees * Math.PI) / 180;
  const radius = 6371;
  const dLat = toRad(to.lat - from.lat);
  const dLng = toRad(to.lng - from.lng);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(from.lat)) * Math.cos(toRad(to.lat)) * Math.sin(dLng / 2) ** 2;
  return radius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * The box around a point that the query filters on, so the database narrows
 * the set before distances are worked out here.
 */
export function boundingBox(point: ViewerPoint, radiusKm: number = NEAR_RADIUS_KM) {
  const latSpan = radiusKm / 111;
  // Degrees of longitude shrink towards the poles; near the equator they barely do.
  const lngSpan = radiusKm / (111 * Math.max(0.2, Math.cos((point.lat * Math.PI) / 180)));
  return {
    minLat: point.lat - latSpan,
    maxLat: point.lat + latSpan,
    minLng: point.lng - lngSpan,
    maxLng: point.lng + lngSpan,
  };
}

/** A listing's public point, or null when its host has not pinned it. */
export function listingPoint(listing: MarketplaceListing): ViewerPoint | null {
  const lat = listing.approx_lat == null ? Number.NaN : Number(listing.approx_lat);
  const lng = listing.approx_lng == null ? Number.NaN : Number(listing.approx_lng);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

/** How far a place is, or null when it is not pinned. */
export function listingDistanceKm(listing: MarketplaceListing, viewer: ViewerPoint | null): number | null {
  if (!viewer) return null;
  const point = listingPoint(listing);
  return point ? haversineKm(viewer, point) : null;
}

/** "Under 1 km away", "~5 km away" — never more precise than the cell is. */
export function distanceLabel(km: number | null): string | null {
  if (km == null || !Number.isFinite(km)) return null;
  if (km < 1) return 'Under 1 km away';
  return `~${Math.round(km)} km away`;
}

/** Ids within the box, nearest first (what a page of "near me" is taken from). */
export function nearestFirst(
  rows: Array<{ id: string; approx_lat?: number | null; approx_lng?: number | null }>,
  viewer: ViewerPoint,
  radiusKm: number = NEAR_RADIUS_KM,
): Array<{ id: string; km: number }> {
  return rows
    .map((row) => {
      const point = listingPoint(row as MarketplaceListing);
      return point ? { id: row.id, km: haversineKm(viewer, point) } : null;
    })
    .filter((entry): entry is { id: string; km: number } => entry !== null && entry.km <= radiusKm)
    .sort((a, b) => a.km - b.km || a.id.localeCompare(b.id));
}

// ── The viewer's own position ─────────────────────────────────────────────
// Asked only when the person taps "Near me", kept for this browser tab only
// (never localStorage, never sent anywhere) and under the signed-in account,
// so switching accounts does not carry it over.

const STORE_PREFIX = 'varoom.near.';
/** A fix goes stale as people move about. */
export const POINT_TTL_MS = 15 * 60 * 1000;

const storeKey = (userId: string | null) => `${STORE_PREFIX}${userId || 'guest'}`;

const session = (): Storage | null => {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null; // Storage blocked (private mode, embedded view).
  }
};

export function rememberViewerPoint(userId: string | null, point: ViewerPoint, now: number = Date.now()): void {
  const store = session();
  if (!store) return;
  try {
    store.setItem(storeKey(userId), JSON.stringify({ lat: point.lat, lng: point.lng, at: now }));
  } catch { /* Full or blocked: the fix is simply not kept. */ }
}

export function readViewerPoint(userId: string | null, now: number = Date.now()): ViewerPoint | null {
  const store = session();
  if (!store) return null;
  try {
    const raw = store.getItem(storeKey(userId));
    if (!raw) return null;
    const saved = JSON.parse(raw) as { lat?: number; lng?: number; at?: number };
    if (!saved || typeof saved.lat !== 'number' || typeof saved.lng !== 'number') return null;
    if (!saved.at || now - saved.at > POINT_TTL_MS) { store.removeItem(storeKey(userId)); return null; }
    return { lat: saved.lat, lng: saved.lng };
  } catch {
    return null;
  }
}

export function forgetViewerPoint(userId: string | null): void {
  const store = session();
  if (!store) return;
  try { store.removeItem(storeKey(userId)); } catch { /* nothing kept */ }
}

export type LocationOutcome =
  | { kind: 'ok'; point: ViewerPoint }
  | { kind: 'denied' }
  | { kind: 'unavailable' };

/** Why "near me" could not be turned on, in the person's own terms. */
export const NEAR_PROBLEMS = {
  denied: 'VaRoom needs your location for this. Allow it in your browser, then tap Near me again.',
  unavailable: 'Your location could not be found. Search for an area or city instead.',
} as const;

/** Asks the browser for the viewer's position (only ever on a tap). */
export function requestViewerPoint(geolocation?: Geolocation): Promise<LocationOutcome> {
  const source = geolocation || (typeof navigator === 'undefined' ? null : navigator.geolocation);
  if (!source) return Promise.resolve({ kind: 'unavailable' });
  return new Promise((resolve) => {
    source.getCurrentPosition(
      (position) => resolve({ kind: 'ok', point: { lat: position.coords.latitude, lng: position.coords.longitude } }),
      (error) => resolve({ kind: error && error.code === 1 ? 'denied' : 'unavailable' }),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: POINT_TTL_MS },
    );
  });
}
