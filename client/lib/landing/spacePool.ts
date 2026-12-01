import type { SpaceNicheId, SpacePage, SpaceSlide } from './featuredSpaces';

// The listings the landing cards move on to after the ones built into the
// page. One pool per kind of space, shared by every card of that kind, that
// fetches a page only when a card asks for more than the pool holds, never
// hands out a listing twice, and never fetches the same page twice at once.

export type FetchSpacePage = (niche: SpaceNicheId, page: number) => Promise<SpacePage>;

interface NichePool {
  items: SpaceSlide[];
  nextPage: number;
  hasMore: boolean;
  loading: Promise<void> | null;
  retryAt: number;
}

/** After a failed fetch, wait this long before asking again. */
const RETRY_AFTER_MS = 30000;

export interface SpacePool {
  /** Up to `count` unseen listings; fewer when the kind has none left (or the fetch failed). */
  take(niche: SpaceNicheId, count: number): Promise<SpaceSlide[]>;
  /** The kind has no listing left to give. */
  exhausted(niche: SpaceNicheId): boolean;
}

export function createSpacePool(fetchPage: FetchSpacePage, alreadyShown: Iterable<string>, now: () => number = Date.now): SpacePool {
  const seen = new Set(alreadyShown);
  const pools = new Map<SpaceNicheId, NichePool>();
  const poolOf = (niche: SpaceNicheId): NichePool => {
    let pool = pools.get(niche);
    if (!pool) {
      pool = { items: [], nextPage: 0, hasMore: true, loading: null, retryAt: 0 };
      pools.set(niche, pool);
    }
    return pool;
  };

  const load = (niche: SpaceNicheId, pool: NichePool): Promise<void> => {
    if (!pool.loading) {
      pool.loading = fetchPage(niche, pool.nextPage).then((page) => {
        pool.nextPage += 1;
        pool.hasMore = page.hasMore;
        for (const slide of page.slides) {
          if (seen.has(slide.listing.id)) continue;
          seen.add(slide.listing.id);
          pool.items.push(slide);
        }
      }, () => {
        pool.retryAt = now() + RETRY_AFTER_MS;
      }).finally(() => { pool.loading = null; });
    }
    return pool.loading;
  };

  return {
    async take(niche, count) {
      const pool = poolOf(niche);
      while (pool.items.length < count && pool.hasMore && now() >= pool.retryAt) {
        await load(niche, pool);
        if (pool.retryAt > now()) break;
      }
      return pool.items.splice(0, count);
    },
    exhausted(niche) {
      const pool = poolOf(niche);
      return !pool.hasMore && pool.items.length === 0;
    },
  };
}

/** The endpoint's answer for one page (see pages/api/landing/spaces.ts). */
export async function fetchSpacePageFromApi(niche: SpaceNicheId, page: number, signal?: AbortSignal): Promise<SpacePage> {
  const response = await fetch(`/api/landing/spaces?niche=${encodeURIComponent(niche)}&page=${page}`, { signal });
  if (!response.ok) throw new Error(`Spaces page ${response.status}`);
  return response.json() as Promise<SpacePage>;
}
