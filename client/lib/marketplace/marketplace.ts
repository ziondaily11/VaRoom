import type { SupabaseClient } from '@supabase/supabase-js';
import { listingMatchesInterests, normalizeInterests } from '../clientInterests';
import { pathFilter, pathFromQuery, type StepKey } from './drilldown';
import { postedAt } from '../discover/feedCursor';

// Marketplace listings (migrated from legacy-pages/marketplace.html): what is
// publicly listed, the search, the card display rules and the ordering.
// Import-free apart from types and the shared interest rule, so it can be tested directly.

export const CATEGORY_LABELS: Record<string, string> = {
  airbnb: 'Airbnbs', hotel: 'Hotels', venue: 'Event Venues', office: 'Offices', shop: 'Shops', property: 'Property',
};
export const CATEGORIES = ['all', ...Object.keys(CATEGORY_LABELS)];
// Marketplace is for fast scanning, so it is paged (Discover is the
// endless, social feed). Laptops and desktops: three full rows, whatever
// the columns (9 at three, 12 at four, 18 at six). Phones and tablets, two
// cards a row: twelve.
export const DESKTOP_ROWS = 3;
export const PHONE_PAGE_SIZE = 12;
export const PHONE_QUERY = '(max-width: 860px)';
export const pageSizeFor = (columns: number, phone: boolean) => (phone ? PHONE_PAGE_SIZE : DESKTOP_ROWS * Math.max(1, Math.floor(columns) || 1));
export const pageCount = (total: number, size: number) => Math.max(1, Math.ceil(total / size));

/** The page in the address (?page=3); 1 when missing or not a whole number above 0. */
export function pageFromQuery(value: unknown): number {
  const page = typeof value === 'string' && /^\d+$/.test(value) ? parseInt(value, 10) : 1;
  return page >= 1 ? page : 1;
}

/**
 * The pager's buttons: every page when there are few; otherwise the first and
 * last page, `siblings` either side of the current one, and gaps ("…") between.
 */
export function pageItems(current: number, total: number, siblings = 1): Array<number | 'gap'> {
  if (total <= 2 * siblings + 5) return Array.from({ length: total }, (_, index) => index + 1);
  const shown = new Set([1, total]);
  for (let page = current - siblings; page <= current + siblings; page += 1) if (page >= 1 && page <= total) shown.add(page);
  const pages = Array.from(shown).sort((a, b) => a - b);
  const items: Array<number | 'gap'> = [];
  pages.forEach((page, index) => {
    const before = pages[index - 1];
    // One page hidden: show it rather than "…".
    if (before !== undefined && page - before === 2) items.push(page - 1);
    else if (before !== undefined && page - before > 2) items.push('gap');
    items.push(page);
  });
  return items;
}

export const MARKETPLACE_SELECT = 'id,title,description,location_text,category,listing_purpose,under_offer,verified,rights_verified,created_at,live_since,tier_rank,host_id,'
  + 'host:profiles!listings_host_id_fkey(full_name,verified,avatar_url,username),'
  + 'listing_photos(storage_path),listing_booking_details(*)';

export interface BookingDetails {
  price_amount?: number | string | null;
  price_unit?: string | null;
  listing_purpose?: string | null;
  sale_price_amount?: number | string | null;
  sale_price_mode?: string | null;
  max_guests?: number | null;
  amenities?: string[] | null;
  location_text?: string | null;
  /** Property: the bedroom type ('Studio', '2 bedrooms', ...). Offices and Shops: their subtype. */
  size_or_type?: string | null;
  /** Property: apartment, house, bungalow, maisonette, townhouse or villa (drilldown.ts). */
  property_type?: string | null;
  bathrooms?: number | null;
  /** Airbnb: bedroom count (0 = studio). */
  bedrooms?: number | null;
}

export interface MarketplaceListing {
  id: string;
  title: string | null;
  location_text: string | null;
  category: string | null;
  /** Property: 'rent', 'sale' or 'both'. */
  listing_purpose?: string | null;
  /** A sale property with an offer in progress (migration 000087). */
  under_offer?: boolean | null;
  verified: boolean | null;
  created_at: string;
  /** When it last came online after being offline (paid again, relisted): newest posted first. */
  live_since?: string | null;
  /** 1 for a Gold listing, else 0: Gold comes before Silver and the rest. */
  tier_rank?: number | null;
  host_id: string;
  /** VaRoom checked the host may list it (step 2): with a verified host, the roof mark. */
  rights_verified?: boolean | null;
  /** Its host; with `rights_verified`, its `verified` puts the roof mark on the card. */
  host?: { verified?: boolean | null } | null;
  listing_photos: Array<{ storage_path: string | null }> | null;
  listing_booking_details: BookingDetails | BookingDetails[] | null;
  /** Read for an owner's own cards (/profile, the owner's public profile). */
  availability_status?: string | null;
  /** When it goes offline (its Silver / Gold term or the host's plan ends). */
  live_until?: string | null;
  publication_state?: string | null;
}

export interface MarketplaceSearch {
  q: string;
  category: string;
  /** Minimum guests (from a ?guests link); '' for any. */
  guests: string;
  /** The category's drill-down steps chosen so far (drilldown.ts), e.g. ['buy', 'apartment', '3']. */
  path?: string[];
}

/** The search's drill-down path (none when unset). */
export const searchPath = (search: MarketplaceSearch): string[] => search.path || [];

const first = <T,>(value: T | T[] | null | undefined): T | null => (Array.isArray(value) ? value[0] || null : value || null);

export function normalizeCategory(value: unknown): string {
  const category = String(value || 'all').trim().toLowerCase();
  return category === 'all' || Object.prototype.hasOwnProperty.call(CATEGORY_LABELS, category) ? category : 'all';
}

/** The search seeded from the URL (client home's "Browse as Marketplace" sends q and category). */
export function searchFromQuery(query: Record<string, string | string[] | undefined>): MarketplaceSearch {
  const one = (key: string) => (typeof query[key] === 'string' ? (query[key] as string) : '');
  const category = normalizeCategory(one('category'));
  return { q: one('q'), category, guests: one('guests'), path: pathFromQuery(category, (key: StepKey) => one(key)) };
}

export function categoryLabel(category: string | null | undefined): string {
  return (category && CATEGORY_LABELS[category]) || category || 'Property';
}

export interface CardPrice { amount: number; unit: string; isSale?: boolean; isStarting?: boolean }

/**
 * The card price. A property for sale shows its sale price. The purpose is on
 * the listing (listings.listing_purpose); older readers only have the details
 * row, so a sale-only property is also recognised by its price matching the
 * sale price (the wizard stores the sale price as price_amount for those).
 */
export function formatPrice(details: MarketplaceListing['listing_booking_details'], category: string | null, listingPurpose?: string | null): CardPrice | null {
  const d = first(details);
  if (!d) return null;
  const purpose = listingPurpose || d.listing_purpose
    || (d.sale_price_amount != null && d.price_amount != null && Number(d.price_amount) === Number(d.sale_price_amount) ? 'sale' : null);
  if (category === 'property' && purpose === 'sale' && d.sale_price_amount != null) {
    return { amount: Number(d.sale_price_amount), unit: '', isSale: true, isStarting: d.sale_price_mode === 'starting' };
  }
  if (d.price_amount == null) return null;
  return { amount: Number(d.price_amount), unit: d.price_unit || 'night' };
}

export function sanitizeLocationText(value: string | null | undefined): string {
  if (!value) return '';
  const cleaned = String(value).trim().replace(/\s+/g, ' ');
  if (!cleaned || /location to be added|not available|coming soon/i.test(cleaned)) return '';
  return cleaned;
}

export function normalizeListingTitle(value: unknown): string {
  const fallback = 'Property';
  if (!value || typeof value !== 'string') return fallback;
  const cleaned = value.replace(/\s+/g, ' ').trim();
  const normalized = cleaned.replace(/^\.+\s*$/, '').trim();
  if (!normalized || normalized.length <= 2 || /^(a|test|new|listing)$/i.test(normalized)) return fallback;
  return normalized;
}

export function cardLocation(listing: MarketplaceListing): string {
  return sanitizeLocationText(listing.location_text || (first(listing.listing_booking_details) || {}).location_text || '');
}

/**
 * Bedrooms and baths for a card. Property: from its type ('2 bedrooms' → '2';
 * 'Studio' and 'Bedsitter' as named). Airbnb: from the bedroom count (0 is a
 * studio). Both with the bathroom count.
 */
export function propertyRooms(listing: MarketplaceListing): { beds: string | null; baths: number | null } {
  const d = first(listing.listing_booking_details) || {};
  if (listing.category === 'airbnb') {
    const count = d.bedrooms != null && Number(d.bedrooms) >= 0 ? Number(d.bedrooms) : null;
    return { beds: count === null ? null : count === 0 ? 'Studio' : String(count), baths: d.bathrooms != null && Number(d.bathrooms) > 0 ? Number(d.bathrooms) : null };
  }
  if (listing.category !== 'property') return { beds: null, baths: null };
  const type = String(d.size_or_type || '').trim();
  const count = type.match(/^(\d+)\s*bed/i);
  const beds = count ? count[1] : /^(studio|bedsitter)$/i.test(type) ? type : null;
  const baths = d.bathrooms != null && Number(d.bathrooms) > 0 ? Number(d.bathrooms) : null;
  return { beds, baths };
}

export type CategoryTone = 'green' | 'amber' | 'violet' | 'blue' | 'rose' | 'teal';

const CATEGORY_TONES: Record<string, CategoryTone> = {
  airbnb: 'green', hotel: 'amber', venue: 'violet', office: 'blue', shop: 'rose', property: 'teal',
};

/** The colour of a card's category tag. */
export function categoryTone(category: string | null | undefined): CategoryTone {
  return (category && CATEGORY_TONES[category]) || 'teal';
}

/** A looking-soon client's interests (categories, plus 'buy' / 'rent' for property), ranked first in the default view. */
export function preferredCategories(profile: { role?: string | null; looking_timeline?: string | null; interested_categories?: string[] | null } | null): string[] {
  if (!profile || profile.role !== 'client' || profile.looking_timeline !== 'soon') return [];
  return normalizeInterests(profile.interested_categories)
    .filter((key) => key === 'buy' || key === 'rent' || Object.prototype.hasOwnProperty.call(CATEGORY_LABELS, key));
}

/** Whether a listing matches the client's interests (property by rent / sale). */
export function isPreferred(listing: MarketplaceListing, preferred: string[]): boolean {
  const details = first(listing.listing_booking_details);
  return listingMatchesInterests({ category: listing.category, purpose: listing.listing_purpose || (details && details.listing_purpose) || null }, preferred);
}

/** Preferred categories first while browsing all without a search, then Gold before Silver and the rest, then newest posted. */
export function orderListings(listings: MarketplaceListing[], search: MarketplaceSearch, preferred: string[]): MarketplaceListing[] {
  const seen = new Set<string>();
  const unique = listings.filter((listing) => {
    if (!listing || !listing.id || seen.has(listing.id)) return false;
    seen.add(listing.id);
    return true;
  });
  const rankPreferred = search.category === 'all' && !search.q && preferred.length > 0;
  return unique.slice().sort((a, b) => {
    if (rankPreferred) {
      const ap = isPreferred(a, preferred);
      const bp = isPreferred(b, preferred);
      if (ap !== bp) return ap ? -1 : 1;
    }
    return (Number(b.tier_rank) || 0) - (Number(a.tier_rank) || 0)
      || new Date(postedAt(b)).getTime() - new Date(postedAt(a)).getTime();
  });
}

/** The ilike search term, or '' (commas, parentheses and % would break the filter). */
export function searchTerm(q: string): string {
  return q.replace(/[%(),]/g, ' ').trim();
}

export interface ListingPage {
  listings: MarketplaceListing[];
  /** Every listing the search matches, for the pager. */
  total: number;
}

/**
 * One page (`page` from 1, `size` listings) of publicly listed spaces:
 * active, available and within any paid term, with the total for the pager
 * counted in the same request.
 */
export async function fetchListingPage(client: SupabaseClient, search: MarketplaceSearch, page: number, size: number, now: Date = new Date()): Promise<ListingPage> {
  const offset = (Math.max(1, page) - 1) * size;
  const filter = pathFilter(search.category, searchPath(search));
  const guests = parseInt(search.guests, 10);
  const minGuests = Number.isInteger(guests) && guests > 0 ? guests : null;
  // Every filter on the details row needs the join below, or it would narrow
  // only the details inside each listing and leave the listings (and the
  // pager's count) untouched.
  const filtersDetails = Boolean(filter.propertyType || filter.sizeOrType || minGuests);
  const rowsFrom = (start: number) => {
    let query = client
      .from('listings')
      // A filter on the details row (a drill-down step, or guests) must narrow the listings themselves, so it joins them (!inner).
      .select(filtersDetails ? MARKETPLACE_SELECT.replace('listing_booking_details(*)', 'listing_booking_details!inner(*)') : MARKETPLACE_SELECT, { count: 'exact' })
      .range(start, start + size - 1)
      .eq('moderation_status', 'active')
      .eq('availability_status', 'available')
      // Online only: within its Silver / Gold term or the host's plan (listings.live_until).
      .gt('live_until', now.toISOString());
    if (search.category !== 'all') query = query.eq('category', search.category);
    if (filter.purposes) {
      query = filter.includeNoPurpose
        ? query.or(`listing_purpose.in.(${filter.purposes.join(',')}),listing_purpose.is.null`)
        : query.in('listing_purpose', filter.purposes);
    }
    if (filter.propertyType) query = query.eq('listing_booking_details.property_type', filter.propertyType);
    if (filter.sizeOrType) query = query.ilike('listing_booking_details.size_or_type', filter.sizeOrType);
    const term = searchTerm(search.q);
    if (term) query = query.or(`title.ilike.%${term}%,location_text.ilike.%${term}%,category.ilike.%${term}%`);
    // A place that has not said how many guests it takes still matches (an
    // office or a shop never does): this rules out the ones too small, not the
    // ones that are silent. minGuests is the parsed number, never the address.
    if (minGuests) {
      query = query.or(`max_guests.gte.${minGuests},max_guests.is.null`, { referencedTable: 'listing_booking_details' });
    }
    // Gold listings (tier_rank 1) come before Silver and every other listing, newest posted first within each.
    return query.order('tier_rank', { ascending: false }).order('live_since', { ascending: false, nullsFirst: false });
  };
  const { data, error, count } = await rowsFrom(offset);
  // A page past the end (an old link, fewer places now): the server refuses the range,
  // so the first page says how many there are, and the page moves to the last one.
  if (error && (error as { code?: string }).code === 'PGRST103' && offset > 0) {
    const first = await rowsFrom(0);
    if (first.error) throw first.error;
    return { listings: [], total: first.count || 0 };
  }
  if (error) throw error;
  // The joined query has already applied every filter, so the rows and the
  // count agree: no listing is dropped here after being counted there.
  const listings = (data || []) as unknown as MarketplaceListing[];
  return { listings, total: typeof count === 'number' ? count : offset + listings.length };
}

// Recent pages per search, for returning to the Marketplace (public data).
const PAGE_TTL_MS = 2 * 60 * 1000;
const pages = new Map<string, { page: ListingPage; at: number }>();

export const pageKey = (search: MarketplaceSearch, page: number, size: number) => JSON.stringify([search.q, search.category, search.guests, searchPath(search), page, size]);

export function getCachedPage(search: MarketplaceSearch, page: number, size: number, now: number = Date.now()): ListingPage | null {
  const entry = pages.get(pageKey(search, page, size));
  return entry && now - entry.at < PAGE_TTL_MS ? entry.page : null;
}

export function setCachedPage(search: MarketplaceSearch, page: number, size: number, value: ListingPage, now: number = Date.now()): void {
  pages.set(pageKey(search, page, size), { page: value, at: now });
  if (pages.size > 60) pages.delete(pages.keys().next().value as string);
}

// ---------- Coming back to the list ----------

/**
 * Where each page was scrolled when the guest left the Marketplace, so Back
 * from a listing shows the same page at the same place. In memory only; two
 * minutes, like the pages above.
 */
const scrolls = new Map<string, { top: number; at: number }>();
const scrollKey = (search: MarketplaceSearch, page: number) => JSON.stringify([search.q, search.category, search.guests, searchPath(search), page]);

export function getListScroll(search: MarketplaceSearch, page: number, now: number = Date.now()): number | null {
  const entry = scrolls.get(scrollKey(search, page));
  return entry && now - entry.at < PAGE_TTL_MS ? entry.top : null;
}

export function setListScroll(search: MarketplaceSearch, page: number, top: number, now: number = Date.now()): void {
  scrolls.delete(scrollKey(search, page));
  scrolls.set(scrollKey(search, page), { top, at: now });
  if (scrolls.size > 20) scrolls.delete(scrolls.keys().next().value as string);
}

/**
 * What the summary line says about the search, one part per removable filter.
 * The category and its steps are the breadcrumb, not chips.
 */
export function searchSummary(search: MarketplaceSearch): Array<{ key: 'q' | 'guests'; label: string }> {
  const parts: Array<{ key: 'q' | 'guests'; label: string }> = [];
  if (search.q.trim()) parts.push({ key: 'q', label: `“${search.q.trim()}”` });
  const guests = parseInt(search.guests, 10);
  if (guests > 0) parts.push({ key: 'guests', label: `${guests}+ guests` });
  return parts;
}

/** The empty state for a search that found nothing. */
export function emptyMessage(search: MarketplaceSearch): { title: string; text: string } {
  if (search.q.trim()) return { title: 'No places found', text: `Nothing matches “${search.q.trim()}”. Try another word, an area or a city.` };
  if (searchPath(search).length) return { title: 'No places here yet', text: 'Nothing listed matches every step yet. Go back a step in the trail above.' };
  if (search.category !== 'all' || search.guests) return { title: 'No places here yet', text: 'Try another category, or clear the filters.' };
  return { title: 'No places listed yet', text: 'New places appear here as soon as hosts publish them.' };
}
