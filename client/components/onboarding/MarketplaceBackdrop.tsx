import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { getSupabaseClient } from '../../lib/supabase/client';
import { CATEGORIES, CATEGORY_LABELS, fetchListingPage, picksFirst, type MarketplaceListing } from '../../lib/marketplace/marketplace';
import MarketplaceCard from '../marketplace/MarketplaceCard';
import SegmentedTabs from '../ui/SegmentedTabs';
import { MARKETPLACE_STYLES } from '../marketplace/marketplaceStyles';
import { useCardGrid } from '../marketplace/useCardGrid';

// Behind the client's "What are you looking for?" card: the Marketplace they
// are about to land on (the shell's icon rail, the real header and real
// listing cards), lightly blurred. Each pick slides the matching cards to the
// front, as Marketplace will order them. Look only: inert, no video lookups,
// one listings request kept for the visit (the photos it loads are cached for
// Marketplace itself).

const POOL = 24;
const SHOWN = 12;
const ALL = { q: '', category: 'all', guests: '', path: [] };
let pool: Promise<MarketplaceListing[]> | null = null;

function loadPool(): Promise<MarketplaceListing[]> {
  const client = getSupabaseClient();
  if (!client) return Promise.resolve([]);
  if (!pool) {
    pool = fetchListingPage(client, ALL, 1, POOL).then((page) => page.listings, () => {
      pool = null;
      return [];
    });
  }
  return pool;
}

const noop = () => {};

export function MarketplaceBackdrop({ interests }: { interests: readonly string[] }) {
  const [listings, setListings] = useState<MarketplaceListing[]>([]);
  const gridRef = useRef<HTMLDivElement>(null);
  const rects = useRef(new Map<string, DOMRect>());
  useCardGrid(gridRef);

  useEffect(() => {
    let live = true;
    void loadPool().then((loaded) => { if (live) setListings(loaded); });
    return () => { live = false; };
  }, []);

  // The picks first (in Marketplace's order), the rest after.
  const { shown, matches } = useMemo(() => {
    const ordered = picksFirst(listings, interests);
    return { shown: ordered.listings.slice(0, SHOWN), matches: interests.length ? ordered.matches : SHOWN };
  }, [listings, interests]);

  // Each card glides from where it was to its new place.
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const next = new Map<string, DOMRect>();
    grid.querySelectorAll<HTMLElement>(':scope > .card').forEach((card) => {
      const id = card.dataset.listingId || '';
      const rect = card.getBoundingClientRect();
      next.set(id, rect);
      const before = rects.current.get(id);
      if (still || typeof card.animate !== 'function' || !rects.current.size) return;
      if (!before) card.animate([{ opacity: 0, transform: 'scale(.94)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'ease-out' });
      else if (before.left !== rect.left || before.top !== rect.top) {
        card.animate([{ transform: `translate(${before.left - rect.left}px, ${before.top - rect.top}px)` }, { transform: 'none' }], { duration: 520, easing: 'cubic-bezier(.2,.8,.2,1)' });
      }
    });
    rects.current = next;
  }, [shown]);

  return (
    <div className="onb-home onb-mkt" aria-hidden="true" inert>
      <style dangerouslySetInnerHTML={{ __html: MARKETPLACE_STYLES }} />
      {/* The cards that do not match step back. */}
      <style dangerouslySetInnerHTML={{ __html: `.onb-mkt .grid > .card:nth-child(n + ${matches + 1}){ opacity:.4; }` }} />
      <div className="onb-mkt-frame">
        <div className="onb-mkt-rail"><span>V</span>{Array.from({ length: 6 }, (_, i) => <i key={i} />)}</div>
        <div className="marketplace-page">
          <header className="mkt-header">
            <div className="mkt-title-row">
              <div className="mkt-heading"><h1>Marketplace</h1></div>
              <div className="mkt-search"><input type="search" placeholder="Search by area, city or name" readOnly tabIndex={-1} /></div>
            </div>
            <div className="category-strip">
              <SegmentedTabs label="Property categories" activeKey="all">
                {CATEGORIES.map((category) => (
                  <button key={category} type="button" role="tab" aria-selected={category === 'all'} tabIndex={-1}>
                    {category === 'all' ? 'All' : CATEGORY_LABELS[category]}
                  </button>
                ))}
              </SegmentedTabs>
            </div>
          </header>
          <div className="mkt-body">
            <main className="results-col">
              <div className="grid" ref={gridRef}>
                {shown.map((listing) => (
                  <MarketplaceCard
                    key={listing.id}
                    listing={listing}
                    saved={false}
                    token={null}
                    onOpen={noop}
                    onSave={noop}
                    preview
                  />
                ))}
              </div>
            </main>
          </div>
        </div>
      </div>
    </div>
  );
}
