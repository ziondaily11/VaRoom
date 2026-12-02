import React, { useEffect, useRef } from 'react';

// The Marketplace category picker: one row of rectangular tiles, each with
// its category photo (the onboarding pictures) behind a scrim, the selected
// one filled with the accent. The row never wraps — at any width it scrolls
// sideways — so the categories stay on one line on phones.
//
// The same row shows a category's drill-down step (Property: Buy/Rent → type
// → bedrooms), whose options have no photo.

export interface CategoryTile {
  /** What choosing the tile selects: a category key, or a step option's value. */
  value: string;
  label: string;
  /** The tile's photo (public/assets); none for All and the drill-down steps. */
  image?: string;
}

export default function CategoryStrip({ label, tiles, active, controls, stepKey, onPick }: {
  /** The row's accessible name. */
  label: string;
  tiles: CategoryTile[];
  /** The selected tile's value ('' when no step option is chosen yet). */
  active: string;
  /** The id of the region the row filters. */
  controls?: string;
  /** Set on a drill-down row, for the step the tiles belong to. */
  stepKey?: string;
  onPick: (value: string) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  // Keep the selected tile in view (a category chosen off-screen, or a row
  // restored from the address on a narrow screen). A step row that swaps for
  // the next step is a new component, so it scrolls on mount.
  useEffect(() => {
    const tile = row.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    tile?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);
  return (
    <div className="mkt-cats" role="tablist" aria-label={label} ref={row}>
      {tiles.map((tile) => (
        <button
          key={tile.value}
          type="button"
          role="tab"
          className={`mkt-cat${tile.image ? '' : ' is-plain'}`}
          aria-selected={active === tile.value}
          aria-controls={controls}
          data-category={stepKey ? undefined : tile.value}
          data-step={stepKey}
          data-value={stepKey ? tile.value : undefined}
          onClick={() => onPick(tile.value)}
        >
          {tile.image && <img className="mkt-cat-photo" src={tile.image} alt="" loading="lazy" decoding="async" draggable={false} />}
          <span className="mkt-cat-label">{tile.label}</span>
        </button>
      ))}
    </div>
  );
}

/** The picker's styles, scoped under .marketplace-page (marketplaceStyles). */
export const CATEGORY_STRIP_STYLES = `
  .marketplace-page .mkt-cats{
    display:flex; align-items:stretch; gap:8px; min-width:0; max-width:100%; padding:2px 0;
    overflow-x:auto; overflow-y:hidden; overscroll-behavior-x:contain; scrollbar-width:none; -webkit-overflow-scrolling:touch;
  }
  .marketplace-page .mkt-cats::-webkit-scrollbar{ display:none; }
  .marketplace-page .mkt-cat{
    position:relative; flex:0 0 auto; display:inline-flex; align-items:center; justify-content:center;
    height:52px; min-width:124px; padding:0 20px; border:0; border-radius:8px; overflow:hidden;
    background:#1B1D21; color:#FFFFFF; font-size:.85rem; font-weight:700; line-height:1.2; white-space:nowrap;
    transition:transform var(--motion-press,120ms) var(--ease-out,ease), box-shadow var(--motion-quick,200ms) var(--ease-out,ease);
  }
  /* All and the drill-down options have no photo: a flat tile in the page's own ink. */
  .marketplace-page .mkt-cat.is-plain{ background:var(--soft); color:var(--ink); }
  .marketplace-page .mkt-cat-photo{
    position:absolute; inset:0; width:100%; height:100%; object-fit:cover; z-index:0;
    filter:brightness(.42) saturate(.9); transition:filter var(--motion-quick,200ms) var(--ease-out,ease);
  }
  .marketplace-page .mkt-cat-label{ position:relative; z-index:1; }
  .marketplace-page .mkt-cat[aria-selected="true"]{ background:var(--red); color:#FFFFFF; box-shadow:0 2px 10px rgba(196,30,58,.28); }
  .marketplace-page .mkt-cat[aria-selected="true"] .mkt-cat-photo{ filter:brightness(.34) saturate(0) opacity(.5); }
  .marketplace-page .mkt-cat:active{ transform:scale(var(--press-scale,.97)); }
  .marketplace-page .mkt-cat:focus-visible{ outline:2px solid var(--red); outline-offset:2px; }
  @media (hover:hover){
    .marketplace-page .mkt-cat:not([aria-selected="true"]):hover .mkt-cat-photo{ filter:brightness(.55) saturate(1); }
    .marketplace-page .mkt-cat.is-plain:not([aria-selected="true"]):hover{ background:var(--nav-active-bg); }
  }
  @media (max-width:860px){
    .marketplace-page .mkt-cat{ height:46px; min-width:104px; padding:0 16px; font-size:.8rem; }
  }
  @media (prefers-reduced-motion:reduce){
    .marketplace-page .mkt-cat, .marketplace-page .mkt-cat-photo{ transition:none; }
    .marketplace-page .mkt-cat:active{ transform:none; }
  }
`;
