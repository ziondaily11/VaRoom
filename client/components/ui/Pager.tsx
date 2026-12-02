import React from 'react';
import { pageItems } from '../../lib/marketplace/marketplace';

// The shared pager: one bar with Previous at the left, the page numbers in
// the middle (the first, the last, and those around the current one, "…"
// between) and Next at the right. Phones show one page either side and the
// arrows alone; wider screens two and the words.
//
// `pagerStyles(scope)` takes the class of the element that holds it, the way
// the listing cards do, so any page can show the same pager. The scope must
// define --card, --ink, --muted, --line, --line-strong and --soft.

export default function Pager({ page, pages, phone, onPage }: { page: number; pages: number; phone: boolean; onPage: (page: number) => void }) {
  if (pages <= 1) return null;
  return (
    <nav className="vr-pager" aria-label="Pages">
      <button type="button" className="vr-pager-step" disabled={page <= 1} aria-label="Previous page" onClick={() => onPage(page - 1)}>
        <span aria-hidden="true">←</span><span className="vr-pager-word">Previous</span>
      </button>
      <div className="vr-pager-nums">
        {pageItems(page, pages, phone ? 1 : 2).map((item, index) => (item === 'gap'
          ? <span key={`gap-${index}`} className="vr-pager-gap" aria-hidden="true">…</span>
          : (
            <button key={item} type="button" className="vr-pager-num" aria-label={`Page ${item}`} aria-current={item === page ? 'page' : undefined}
              onClick={() => { if (item !== page) onPage(item); }}>{item}</button>
          )))}
      </div>
      <button type="button" className="vr-pager-step" disabled={page >= pages} aria-label="Next page" onClick={() => onPage(page + 1)}>
        <span className="vr-pager-word">Next</span><span aria-hidden="true">→</span>
      </button>
    </nav>
  );
}

export const pagerStyles = (scope: string): string => `
  ${scope} .vr-pager{
    display:flex; align-items:center; justify-content:space-between; gap:12px; width:100%;
    padding:10px 14px; border-radius:12px; border:1px solid var(--line); background:var(--card);
  }
  ${scope} .vr-pager-nums{ display:flex; flex-wrap:wrap; align-items:center; justify-content:center; gap:4px; min-width:0; }
  ${scope} .vr-pager button{
    display:inline-flex; align-items:center; justify-content:center; gap:7px; min-height:36px; border-radius:8px;
    border:1px solid transparent; background:transparent; color:var(--ink); font:inherit; font-size:.86rem; font-weight:600; cursor:pointer;
    transition:background var(--motion-micro,150ms) var(--ease-out,ease), transform var(--motion-press,120ms) var(--ease-out,ease);
  }
  ${scope} .vr-pager-step{ flex:none; padding:0 14px; border-color:var(--line-strong); background:var(--card); }
  ${scope} .vr-pager-num{ min-width:36px; padding:0 8px; font-variant-numeric:tabular-nums; }
  ${scope} .vr-pager-num[aria-current="page"]{ background:var(--soft); color:var(--ink); cursor:default; }
  ${scope} .vr-pager button:disabled{ opacity:.4; cursor:default; }
  ${scope} .vr-pager button:not(:disabled):not([aria-current="page"]):active{ transform:scale(var(--press-scale,.97)); }
  @media (hover:hover){ ${scope} .vr-pager button:not(:disabled):not([aria-current="page"]):hover{ background:var(--soft); } }
  ${scope} .vr-pager-gap{ min-width:20px; text-align:center; color:var(--muted); }
  ${scope} .vr-pager :focus-visible{ outline:2px solid var(--ink); outline-offset:2px; }
  @media (max-width:860px){
    ${scope} .vr-pager{ gap:6px; padding:8px 10px; }
    ${scope} .vr-pager button{ min-height:34px; font-size:.82rem; }
    ${scope} .vr-pager-step{ padding:0 10px; }
    ${scope} .vr-pager-num{ min-width:32px; padding:0 4px; }
    ${scope} .vr-pager-word{ display:none; }
  }
  @media (prefers-reduced-motion:reduce){ ${scope} .vr-pager button{ transition:none; } ${scope} .vr-pager button:active{ transform:none; } }
`;
