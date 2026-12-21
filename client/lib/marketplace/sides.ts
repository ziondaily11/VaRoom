import { LONG_TERM, SHORT_STAY } from '../listWizard/formState';
import { CACHE_NAMESPACES } from '../cache/namespaces';
import { normalizeInterests } from '../clientInterests';
import type { Profile } from '../types/profile';

// The Marketplace in two (docs/marketplace/STAYS_AND_PROPERTIES_PLAN.md):
// Stays, booked by the night, day or hour, and Properties, rented by the
// month, bought or leased. A listing's category decides its side, so the
// listing form's own two groups are the sides.

export type Side = 'stays' | 'properties';

export const SIDES: Record<Side, { path: `/${Side}`; label: string; categories: readonly string[] }> = {
  stays: { path: '/stays', label: 'Stays', categories: SHORT_STAY },
  properties: { path: '/properties', label: 'Properties', categories: LONG_TERM },
};

export const SIDE_KEYS = Object.keys(SIDES) as Side[];

/** What opens for someone VaRoom knows nothing about. */
export const DEFAULT_SIDE: Side = 'stays';

export const isSide = (value: unknown): value is Side => value === 'stays' || value === 'properties';
export const otherSide = (side: Side): Side => (side === 'stays' ? 'properties' : 'stays');

/** The side a listing category belongs to, or null for an unknown one. */
export const sideOfCategory = (category: string | null | undefined): Side | null =>
  SIDE_KEYS.find((side) => SIDES[side].categories.includes(category || '')) || null;

/** The side one saved interest is on: a category, or Buy and Rent (Properties). */
export const sideOfInterest = (key: string): Side | null => (key === 'buy' || key === 'rent' ? 'properties' : sideOfCategory(key));

/**
 * The side most of a client's onboarding picks point to, or null on a tie or
 * with none. An older 'property' pick stands for Buy and Rent, as onboarding
 * shows it.
 */
export function sideOfInterests(interests: readonly unknown[] | null | undefined): Side | null {
  let lead = 0;
  for (const key of normalizeInterests(interests)) {
    const side = sideOfInterest(key);
    if (side) lead += (side === 'stays' ? 1 : -1) * (key === 'property' ? 2 : 1);
  }
  return lead > 0 ? 'stays' : lead < 0 ? 'properties' : null;
}

// The side used last, on this device: per account, or 'guest' for a visitor.
// Only the word stays or properties, so it is kept after sign-out.
const sideKey = (userId: string | null) => `${CACHE_NAMESPACES.marketplaceSide}${userId || 'guest'}`;

export function rememberedSide(userId: string | null): Side | null {
  try {
    const value = window.localStorage.getItem(sideKey(userId));
    return isSide(value) ? value : null;
  } catch {
    return null;
  }
}

export function rememberSide(userId: string | null, side: Side): void {
  try { window.localStorage.setItem(sideKey(userId), side); } catch { /* Storage unavailable: the rule decides again next time. */ }
}

/** The sidebar's Marketplace: straight to the side used last, else /marketplace decides (pages/marketplace.tsx). */
export function marketplacePath(userId: string | null): string {
  const side = rememberedSide(userId);
  return side ? SIDES[side].path : '/marketplace';
}

/**
 * The side that opens when the link names none: the side used last, then a
 * host's niche or the majority of a client's picks, then Stays.
 */
export function startSide(remembered: Side | null, profile: Pick<Profile, 'role' | 'interested_categories' | 'listing_categories'> | null | undefined): Side {
  if (remembered) return remembered;
  if (profile?.role === 'host') return sideOfCategory(profile.listing_categories?.[0]) || DEFAULT_SIDE;
  if (profile?.role === 'client') return sideOfInterests(profile.interested_categories) || DEFAULT_SIDE;
  return DEFAULT_SIDE;
}
