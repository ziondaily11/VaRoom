// Keyset ("seek") pagination for the Discover feeds. Both feeds are ordered
// newest posted first (live_since desc, id desc): a listing counts as posted
// when it last came online after being offline (published, brought back
// after its 30 days, a lapsed plan paid again, relisted), so it comes back at
// the top. A host's own listings are ordered by when they were created. Asking for the rows after the last
// listing already shown, instead of "skip N rows", means a listing published
// while someone scrolls does not push already-loaded rows into the next page
// (fetched twice) or push unseen rows out of it (skipped), and the database
// does not have to walk past every earlier row on deep pages.

export interface FeedCursorRow {
  id?: unknown;
  created_at?: unknown;
  live_since?: unknown;
}

/** What a feed is ordered by: posted (live_since) or created. */
export type FeedOrder = 'live_since' | 'created_at';

/** When a listing was posted, as Discover shows it (older rows without live_since: when created). */
export const postedAt = (listing: { live_since?: string | null; created_at?: string | null }) => listing.live_since || listing.created_at || '';

// PostgREST reserves , . : ( ) inside or=(...) values; quoted values may hold them.
const quote = (value: string) => `"${value.replace(/["\\]/g, '')}"`;

/**
 * The PostgREST `or` filter for rows strictly after `after` in
 * (`order` desc, id desc) order; null when `after` cannot be used, in
 * which case the caller falls back to the offset.
 */
export function feedCursorFilter(after: FeedCursorRow | null | undefined, order: FeedOrder = 'live_since'): string | null {
  const at = after ? after[order] : null;
  if (!after || typeof at !== 'string' || !at || typeof after.id !== 'string' || !after.id) return null;
  const value = quote(at);
  const id = quote(after.id);
  return `${order}.lt.${value},and(${order}.eq.${value},id.lt.${id})`;
}

interface PageableQuery<Q> {
  or(filter: string): Q;
  limit(count: number): Q;
  range(from: number, to: number): Q;
}

/**
 * One page of an already filtered and ordered query: after `after` when it
 * is known, else by offset (the first page, or an older cache entry).
 */
export function pageAfter<Q extends PageableQuery<Q>>(query: Q, offset: number, limit: number, after: FeedCursorRow | null | undefined, order: FeedOrder = 'live_since'): Q {
  const filter = offset > 0 ? feedCursorFilter(after, order) : null;
  return filter ? query.or(filter).limit(limit) : query.range(offset, offset + limit - 1);
}
