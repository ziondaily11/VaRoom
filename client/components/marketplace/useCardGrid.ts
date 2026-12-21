import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

// The listing-card grid's one size standard (Marketplace, /profile and
// public host profiles): cards aim for CARD_TARGET_WIDTH on every screen, as
// many whole columns as fit, never fewer than MIN_COLUMNS; on phones
// (SINGLE_COLUMN_QUERY) one full-width card per row. One ResizeObserver on
// the grid writes the result as CSS variables, so a resize re-lays the grid
// without a React render.

export const CARD_TARGET_WIDTH = 280;
/** The width a card aims for in the narrow rail beside the Marketplace map. */
export const MAP_CARD_TARGET = 230;
export const MIN_COLUMNS = 2;
/**
 * The Marketplace on laptops and desktops (wider than its PHONE_QUERY): five
 * cards to a row, each at least `target` wide, so a narrower screen shows
 * fewer instead of squeezing five. marketplaceStyles has the same rule for
 * the first paint.
 */
export const DESKTOP_GRID = { query: '(min-width: 861px)', target: 190, maxColumns: 5 } as const;
/**
 * Phones: one full-width card per row, on every page that shows these cards.
 * listingCardStyles has the same query, for the first paint and without
 * JavaScript; change both together.
 */
export const SINGLE_COLUMN_QUERY = '(max-width: 760px)';

/** Columns for a grid of the given inner width and column gap. */
export function gridColumns(width: number, gap: number, target: number = CARD_TARGET_WIDTH, minColumns: number = MIN_COLUMNS): number {
  if (!(width > 0)) return minColumns;
  return Math.max(minColumns, Math.floor((width + gap) / (target + gap)));
}

export interface CardGridOptions {
  /** Fewest columns at any width (default MIN_COLUMNS). */
  minColumns?: number;
  /** Most columns at any width (the Marketplace's custom filter shows two). */
  maxColumns?: number;
  /**
   * The width a card aims for (default CARD_TARGET_WIDTH). The Marketplace's
   * map mode asks for a narrower one, so the rail beside the map still holds
   * two columns of the same card instead of one very wide one.
   */
  target?: number;
  /**
   * The width under which the grid shows one full-width card per row
   * (SINGLE_COLUMN_QUERY by default). Read on each size change the observer
   * reports: crossing it always changes the grid's width, so no window
   * listener is needed.
   */
  singleColumnQuery?: string;
  /**
   * From this query up, another target and most columns (DESKTOP_GRID).
   * Read on each size change, as singleColumnQuery is.
   */
  wide?: { query: string; target: number; maxColumns: number };
  /** Told the column count whenever it changes (Marketplace sizes its pages by it). */
  onColumns?: (columns: number) => void;
}

// Layout before paint in the browser; a no-op during server rendering.
const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

export function useCardGrid(gridRef: RefObject<HTMLElement | null>, { minColumns = MIN_COLUMNS, maxColumns = Infinity, target = CARD_TARGET_WIDTH, singleColumnQuery = SINGLE_COLUMN_QUERY, wide, onColumns }: CardGridOptions = {}): void {
  // The latest callback, without re-creating the observer when it changes.
  const onColumnsRef = useRef(onColumns);
  onColumnsRef.current = onColumns;
  useIsomorphicLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid) return undefined;

    let lastWidth = -1;
    let lastColumns = 0;
    const apply = (width: number) => {
      if (width === lastWidth) return;
      lastWidth = width;
      const gap = parseFloat(getComputedStyle(grid).columnGap) || 0;
      const matches = (query?: string) => Boolean(query && window.matchMedia && window.matchMedia(query).matches);
      const big = wide && matches(wide.query) ? wide : null;
      const columns = matches(singleColumnQuery) ? 1
        : Math.min(big ? big.maxColumns : maxColumns, gridColumns(width, gap, big ? big.target : target, minColumns));
      if (columns !== lastColumns) {
        lastColumns = columns;
        grid.style.setProperty('--mkt-cols', String(columns));
        grid.dataset.cols = String(columns);
        onColumnsRef.current?.(columns);
      }
      const cardWidth = (width - gap * (columns - 1)) / columns;
      grid.style.setProperty('--mkt-card-w', `${Math.floor(cardWidth)}px`);
    };

    apply(grid.clientWidth);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      apply(Math.round(entry.contentRect.width));
    });
    observer.observe(grid);
    return () => observer.disconnect();
  }, [gridRef, minColumns, maxColumns, target, singleColumnQuery, wide]);
}
