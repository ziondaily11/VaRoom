import type { SupabaseClient } from '@supabase/supabase-js';
import { PHOTO_WIDTH, resolveStoredPhotoUrl } from '../../components/resolveStoredPhotoUrl';
import { formatPrice, normalizeListingTitle } from '../marketplace/marketplace';
import type { BookingDetails } from '../marketplace/marketplace';
import { marketplaceHref } from '../marketplace/drilldown';

// The landing page's "spaces" section: one card per niche, filled with the
// newest published listing of that niche, then a few more of that niche's
// newest for the card to rotate through. Fetched at build time and
// revalidated (ISR), so the landing page itself never talks to Supabase.

export type SpaceNicheId = 'property' | 'office' | 'airbnb' | 'venue' | 'hotel';

export interface SpaceNiche {
  id: SpaceNicheId;
  /** The label shown on the card. */
  label: string;
  /** Stored `listings.category` values; offices and shops are one niche. */
  categories: string[];
  /** The marketplace filter the card's fallback link opens. */
  marketplaceCategory: string;
}

/** In display order; the middle one starts in the centre. */
export const SPACE_NICHES: SpaceNiche[] = [
  { id: 'property', label: 'Property', categories: ['property'], marketplaceCategory: 'property' },
  { id: 'office', label: 'Offices & Shops', categories: ['office', 'shop'], marketplaceCategory: 'office' },
  { id: 'airbnb', label: 'Airbnbs', categories: ['airbnb'], marketplaceCategory: 'airbnb' },
  { id: 'venue', label: 'Event Venues', categories: ['venue'], marketplaceCategory: 'venue' },
  { id: 'hotel', label: 'Hotels', categories: ['hotel'], marketplaceCategory: 'hotel' },
];

export interface SpaceListing {
  id: string;
  title: string;
  summary: string;
  photoUrl: string | null;
  /** e.g. "KSh 4,500" */
  price: string | null;
  /** e.g. "/ night"; empty for a sale price. */
  priceUnit: string;
}

/** A listing a card shows: its first, or one it rotates to. Always has a photo. */
export interface SpaceSlide {
  listing: SpaceListing & { photoUrl: string };
  href: string;
}

export interface FeaturedSpace {
  /** The card's place in the row: the niche it stands for. */
  slot: SpaceNicheId;
  /** The niche of the listing shown. Differs from `slot` when an empty niche borrows a listing. */
  niche: SpaceNicheId;
  label: string;
  /** Null when the niche has no published listing yet. */
  listing: SpaceListing | null;
  /** Where the card's button goes. */
  href: string;
  /** More listings of the same niche the card rotates through after `listing`. */
  alternates?: SpaceSlide[];
}

interface ListingRow {
  id: string;
  title: string | null;
  description: string | null;
  category: string | null;
  listing_photos: Array<{ storage_path: string | null }> | null;
  listing_booking_details: BookingDetails | BookingDetails[] | null;
}

const SELECT = 'id,title,description,category,created_at,listing_photos(storage_path),listing_booking_details(*)';
/** Newest few per niche, so one with a photo and a real title can be chosen. */
const CANDIDATES = 8;
/** Listings a card rotates through, its first included. */
export const SLIDES_PER_CARD = 4;

const UNIT_LABELS: Record<string, string> = { sq_ft: 'sq ft', m2: 'm²' };

export function priceParts(details: ListingRow['listing_booking_details'], category: string | null): { price: string | null; priceUnit: string } {
  const price = formatPrice(details, category);
  if (!price || !Number.isFinite(price.amount) || price.amount <= 0) return { price: null, priceUnit: '' };
  const amount = `KSh ${price.amount.toLocaleString('en-KE')}`;
  if (price.isSale) return { price: `${price.isStarting ? 'From ' : ''}${amount}`, priceUnit: '' };
  return { price: amount, priceUnit: `/ ${UNIT_LABELS[price.unit] || price.unit}` };
}

function cleanSummary(value: string | null): string {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

const firstPhotoPath = (row: ListingRow): string | null => row.listing_photos?.find((photo) => photo.storage_path)?.storage_path || null;

/**
 * The listing shown for a niche: the newest with a real title whose photo
 * loads. A listing without a working photo is never shown.
 * `photoLoads` checks a resolved photo URL; it defaults to trusting it.
 */
export async function pickListing(
  rows: ListingRow[],
  photoUrlOf: (row: ListingRow) => string | null,
  photoLoads: (url: string) => Promise<boolean> = async () => true,
): Promise<{ row: ListingRow; photoUrl: string } | null> {
  const titled = rows.filter((row) => normalizeListingTitle(row.title) !== 'Property' || row.category === 'property');
  for (const row of titled) {
    const photoUrl = photoUrlOf(row);
    if (photoUrl && await photoLoads(photoUrl)) return { row, photoUrl };
  }
  return null;
}

/**
 * Remembers each photo check, and starts them all at once, so a build waits
 * for the slowest check instead of every check in turn.
 */
function sharedPhotoChecks(photoLoads: PhotoLoads, urls: Array<string | null>): PhotoLoads {
  const checks = new Map<string, Promise<boolean>>();
  const check: PhotoLoads = (url) => {
    let result = checks.get(url);
    if (!result) {
      result = photoLoads(url).catch(() => true);
      checks.set(url, result);
    }
    return result;
  };
  urls.forEach((url) => { if (url) void check(url); });
  return check;
}

/** Where the site's /api requests go (the /api rewrite in vercel.json). */
const API_ORIGIN = process.env.VAROOM_API_ORIGIN || 'https://server-4jlx.onrender.com';
/** The API can take several seconds to wake up. */
const PHOTO_CHECK_TIMEOUT_MS = 15000;

/**
 * Whether a card photo loads, checked at build time. Some stored photos
 * point at deleted files. The check downloads the first byte only: a HEAD
 * request cannot be used, since /api/photos redirects to a signed download
 * address that answers HEAD with 403. A photo is ruled out only by a
 * definite answer (an error status, or something that is not an image); a
 * timeout or network error keeps it, so a slow build never empties the
 * section. The page drops a card whose photo still fails in the browser.
 */
export async function photoLoadsAtBuild(url: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  const absolute = /^https?:\/\//i.test(url) ? url : url.startsWith('/api/') ? `${API_ORIGIN}${url}` : null;
  if (!absolute) return true;
  try {
    const response = await fetcher(absolute, { headers: { Range: 'bytes=0-0' }, signal: AbortSignal.timeout(PHOTO_CHECK_TIMEOUT_MS) });
    await response.body?.cancel().catch(() => {});
    const type = response.headers?.get('content-type') || '';
    return response.ok && (!type || type.startsWith('image/'));
  } catch {
    return true;
  }
}

const cardPhotoUrl = (row: ListingRow, client?: Pick<SupabaseClient, 'storage'> | null): string | null => (
  resolveStoredPhotoUrl(firstPhotoPath(row), 'listing-photos', client, PHOTO_WIDTH.card));

export function toFeaturedSpace(
  niche: SpaceNiche,
  row: ListingRow | null,
  client?: Pick<SupabaseClient, 'storage'> | null,
  photoUrl: string | null = row ? cardPhotoUrl(row, client) : null,
  slot: SpaceNicheId = niche.id,
): FeaturedSpace {
  const fallbackHref = marketplaceHref(niche.marketplaceCategory, []);
  if (!row) return { slot, niche: niche.id, label: niche.label, listing: null, href: fallbackHref };
  return { slot, niche: niche.id, label: niche.label, listing: toSpaceListing(row, photoUrl), href: listingHref(row) };
}

const listingHref = (row: ListingRow): string => `/booking?listing=${encodeURIComponent(row.id)}`;

function toSpaceListing<P extends string | null>(row: ListingRow, photoUrl: P): SpaceListing & { photoUrl: P } {
  return {
    id: row.id,
    title: normalizeListingTitle(row.title),
    summary: cleanSummary(row.description),
    photoUrl,
    ...priceParts(row.listing_booking_details, row.category),
  };
}

interface NicheListings {
  niche: SpaceNiche;
  rows: ListingRow[];
  /** All of the niche's public listings, not only the fetched candidates. */
  total: number;
  /** The query failed (its rows are empty because of that, not because the niche is). */
  failed: boolean;
}

async function fetchNicheListings(client: SupabaseClient, niche: SpaceNiche, nowIso: string, from = 0, size = CANDIDATES): Promise<NicheListings> {
  const { data, error, count } = await client
    .from('listings')
    .select(SELECT, { count: 'exact' })
    .order('created_at', { referencedTable: 'listing_photos' })
    .in('category', niche.categories)
    .eq('moderation_status', 'active')
    .eq('availability_status', 'available')
    // Online only; of the Silver / Gold listings only Gold is eligible for the landing page.
    .gt('live_until', nowIso)
    .or('listing_tier.is.null,listing_tier.eq.gold')
    .order('tier_rank', { ascending: false })
    .order('created_at', { ascending: false })
    .order('id')
    .range(from, from + size - 1);
  // A page past the last listing is answered with PGRST103 (range not satisfiable): the end, not a failure.
  const pastEnd = error?.code === 'PGRST103';
  if (error && !pastEnd) console.warn(`Landing spaces: ${niche.id} listings unavailable`, error.message);
  const rows = (data as ListingRow[] | null) || [];
  return { niche, rows, total: count ?? rows.length, failed: Boolean(error) && !pastEnd };
}

type PhotoLoads = (url: string) => Promise<boolean>;

/**
 * One card per niche, every one with a photo. A niche with no listing with a
 * working photo (or whose query failed) shows another listing from the niche
 * with the most listings, then the next largest, never the same listing
 * twice. A slot nothing can fill is left out.
 *
 * Then each card gets up to SLIDES_PER_CARD - 1 more unused listings of its
 * listing's niche to rotate through, dealt one per card per round, so a
 * borrowed card does not take everything its donor niche has left.
 */
export async function buildFeaturedSpaces(
  found: NicheListings[],
  client?: Pick<SupabaseClient, 'storage'> | null,
  checkPhoto: PhotoLoads = photoLoadsAtBuild,
): Promise<FeaturedSpace[]> {
  const photoUrlOf = (row: ListingRow) => cardPhotoUrl(row, client);
  const photoLoads = sharedPhotoChecks(checkPhoto, found.flatMap(({ rows }) => rows.map(photoUrlOf)));
  const used = new Set<string>();
  const unused = (rows: ListingRow[]) => rows.filter((row) => !used.has(row.id));

  const cards: Array<FeaturedSpace | null> = [];
  for (const { niche, rows } of found) {
    const picked = await pickListing(rows, photoUrlOf, photoLoads);
    if (picked) used.add(picked.row.id);
    cards.push(picked ? toFeaturedSpace(niche, picked.row, client, picked.photoUrl) : null);
  }

  const donors = found.filter((entry) => entry.rows.length).sort((a, b) => b.total - a.total);
  for (let i = 0; i < cards.length; i += 1) {
    if (cards[i]) continue;
    const slot = found[i].niche;
    let borrowed: FeaturedSpace | null = null;
    for (const donor of donors) {
      const picked = await pickListing(unused(donor.rows), photoUrlOf, photoLoads);
      if (!picked) continue;
      used.add(picked.row.id);
      borrowed = toFeaturedSpace(donor.niche, picked.row, client, picked.photoUrl, slot.id);
      break;
    }
    cards[i] = borrowed;
  }

  const filled = cards.filter((card): card is FeaturedSpace => card !== null);
  const rowsOf = new Map(found.map((entry) => [entry.niche.id, entry.rows]));
  for (let round = 1; round < SLIDES_PER_CARD; round += 1) {
    for (const card of filled) {
      // A card that found nothing in an earlier round will find nothing now.
      if ((card.alternates?.length ?? 0) < round - 1) continue;
      const picked = await pickListing(unused(rowsOf.get(card.niche) || []), photoUrlOf, photoLoads);
      if (!picked) continue;
      used.add(picked.row.id);
      card.alternates = [...(card.alternates || []), { listing: toSpaceListing(picked.row, picked.photoUrl), href: listingHref(picked.row) }];
    }
  }
  return filled;
}

export async function fetchFeaturedSpaces(client: SupabaseClient, photoLoads: PhotoLoads = photoLoadsAtBuild): Promise<FeaturedSpace[]> {
  const nowIso = new Date().toISOString();
  const found = await Promise.all(SPACE_NICHES.map((niche) => fetchNicheListings(client, niche, nowIso)));
  return buildFeaturedSpaces(found, client, photoLoads);
}

/** Listings per page of the endpoint the landing cards refill from. */
export const SPACE_PAGE_SIZE = 8;
/** Deepest page served: bounds the cache keys and the work any one request can ask for. */
export const MAX_SPACE_PAGE = 25;

export interface SpacePage {
  slides: SpaceSlide[];
  /** Whether the niche has more qualifying listings after this page. */
  hasMore: boolean;
}

export const spaceNicheById = (id: unknown): SpaceNiche | undefined => SPACE_NICHES.find((niche) => niche.id === id);

/**
 * One page of a niche's qualifying listings (the same rules and order as the
 * cards built into the page), for a card that has shown what it started
 * with. Photos are not checked here, which would make a page slow; the card
 * downloads each photo before showing it and drops one that fails.
 */
export async function fetchSpacePage(
  client: SupabaseClient,
  niche: SpaceNiche,
  page: number,
): Promise<SpacePage> {
  const from = page * SPACE_PAGE_SIZE;
  const { rows, total, failed } = await fetchNicheListings(client, niche, new Date().toISOString(), from, SPACE_PAGE_SIZE);
  // Not an empty page: the endpoint must not cache a failure as "nothing more".
  if (failed) throw new Error(`Listings of ${niche.id} unavailable`);
  const slides: SpaceSlide[] = [];
  for (const row of rows) {
    const photoUrl = cardPhotoUrl(row, client);
    if (!photoUrl || (normalizeListingTitle(row.title) === 'Property' && row.category !== 'property')) continue;
    slides.push({ listing: toSpaceListing(row, photoUrl), href: listingHref(row) });
  }
  return { slides, hasMore: from + rows.length < total };
}
