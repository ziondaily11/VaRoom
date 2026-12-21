import React from 'react';
import CategoryStrip from './CategoryStrip';
import { SwapIcon } from '../shell/SwapIcon';
import { HOME_SIDE_TILES } from '../../lib/marketplace/categoryTiles';
import { otherSide, SIDES, type Side } from '../../lib/marketplace/sides';

// Client Home's and Host Home's category row. Home follows the side
// (docs/marketplace/STAYS_AND_PROPERTIES_PLAN.md, Stage 5): the tiles are
// the side's, and the button after them turns Home to the other side. Until
// the side is known the row keeps its height, empty, so nothing jumps.
export default function HomeCategoryRow({ side, active, onPick, onSide }: {
  side: Side | null;
  active: string;
  onPick: (category: string) => void;
  onSide: (side: Side) => void;
}) {
  const other = side && otherSide(side);
  return (
    <div className="home-side-row">
      <style dangerouslySetInnerHTML={{ __html: HOME_SIDE_ROW_STYLES }} />
      {side && other && (
        <>
          <CategoryStrip label={`${SIDES[side].label} categories`} tiles={HOME_SIDE_TILES[side]} active={active} onPick={onPick} />
          <button type="button" className="home-side-switch" onClick={() => onSide(other)}>{SIDES[other].label}<SwapIcon /></button>
        </>
      )}
    </div>
  );
}

const HOME_SIDE_ROW_STYLES = `
  .home-side-row{ display:flex; align-items:center; gap:8px; width:100%; min-width:0; min-height:43px; }
  .home-side-switch{
    flex:0 0 auto; display:inline-flex; align-items:center; gap:6px; height:39px; margin-left:auto; padding:0 14px;
    border:1px solid var(--line-strong, var(--line, rgba(118,118,128,.28))); border-radius:8px; background:transparent;
    color:var(--ink, #24211E); font:inherit; font-size:.85rem; font-weight:700; white-space:nowrap; cursor:pointer;
    transition:background var(--motion-micro,150ms) var(--ease-out,ease), transform var(--motion-press,120ms) var(--ease-out,ease);
  }
  .home-side-switch:active{ transform:scale(var(--press-scale,.97)); }
  .home-side-switch:focus-visible{ outline:2px solid var(--red, #C41E3A); outline-offset:2px; }
  @media (hover:hover){ .home-side-switch:hover{ background:var(--soft, var(--home-fill, rgba(118,118,128,.12))); } }
  @media (max-width:860px){
    .home-side-row{ min-height:39px; }
    .home-side-switch{ height:35px; padding:0 12px; font-size:.8rem; }
  }
  @media (prefers-reduced-motion:reduce){
    .home-side-switch{ transition:none; }
    .home-side-switch:active{ transform:none; }
  }
`;
