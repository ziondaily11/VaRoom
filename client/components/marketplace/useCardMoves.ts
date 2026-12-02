import { useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * While `on`, each listing card glides from where it was to its new place when
 * the grid's order (`order`, the listing ids) changes, and a card new to the
 * grid fades in. Used while a client picks interests over Marketplace; nothing
 * moves with reduced motion.
 */
export function useCardMoves(gridRef: RefObject<HTMLElement | null>, on: boolean, order: string): void {
  const rects = useRef(new Map<string, DOMRect>());
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid || !on) { rects.current.clear(); return; }
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const first = rects.current.size === 0;
    const next = new Map<string, DOMRect>();
    grid.querySelectorAll<HTMLElement>(':scope > [data-listing-id]').forEach((card) => {
      const id = card.dataset.listingId || '';
      const rect = card.getBoundingClientRect();
      next.set(id, rect);
      if (first || still || typeof card.animate !== 'function') return;
      const before = rects.current.get(id);
      if (!before) card.animate([{ opacity: 0, transform: 'scale(.94)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'ease-out' });
      else if (before.left !== rect.left || before.top !== rect.top) {
        card.animate([{ transform: `translate(${before.left - rect.left}px, ${before.top - rect.top}px)` }, { transform: 'none' }], { duration: 520, easing: 'cubic-bezier(.2,.8,.2,1)' });
      }
    });
    rects.current = next;
  }, [gridRef, on, order]);
}
