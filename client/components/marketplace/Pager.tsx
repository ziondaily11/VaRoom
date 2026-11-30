import React from 'react';
import { pageItems } from '../../lib/marketplace/marketplace';

// Marketplace's pages: Previous, the page numbers (the first, the last, and
// those around the current one, "…" between), Next. Phones show one page
// either side and arrows only; wider screens two and the words.

export default function Pager({ page, pages, phone, onPage }: { page: number; pages: number; phone: boolean; onPage: (page: number) => void }) {
  if (pages <= 1) return null;
  return (
    <nav className="mkt-pager" aria-label="Pages">
      <button type="button" className="mkt-pager-step" disabled={page <= 1} aria-label="Previous page" onClick={() => onPage(page - 1)}>
        <span aria-hidden="true">‹</span><span className="mkt-pager-word">Previous</span>
      </button>
      {pageItems(page, pages, phone ? 1 : 2).map((item, index) => (item === 'gap'
        ? <span key={`gap-${index}`} className="mkt-pager-gap" aria-hidden="true">…</span>
        : (
          <button key={item} type="button" className="mkt-pager-num" aria-label={`Page ${item}`} aria-current={item === page ? 'page' : undefined}
            onClick={() => { if (item !== page) onPage(item); }}>{item}</button>
        )))}
      <button type="button" className="mkt-pager-step" disabled={page >= pages} aria-label="Next page" onClick={() => onPage(page + 1)}>
        <span className="mkt-pager-word">Next</span><span aria-hidden="true">›</span>
      </button>
    </nav>
  );
}

export const PAGER_STYLES = `
  .marketplace-page .mkt-pager{ display:flex; flex-wrap:wrap; align-items:center; justify-content:center; gap:6px; }
  .marketplace-page .mkt-pager button{
    display:inline-flex; align-items:center; justify-content:center; gap:6px; min-width:38px; min-height:38px; padding:0 12px; border-radius:999px;
    border:1px solid var(--line-strong); background:var(--card); color:var(--ink); font:inherit; font-size:.86rem; font-weight:600; cursor:pointer;
    transition:background var(--motion-micro,150ms) var(--ease-out,ease), transform var(--motion-press,120ms) var(--ease-out,ease);
  }
  .marketplace-page .mkt-pager .mkt-pager-num{ padding:0 6px; }
  .marketplace-page .mkt-pager .mkt-pager-num[aria-current="page"]{ background:var(--ink); border-color:var(--ink); color:var(--paper); cursor:default; }
  .marketplace-page .mkt-pager button:disabled{ opacity:.45; cursor:default; }
  .marketplace-page .mkt-pager button:not(:disabled):not([aria-current="page"]):active{ transform:scale(var(--press-scale,.97)); }
  @media (hover:hover){ .marketplace-page .mkt-pager button:not(:disabled):not([aria-current="page"]):hover{ background:var(--soft); } }
  .marketplace-page .mkt-pager-gap{ min-width:20px; text-align:center; color:var(--muted); }
  .marketplace-page .mkt-pager :focus-visible{ outline:2px solid var(--ink); outline-offset:2px; }
  @media (max-width:860px){
    .marketplace-page .mkt-pager{ gap:4px; }
    .marketplace-page .mkt-pager button{ min-width:34px; min-height:34px; padding:0 4px; font-size:.82rem; }
    .marketplace-page .mkt-pager-word{ display:none; }
  }
  @media (prefers-reduced-motion:reduce){ .marketplace-page .mkt-pager button{ transition:none; } .marketplace-page .mkt-pager button:active{ transform:none; } }
`;
