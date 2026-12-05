import React, { useEffect, useRef } from 'react';

// The category picker: one row of rectangular tiles, each with its category
// photo behind a scrim, the selected one filled with the accent. The row
// never wraps — at any width it scrolls sideways — so the categories stay on
// one line on phones.
//
// The Marketplace also shows a category's drill-down step in this row
// (Property: Buy/Rent → type → bedrooms). Client Home and Host Home use the
// top row only: they filter their feed by category and never step into one.
//
// The styles travel with the component (like SegmentedTabs) so every page
// that draws the row gets the same one.

export interface CategoryTile {
  /** What choosing the tile selects: a category key, or a step option's value. */
  value: string;
  label: string;
  /** The tile's photo (public/assets); none for All and the drill-down steps. */
  image?: string;
}

export default function CategoryStrip({ label, tiles, active, controls, stepKey, compact, onPick }: {
  /** The row's accessible name. */
  label: string;
  tiles: CategoryTile[];
  /** The selected tile's value ('' when no step option is chosen yet). */
  active: string;
  /** The id of the region the row filters. */
  controls?: string;
  /** Set on a drill-down row, for the step the tiles belong to. */
  stepKey?: string;
  /** Half the tile, for the row that floats on the Marketplace map. */
  compact?: boolean;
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
    <>
    <style dangerouslySetInnerHTML={{ __html: CATEGORY_STRIP_STYLES }} />
    <div className={`mkt-cats${compact ? ' is-compact' : ''}`} role="tablist" aria-label={label} ref={row}>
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
    </>
  );
}

/** The picker's styles. Unscoped: the row looks the same on every page that draws it. */
export const CATEGORY_STRIP_STYLES = `
  .mkt-cats{
    display:flex; align-items:stretch; gap:8px; min-width:0; max-width:100%; padding:2px 0;
    overflow-x:auto; overflow-y:hidden; overscroll-behavior-x:contain; scrollbar-width:none; -webkit-overflow-scrolling:touch;
  }
  .mkt-cats::-webkit-scrollbar{ display:none; }
  .mkt-cat{
    position:relative; flex:0 0 auto; display:inline-flex; align-items:center; justify-content:center;
    height:39px; min-width:124px; padding:0 20px; border:0; border-radius:8px; overflow:hidden;
    background:#1B1D21; color:#FFFFFF; font-size:.85rem; font-weight:700; line-height:1.2; white-space:nowrap;
    transition:transform var(--motion-press,120ms) var(--ease-out,ease), box-shadow var(--motion-quick,200ms) var(--ease-out,ease);
  }
  /* Every tile carries a photo; this is the fallback if one is ever missing. */
  .mkt-cat.is-plain{ background:var(--soft, var(--home-fill, rgba(118,118,128,.12))); color:var(--ink, #24211E); }
  .mkt-cat-photo{
    position:absolute; inset:0; width:100%; height:100%; object-fit:cover; z-index:0;
    filter:brightness(.38) saturate(.9); transition:filter var(--motion-quick,200ms) var(--ease-out,ease);
  }
  /* The scrim darkens the photo, but a bright one still washed the word out:
     the label is white in both themes and carries its own shadow, so it reads
     whatever is behind it. Only a tile with no photo takes the page's ink. */
  .mkt-cat-label{ position:relative; z-index:1; color:#FFFFFF; text-shadow:0 1px 3px rgba(0,0,0,.65), 0 0 10px rgba(0,0,0,.45); }
  .mkt-cat.is-plain .mkt-cat-label{ color:var(--ink, #24211E); text-shadow:none; }
  .mkt-cat[aria-selected="true"]{ background:var(--red, #C41E3A); color:#FFFFFF; box-shadow:0 2px 10px rgba(196,30,58,.28); }
  .mkt-cat[aria-selected="true"] .mkt-cat-photo{ filter:brightness(.34) saturate(0) opacity(.5); }
  .mkt-cat:active{ transform:scale(var(--press-scale,.97)); }
  .mkt-cat:focus-visible{ outline:2px solid var(--red, #C41E3A); outline-offset:2px; }
  @media (hover:hover){
    .mkt-cat:not([aria-selected="true"]):hover .mkt-cat-photo{ filter:brightness(.55) saturate(1); }
    .mkt-cat.is-plain:not([aria-selected="true"]):hover{ background:var(--nav-active-bg, var(--home-fill, rgba(118,118,128,.12))); }
  }
  @media (max-width:860px){
    .mkt-cat{ height:35px; min-width:104px; padding:0 16px; font-size:.8rem; }
  }
  /* Compact: the same tile at half the area (27x88 against 39x124), for the row
     that floats on the map, where the map wants the height back. On a touch
     screen the height stays as it is, because a tile has to be hittable, so
     only the width comes down there. */
  .mkt-cats.is-compact{ gap:6px; }
  .mkt-cats.is-compact .mkt-cat{ height:27px; min-width:88px; padding:0 12px; border-radius:6px; font-size:.72rem; }
  @media (max-width:860px){
    .mkt-cats.is-compact .mkt-cat{ height:35px; min-width:88px; font-size:.75rem; }
  }
  @media (prefers-reduced-motion:reduce){
    .mkt-cat, .mkt-cat-photo{ transition:none; }
    .mkt-cat:active{ transform:none; }
  }
`;
