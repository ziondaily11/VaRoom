// Styles for /marketplace, scoped under .marketplace-page: nothing here sets
// :root, html or body for the rest of the app (the few rules that reach the
// shell name the page with :has(), so they apply only while it is open). The
// look follows Settings and Bookings: soft paper, a title, one rounded search
// box, the rectangular category tiles (CategoryStrip), and the listing cards
// (listingCardStyles, shared with the profile pages, unchanged).
//
// Laptops (from 861 px): the list scrolls as one, header and all, under the
// shell's top bar (or the visitors' bar); the map and the custom filter keep
// their header and scroll their own columns. Phones: the page scrolls, and
// the header (search and categories) sticks to the top.
//
// Motion (animation.md): the category tiles press to .97 and lighten on hover;
// cards rise in once, 30 ms apart, on a first load from the network (a list
// shown from memory appears at once); the clear button fades in; buttons
// press to .97. Reduced motion turns it off.

import { listingCardStyles } from '../listings/listingCardStyles';
import { pagerStyles } from '../ui/Pager';
import { MAP_CARD_TARGET } from './useCardGrid';
import { buildStateStyles } from '../BuildState';

export const MARKETPLACE_STYLES = `
  .marketplace-page{
    --red:#C41E3A; --red-deep:#8F1229; --paper:var(--va-light); --white:var(--va-light); --card:var(--va-light); --ink:#24211E; --muted:#6B665E;
    --line:rgba(26,18,16,.1); --line-strong:rgba(26,18,16,.18); --soft:#EFEDE8; --nav-active-bg:#E9E7E2;
    --mkt-header-h:0px;
  }
  html[data-theme="dark"] .marketplace-page{
    --paper:#000000; --white:#000000; --card:#141414; --ink:#F2F2F2; --muted:#9A9AA0;
    --line:rgba(255,255,255,.09); --line-strong:rgba(255,255,255,.18); --soft:#1D1D1F; --nav-active-bg:rgba(255,255,255,.14);
  }

  .marketplace-page, .marketplace-page *, .marketplace-page *::before, .marketplace-page *::after{ box-sizing:border-box; }
  .marketplace-page :where(h1, h2, p){ margin:0; }
  /* The cards' sizes assume no default margins or padding (the page reset they were built with). */
  .marketplace-page :where(.grid, .grid *){ margin:0; padding:0; }
  .marketplace-page{ min-height:calc(100vh - var(--shell-top, 0px)); min-height:calc(100dvh - var(--shell-top, 0px)); background:var(--paper); color:var(--ink); font-family:var(--font-body); -webkit-font-smoothing:antialiased; }
  .marketplace-page a{ color:inherit; text-decoration:none; }
  .marketplace-page button, .marketplace-page input{ font:inherit; color:inherit; }
  .marketplace-page button{ cursor:pointer; }
  .marketplace-page :focus-visible{ outline:2px solid var(--ink); outline-offset:2px; }

  /* ---------- Visitors: logo, Log in, Sign up ---------- */
  .marketplace-page .mkt-visitor{ display:flex; align-items:center; justify-content:space-between; gap:12px; padding:14px clamp(16px, 2.5vw, 32px); border-bottom:1px solid var(--line); background:var(--paper); }
  .marketplace-page .logo{ font-family:var(--font-brand); font-weight:900; font-size:1.35rem; display:flex; align-items:baseline; }
  .marketplace-page .logo .va{ color:var(--red); }
  .marketplace-page .mkt-visitor-actions{ display:flex; gap:8px; }

  /* ---------- Header: title, search, categories ---------- */
  /* Above the listings, so the search's list lies over the cards. */
  .marketplace-page .mkt-header{ position:relative; z-index:5; padding:20px clamp(16px, 2.5vw, 32px) 12px; background:var(--paper); }
  .marketplace-page .mkt-title-row{ display:flex; align-items:center; justify-content:space-between; gap:16px; margin-bottom:14px; }
  .marketplace-page .mkt-title-row h1{ font-size:1.75rem; font-weight:700; letter-spacing:-.02em; }
  .marketplace-page .mkt-heading{ display:flex; align-items:center; gap:10px; min-width:0; }
  /* The other side: in the visitors' bar, and beside the title on phones (laptops have the sidebar). */
  .marketplace-page .mkt-side-switch{ gap:6px; white-space:nowrap; }
  .marketplace-page .mkt-heading .mkt-side-switch{ display:none; margin-left:auto; }
  .marketplace-page .mkt-search{ position:relative; flex:0 1 420px; min-width:0; margin:0; }
  .marketplace-page .mkt-search > svg{ position:absolute; left:14px; top:50%; transform:translateY(-50%); color:var(--muted); pointer-events:none; }
  .marketplace-page .mkt-search input{
    width:100%; height:42px; padding:0 72px 0 40px; border-radius:12px; border:1px solid var(--line-strong);
    background:var(--card); color:var(--ink); font-size:.92rem; outline:none; -webkit-appearance:none; appearance:none;
    transition:border-color var(--motion-micro,150ms) var(--ease-out,ease), box-shadow var(--motion-micro,150ms) var(--ease-out,ease);
  }
  .marketplace-page .mkt-search input::-webkit-search-cancel-button{ display:none; }
  .marketplace-page .mkt-search input::placeholder{ color:var(--muted); }
  .marketplace-page .mkt-search input:focus{ border-color:var(--ink); box-shadow:0 0 0 3px color-mix(in srgb, var(--ink) 10%, transparent); }
  /* The box's right end: the shortcut while it is empty, the clear button once it has words. */
  .marketplace-page .mkt-search-end{ position:absolute; right:8px; top:50%; transform:translateY(-50%); display:flex; align-items:center; }
  .marketplace-page .mkt-search-key{ padding:3px 7px; border-radius:6px; border:1px solid var(--line-strong); color:var(--muted); font:inherit; font-size:.72rem; font-weight:600; white-space:nowrap; }
  .marketplace-page .mkt-search-clear{
    width:28px; height:28px; border:0; border-radius:50%;
    display:flex; align-items:center; justify-content:center; background:var(--soft); color:var(--muted);
    animation:mkt-fade var(--motion-micro,150ms) var(--ease-out,ease) both;
  }
  /* No shortcut on touch screens and narrow laptops, so the words get its room. */
  @media (hover:none), (max-width:1040px){ .marketplace-page .mkt-search-key{ display:none; } .marketplace-page .mkt-search input{ padding-right:40px; } }

  /* The list under the box: the search itself, places, hosts, areas, recent searches. */
  .marketplace-page .mkt-suggest{
    position:absolute; top:calc(100% + 8px); right:0; z-index:40; width:max(100%, min(400px, calc(100vw - 32px)));
    max-height:min(70vh, 540px); overflow-y:auto; overscroll-behavior:contain; padding:6px; border-radius:14px;
    border:1px solid var(--line-strong); background:var(--card); color:var(--ink); box-shadow:0 18px 48px -12px rgba(26,18,16,.3);
    animation:mkt-fade var(--motion-micro,150ms) var(--ease-out,ease) both;
  }
  .marketplace-page .mkt-suggest-row{ display:flex; align-items:center; gap:10px; min-height:44px; padding:6px 10px; border-radius:10px; cursor:pointer; font-size:.9rem; }
  .marketplace-page .mkt-suggest-row.is-active{ background:var(--soft); }
  .marketplace-page .mkt-suggest-main{ flex:0 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-weight:600; }
  .marketplace-page .mkt-suggest-main.is-plain{ font-weight:500; }
  .marketplace-page .mkt-suggest-muted{ color:var(--muted); font-weight:400; }
  .marketplace-page .mkt-suggest mark{ background:var(--line-strong); color:inherit; border-radius:3px; }
  .marketplace-page .mkt-suggest-icon{ flex:none; width:32px; height:32px; display:grid; place-items:center; border-radius:8px; background:var(--soft); color:var(--muted); }
  .marketplace-page .mkt-suggest-icon.is-plain{ background:none; }
  .marketplace-page .mkt-suggest-avatar{ flex:none; width:36px; height:36px; display:grid; place-items:center; overflow:hidden; border-radius:50%; background:var(--soft); font-weight:700; }
  .marketplace-page .mkt-suggest-avatar img{ width:100%; height:100%; object-fit:cover; display:block; }
  .marketplace-page .mkt-suggest-stack{ flex:0 1 auto; min-width:0; display:flex; flex-direction:column; }
  .marketplace-page .mkt-suggest-sub{ color:var(--muted); font-size:.78rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .marketplace-page .mkt-suggest-tag{ flex:none; padding:2px 9px; border-radius:999px; border:1px solid var(--line-strong); color:var(--muted); font-size:.74rem; font-weight:600; }
  .marketplace-page .mkt-suggest-where{ flex:0 1 auto; min-width:0; max-width:45%; margin-left:auto; display:inline-flex; align-items:center; gap:4px; color:var(--muted); font-size:.78rem; }
  .marketplace-page .mkt-suggest-where svg{ flex:none; }
  .marketplace-page .mkt-suggest-where > span{ min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .marketplace-page .mkt-suggest-enter{ flex:none; margin-left:auto; display:grid; place-items:center; width:26px; height:22px; border-radius:6px; border:1px solid var(--line-strong); color:var(--muted); }
  .marketplace-page .mkt-suggest-rule{ display:flex; align-items:center; gap:10px; margin:8px 10px 2px; color:var(--muted); font-size:.74rem; font-weight:600; }
  .marketplace-page .mkt-suggest-rule::before, .marketplace-page .mkt-suggest-rule::after{ content:''; flex:1; height:1px; background:var(--line); }
  .marketplace-page .mkt-suggest-label{ margin:10px 10px 2px; color:var(--muted); font-size:.74rem; font-weight:600; }
  .marketplace-page .mkt-suggest-note{ padding:2px 12px 8px 52px; color:var(--muted); font-size:.8rem; }
  /* On the map the box is at the row's left, so its list opens rightwards, and shorter. */
  .marketplace-page .mkt-search.is-on-map .mkt-suggest{ left:0; right:auto; max-height:min(50vh, 420px); }
  .marketplace-page .category-strip{ display:flex; min-width:0; gap:8px; }
  /* The last tile of the row, and the way into the map. It stays put while the
     categories beside it scroll, so it is always within reach. */
  .marketplace-page .mkt-cat-map{ flex:0 0 auto; align-self:stretch; }

  /* ---------- Summary line ---------- */
  .marketplace-page .mkt-near{ display:flex; flex-wrap:wrap; align-items:center; gap:.5rem .75rem; margin:0 0 .9rem; }
  .marketplace-page .mkt-near-btn{ display:inline-flex; align-items:center; gap:6px; padding:.4rem .9rem; border:1px solid var(--mkt-line, rgba(36,33,30,.14));
    border-radius:999px; background:transparent; color:inherit; font:inherit; font-size:.8rem; font-weight:600; cursor:pointer; }
  .marketplace-page .mkt-near-btn:hover:not(:disabled){ border-color:currentColor; }
  .marketplace-page .mkt-near-btn.is-on{ background:var(--mkt-accent, #C41E3A); border-color:transparent; color:#fff; }
  .marketplace-page .mkt-near-btn:disabled{ opacity:.6; cursor:progress; }
  .marketplace-page .mkt-near-note{ flex:1; min-width:0; font-size:.76rem; opacity:.7; }
  .marketplace-page .mkt-summary{ display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin-bottom:14px; }
  .marketplace-page .mkt-summary-label{ font-size:.85rem; color:var(--muted); }
  .marketplace-page .mkt-summary-chip{
    display:inline-flex; align-items:center; gap:6px; height:30px; padding:0 10px 0 12px; border-radius:999px;
    border:1px solid var(--line-strong); background:var(--card); font-size:.82rem; font-weight:600;
    transition:background var(--motion-micro,150ms) var(--ease-out,ease), transform var(--motion-press,120ms) var(--ease-out,ease);
  }
  .marketplace-page .mkt-summary-chip svg{ color:var(--muted); }
  .marketplace-page .mkt-summary-chip:active{ transform:scale(var(--press-scale,.97)); }
  @media (hover:hover){ .marketplace-page .mkt-summary-chip:hover{ background:var(--soft); } }
  .marketplace-page .mkt-summary-clear{ border:0; background:none; padding:0 4px; font-size:.82rem; font-weight:600; color:var(--red); }

  /* ---------- Listings ---------- */
  .marketplace-page .mkt-body{ min-width:0; }
  .marketplace-page .results-col{ padding:8px clamp(16px, 2.5vw, 32px) 40px; min-width:0; }
  .marketplace-page .grid > .empty-state{ grid-column:1 / -1; }
  .marketplace-page .empty-state{
    display:flex; flex-direction:column; align-items:center; gap:6px; padding:48px 20px; text-align:center;
    border-radius:20px; background:var(--card); border:1px solid var(--line);
  }
  .marketplace-page .empty-state h2{ font-size:1.1rem; font-weight:700; }
  .marketplace-page .empty-state p{ max-width:360px; color:var(--muted); font-size:.9rem; line-height:1.45; }
  .marketplace-page .empty-state .pill-btn{ margin-top:12px; }
  .marketplace-page .pill-btn{
    display:inline-flex; align-items:center; justify-content:center; min-height:38px; padding:0 18px; border-radius:999px;
    border:1px solid var(--line-strong); background:var(--card); color:var(--ink); font-size:.86rem; font-weight:600;
    transition:background var(--motion-micro,150ms) var(--ease-out,ease), transform var(--motion-press,120ms) var(--ease-out,ease), opacity var(--motion-micro,150ms) var(--ease-out,ease);
  }
  .marketplace-page .pill-btn.primary{ background:var(--ink); border-color:var(--ink); color:var(--paper); }
  .marketplace-page .pill-btn:disabled{ opacity:.6; cursor:default; }
  .marketplace-page .pill-btn:not(:disabled):active{ transform:scale(var(--press-scale,.97)); }
  @media (hover:hover){ .marketplace-page .pill-btn:not(.primary):not(:disabled):hover{ background:var(--soft); } }
  .marketplace-page .pagination{ display:flex; justify-content:center; margin-top:20px; min-height:38px; }

  /* Skeleton cards */
  .marketplace-page .skeleton{ background:linear-gradient(90deg, var(--soft) 25%, var(--line) 50%, var(--soft) 75%); background-size:200% 100%; animation:mkt-shimmer 1.4s infinite; }
  .marketplace-page .skeleton-card{ pointer-events:none; }
  .marketplace-page .skeleton-line{ height:.75rem; border-radius:5px; }
  .marketplace-page .skeleton-line.title{ width:72%; height:1rem; }
  .marketplace-page .skeleton-line.host{ width:55%; }
  .marketplace-page .skeleton-line.price{ width:38%; }
  @keyframes mkt-shimmer{ to{ background-position:-200% 0; } }
  @keyframes mkt-fade{ from{ opacity:0; } to{ opacity:1; } }

  /* Cards rise in once, 30 ms apart (the first twelve), on a first load from the network. */
  .marketplace-page .grid.is-revealing > .card{ animation:mkt-rise var(--motion-standard,250ms) var(--ease-out,ease) both; }
  ${Array.from({ length: 12 }, (_, index) => `.marketplace-page .grid.is-revealing > .card:nth-child(${index + 1}){ animation-delay:${index * 30}ms; }`).join('\n  ')}
  @keyframes mkt-rise{ from{ opacity:0; transform:translateY(8px); } to{ opacity:1; transform:none; } }

  /* ---------- The map ---------- */
  /* Two layouts, one map. From 1100px it takes the room beside a rail of cards,
     where a map and two columns of the ordinary card both fit beside the
     shell's rail. Under that there is no such room, so the map takes the body
     and the cards ride on it as a strip (the block at the end of this file).
     The list itself is unchanged in both: it is what the breadcrumb goes back to. */
  .marketplace-page .mkt-spot{ display:flex; align-items:center; gap:10px; margin:0 0 .8rem; font-size:.85rem; font-weight:600; }
  .marketplace-page .mkt-map-col{ display:none; }
  /* The way out of the map, in place of the title. */
  .marketplace-page .mkt-mapcrumb{ display:flex; align-items:center; gap:8px; font-size:1.75rem; font-weight:700; letter-spacing:-.02em; }
  .marketplace-page .mkt-mapcrumb button{ border:0; background:none; padding:0; font:inherit; color:var(--muted); }
  .marketplace-page .mkt-mapcrumb span[aria-hidden]{ color:var(--muted); font-weight:400; }
  @media (hover:hover){ .marketplace-page .mkt-mapcrumb button:hover{ color:var(--ink); } }
  .marketplace-page .mkt-mapcrumb button:focus-visible{ outline:2px solid var(--red); outline-offset:3px; border-radius:4px; }
  /* A chosen marker's place, picked out among the cards. An outline, because
     the global dark theme overrides a card's border and shadow with !important. */
  .marketplace-page .card.is-chosen{ outline:2px solid var(--red); outline-offset:2px; }

  /* ---------- Laptops from 1100px: the map beside the results ---------- */
  @media (min-width:1100px){
    /* Near me is the map's own control at these widths, so its row goes. */
    .marketplace-page.can-map .mkt-near{ display:none; }

    /* The split. The map runs to the edges — it is the page here, not a panel
       laid on one — and only the cards beside it keep their own scroll. */
    .marketplace-page.map-open .mkt-body{ display:flex; gap:0; padding:0; overflow:hidden; }
    .marketplace-page.map-open .mkt-map-col{
      display:block; position:relative; flex:1 1 auto; min-width:0; background:var(--soft);
      /* It still runs to the edges; the corners are only taken off it. */
      border-radius:10px; overflow:hidden;
    }
    .marketplace-page.map-open .results-col{
      flex:0 0 clamp(420px, 34vw, 560px); padding:14px clamp(12px, 1.4vw, 20px) 28px;
      overflow-y:auto; overflow-x:hidden; overscroll-behavior:contain; border-left:1px solid var(--line);
    }
    /* The same card, narrower, so the rail holds two of them. */
    .marketplace-page.map-open .grid{ --mkt-card-target:${MAP_CARD_TARGET}px; }
  }

  /* The map and its furniture. The element Google is given is always a leaf;
     everything here is a sibling of it. */
  .marketplace-page .mkt-map{ position:absolute; inset:0; }
  .marketplace-page .mkt-map-live{ position:absolute; inset:0; opacity:0; transition:opacity var(--motion-standard,250ms) var(--ease-out,ease); }
  .marketplace-page .mkt-map-live.is-live{ opacity:1; }
  /* The tiles sit straight on the map: they carry their own photo and scrim,
     so a panel behind them would only take light off the map. */
  .marketplace-page .mkt-map-cats{ position:absolute; left:14px; right:14px; top:14px; z-index:2; display:flex; align-items:center; gap:8px; min-width:0; }
  .marketplace-page .mkt-map-cats .mkt-cats{ padding:0; }
  .marketplace-page .mkt-map-cats .mkt-cat{ box-shadow:0 2px 8px rgba(26,18,16,.28); }
  /* The page's search, kept as an icon until it is asked for. */
  .marketplace-page .mkt-map-find{
    flex:none; width:40px; height:40px; display:grid; place-items:center; border:0; border-radius:50%;
    background:var(--card); color:var(--ink); box-shadow:0 2px 8px rgba(26,18,16,.24);
    transition:transform var(--motion-press,120ms) var(--ease-out,ease);
  }
  .marketplace-page .mkt-map-find:active{ transform:scale(var(--press-scale,.97)); }
  .marketplace-page .mkt-search.is-on-map{ flex:0 1 320px; min-width:0; height:40px; box-shadow:0 2px 8px rgba(26,18,16,.24); }
  .marketplace-page .mkt-map-near{ position:absolute; right:12px; bottom:12px; z-index:2; display:flex; align-items:center; gap:8px; }
  .marketplace-page .mkt-map-note{
    max-width:250px; padding:7px 12px; border-radius:999px; font-size:.72rem; font-weight:600; color:var(--ink);
    background:color-mix(in srgb, var(--paper) 90%, transparent); box-shadow:0 1px 6px rgba(26,18,16,.14);
  }
  .marketplace-page .mkt-map-note:empty{ display:none; }
  .marketplace-page .mkt-locate{
    width:46px; height:46px; display:grid; place-items:center; border:0; border-radius:50%;
    background:var(--card); color:var(--ink); box-shadow:0 2px 10px rgba(26,18,16,.22);
    transition:transform var(--motion-press,120ms) var(--ease-out,ease);
  }
  /* The drawing under the map keeps its zoom stack for the listing map, where
     it stands for one place and can be looked around. Here it carries no
     marker and no pins — the markers belong to the live map — so there is
     nothing to zoom to, and the stack would only stand on Near me's corner. */
  .marketplace-page .vr-loc-zoom{ display:none; }
  .marketplace-page .mkt-locate.is-on{ color:var(--red); }
  .marketplace-page .mkt-locate:disabled{ opacity:.6; cursor:progress; }
  .marketplace-page .mkt-locate:not(:disabled):active{ transform:scale(var(--press-scale,.97)); }

  /* The markers. Google moves the pane they sit in; each one's place inside it
     is written straight onto the node, so panning costs no React render. */
  .marketplace-page .mkt-pin{
    position:absolute; top:0; left:0; height:30px; padding:0 12px; border-radius:999px; white-space:nowrap;
    border:1.5px solid var(--line-strong); background:var(--card); color:var(--ink); font-size:.78rem; font-weight:700;
    box-shadow:0 2px 8px rgba(26,18,16,.22);
  }
  .marketplace-page .mkt-pin.is-many{ background:var(--ink); border-color:var(--ink); color:var(--paper); }
  .marketplace-page .mkt-pin.is-on{ background:var(--red); border-color:var(--red); color:#FFFFFF; }
  .marketplace-page .mkt-pin:focus-visible{ outline:2px solid var(--red); outline-offset:2px; }
  /* The viewer's own position: a dot, never a marker. */
  .marketplace-page .mkt-map-you{ position:absolute; top:0; left:0; width:54px; height:54px; border-radius:50%; background:rgba(42,112,196,.16); display:grid; place-items:center; pointer-events:none; }
  .marketplace-page .mkt-map-you span{ width:16px; height:16px; border-radius:50%; background:#2A70C4; border:2.5px solid #FFFFFF; box-shadow:0 1px 4px rgba(0,0,0,.3); }

  /* ---------- The custom filter (?filters=1) ---------- */
  /* The Filters button sits with the search, at the right of the title row. */
  .marketplace-page .mkt-title-row .mkt-search{ margin-left:auto; }
  .marketplace-page .mkt-filters-btn{
    flex:none; display:inline-flex; align-items:center; gap:7px; height:42px; padding:0 16px; border-radius:999px;
    border:1px solid var(--line-strong); background:var(--card); color:var(--ink); font-size:.88rem; font-weight:600;
    transition:background var(--motion-micro,150ms) var(--ease-out,ease), transform var(--motion-press,120ms) var(--ease-out,ease);
  }
  .marketplace-page .mkt-filters-btn.is-on{ background:var(--ink); border-color:var(--ink); color:var(--paper); }
  .marketplace-page .mkt-filters-btn:active{ transform:scale(var(--press-scale,.97)); }
  @media (hover:hover){ .marketplace-page .mkt-filters-btn:not(.is-on):hover{ background:var(--soft); } }
  .marketplace-page .mkt-filters-count{ display:inline-grid; place-items:center; min-width:20px; height:20px; padding:0 6px; border-radius:999px; background:var(--red); color:#fff; font-size:.72rem; font-weight:700; }

  @media (min-width:861px){
    /* The panel takes the icon rail's place. The shell's sidebar stays mounted
       (nothing reloads); it is only hidden while the panel is open. */
    .shell-rail-layout:has(.marketplace-page.filters-open){ grid-template-columns:minmax(0, 1fr); }
    .shell-rail-layout:has(.marketplace-page.filters-open) > .sidebar{ display:none; }

    .marketplace-page.filters-open{
      display:grid; grid-template-columns:clamp(250px, 19vw, 290px) minmax(0, 1fr); grid-template-rows:auto auto minmax(0, 1fr);
    }
    .marketplace-page.filters-open > .mkt-visitor{ grid-row:1; grid-column:1 / -1; }
    .marketplace-page.filters-open > .mkt-filter-col{ grid-row:2 / 4; grid-column:1; min-height:0; overflow:hidden; border-right:1px solid var(--line); }
    .marketplace-page.filters-open > .mkt-header{ grid-row:2; grid-column:2; }
    .marketplace-page.filters-open > .mkt-body{ grid-row:3; grid-column:2; display:flex; padding:0; overflow:hidden; }
    /* Near me is in the panel's Location. */
    .marketplace-page.filters-open .mkt-near{ display:none; }
    .marketplace-page.filters-open .results-col{ flex:1 1 auto; min-width:0; padding-top:16px; overflow-y:auto; overflow-x:hidden; overscroll-behavior:contain; }
    .marketplace-page.filters-open .mkt-featured-col{
      flex:0 0 clamp(340px, 27vw, 420px); min-height:0; overflow-y:auto; overscroll-behavior:contain;
      padding:16px clamp(12px, 1.4vw, 20px) 28px; border-left:1px solid var(--line); background:var(--paper);
    }
    /* 4px scrollbars, shown while the pointer is over the column. */
    .marketplace-page.filters-open :is(.mkt-filter-scroll, .results-col, .mkt-featured-col){ scrollbar-width:auto; scrollbar-color:auto; }
    .marketplace-page.filters-open :is(.mkt-filter-scroll, .results-col, .mkt-featured-col)::-webkit-scrollbar{ width:4px; }
    .marketplace-page.filters-open :is(.mkt-filter-scroll, .results-col, .mkt-featured-col)::-webkit-scrollbar-track{ background:transparent; }
    .marketplace-page.filters-open :is(.mkt-filter-scroll, .results-col, .mkt-featured-col)::-webkit-scrollbar-thumb{ border-radius:4px; background:transparent; }
    .marketplace-page.filters-open :is(.mkt-filter-scroll, .results-col, .mkt-featured-col):hover::-webkit-scrollbar-thumb{ background:var(--line-strong); }
    @supports not selector(::-webkit-scrollbar){
      .marketplace-page.filters-open :is(.mkt-filter-scroll, .results-col, .mkt-featured-col){ scrollbar-width:thin; scrollbar-color:transparent transparent; }
      .marketplace-page.filters-open :is(.mkt-filter-scroll, .results-col, .mkt-featured-col):hover{ scrollbar-color:var(--line-strong) transparent; }
    }
  }
  /* Three columns: the listings' scrollbar sits close to the cards, and the place beside it. */
  @media (min-width:1280px){
    .marketplace-page.filters-open .results-col{ padding-right:6px; }
    .marketplace-page.filters-open .mkt-featured-col{ padding-left:6px; }
  }
  /* Too narrow for a third column: the featured place slides over the page when a card is picked. */
  @media (min-width:861px) and (max-width:1279px){
    .marketplace-page.filters-open .mkt-featured-col{
      position:fixed; top:0; right:0; bottom:0; z-index:160; width:min(400px, 92vw); padding-top:22px; border-left:0;
      box-shadow:-12px 0 40px rgba(26,18,16,.18); transform:translateX(105%); visibility:hidden;
      transition:transform var(--motion-standard,250ms) var(--ease-out,ease), visibility 0s linear var(--motion-standard,250ms);
    }
    .marketplace-page.filters-open .mkt-featured-col.is-open{ transform:none; visibility:visible; transition:transform var(--motion-standard,250ms) var(--ease-out,ease); }
    .marketplace-page .mkt-featured-backdrop{ position:fixed; inset:0; z-index:150; border:0; padding:0; background:rgba(26,18,16,.28); cursor:default; }
  }
  @media (max-width:860px){
    /* Phones: a full-screen sheet over the list; its own button goes back to the places. */
    .marketplace-page .mkt-filter-col{ position:fixed; inset:0; z-index:250; background:var(--card); }
    html:has(.marketplace-page.filters-open), body:has(.marketplace-page.filters-open){ overflow:hidden; }
  }

  /* ---------- Laptops: the map and the custom filter keep their header; the list scrolls as one ---------- */
  @media (min-width:861px){
    .marketplace-page{ display:flex; flex-direction:column; height:calc(100vh - var(--shell-top, 0px)); overflow:hidden; }
    .marketplace-page .mkt-header{ flex:0 0 auto; border-bottom:1px solid var(--line); }
    .marketplace-page .mkt-body{ flex:1 1 auto; min-height:0; overflow-y:auto; overflow-x:hidden; overscroll-behavior:contain; padding-top:16px; }
    /* The list: the page is the one scroll, so the title, search and tiles go
       up with the cards and only the top bar (or the visitors' bar) stays. */
    .marketplace-page:not(.map-open):not(.filters-open){ overflow-y:auto; overflow-x:hidden; overscroll-behavior:contain; }
    .marketplace-page:not(.map-open):not(.filters-open) .mkt-body{ flex:none; overflow:visible; }
    .marketplace-page:not(.map-open):not(.filters-open) > .mkt-visitor{ position:sticky; top:0; z-index:30; flex:none; }
  }

  /* ---------- Phones: the page scrolls; search and categories stick to the top ---------- */
  @media (max-width:860px){
    /* The box spans the row from the left, so its list opens rightwards. */
    .marketplace-page .mkt-suggest{ left:0; right:auto; }
    .marketplace-page .mkt-header{
      position:sticky; top:0; z-index:20; padding:14px 16px 10px;
      background:color-mix(in srgb, var(--paper) 86%, transparent); -webkit-backdrop-filter:blur(16px); backdrop-filter:blur(16px);
      border-bottom:1px solid var(--line);
    }
    /* The title on its own line; the search and the Filters button share the next. */
    .marketplace-page .mkt-title-row{ display:grid; grid-template-columns:minmax(0, 1fr) auto; align-items:center; gap:10px; margin-bottom:10px; }
    .marketplace-page .mkt-heading{ grid-column:1 / -1; }
    .marketplace-page .mkt-heading .mkt-side-switch{ display:inline-flex; min-height:34px; padding:0 14px; }
    .marketplace-page .mkt-visitor .mkt-side-switch{ display:none; }
    .marketplace-page .mkt-title-row .mkt-search{ margin-left:0; }
    .marketplace-page .mkt-title-row h1{ font-size:1.4rem; }
    .marketplace-page .mkt-search{ flex:1 1 auto; }
    .marketplace-page .category-strip{ margin:0 -16px; }
    .marketplace-page .category-strip .mkt-cats{ padding:2px 16px; }
    .marketplace-page .results-col{ padding:14px 12px 24px; }
    /* A sticky header needs no clipping ancestor: the shell and page clip sideways without becoming scroll containers. */
    html:has(.marketplace-page), body:has(.marketplace-page), .host-app-layout:has(.marketplace-page), .client-app-layout:has(.marketplace-page){ overflow-x:clip; }
  }

  /* ---------- Phones and narrow laptops: the map IS the page ---------- */
  /* There is no room beside the map for a rail of cards under 1100px, so the
     map takes the whole body and the places ride on it: one strip of the same
     card, swiped sideways. The breadcrumb above is still the way back to the
     list, which is where the trail, the summary and the pager live. */
  @media (max-width:1099px){
    /* The width a card takes in the strip, and so how tall the strip is. */
    .marketplace-page.map-open{ --mkt-strip:clamp(190px, 62vw, 260px); display:flex; flex-direction:column; height:calc(100dvh - var(--shell-top, 0px)); overflow:hidden; }
    .marketplace-page.map-open .mkt-header{ flex:0 0 auto; position:static; }
    .marketplace-page.map-open .mkt-body{ position:relative; display:block; flex:1 1 auto; min-height:0; padding:0; overflow:hidden; }
    .marketplace-page.map-open .mkt-map-col{
      display:block; position:absolute; inset:0; background:var(--soft);
      border-radius:10px; overflow:hidden;
    }
    /* Near me is the map's own control here too, so its row goes. */
    .marketplace-page.map-open .mkt-near{ display:none; }
    /* What stands at the foot of the map clears the strip: the locate button,
       and the note saying the live map is still coming, which is the only
       explanation the viewer gets when it cannot load. A card here is about
       1.12 times as tall as it is wide: a 4:3 photo and its details. */
    .marketplace-page.map-open .mkt-map-near{ bottom:calc(var(--mkt-strip) * 1.12 + 22px); }
    .marketplace-page.map-open .vr-loc-notice{ bottom:calc(var(--mkt-strip) * 1.12 + 22px); }

    /* The places, over the map. Only the cards and the chosen marker's line
       come with them: the rest of the column belongs to the list. */
    .marketplace-page.map-open .results-col{
      position:absolute; left:0; right:0; bottom:0; z-index:3;
      padding:0 0 10px; background:none; border:0; overflow:visible;
    }
    .marketplace-page.map-open .results-col .mkt-crumbs,
    .marketplace-page.map-open .results-col .mkt-summary,
    .marketplace-page.map-open .results-col .pagination{ display:none; }
    .marketplace-page.map-open .mkt-spot{
      margin:0 12px 8px; width:fit-content; max-width:calc(100% - 24px); padding:6px 12px; border-radius:999px;
      font-size:.75rem; background:color-mix(in srgb, var(--paper) 92%, transparent); box-shadow:0 1px 6px rgba(26,18,16,.16);
    }
    .marketplace-page.map-open .grid{
      display:flex; gap:10px; padding:4px 12px; overflow-x:auto; overflow-y:hidden;
      scroll-snap-type:x mandatory; overscroll-behavior-x:contain; scrollbar-width:none; -webkit-overflow-scrolling:touch;
    }
    .marketplace-page.map-open .grid::-webkit-scrollbar{ display:none; }
    .marketplace-page.map-open .grid > .card{ flex:0 0 var(--mkt-strip); scroll-snap-align:center; }
    /* Nothing found, or nothing loaded: one panel the width of a card. */
    .marketplace-page.map-open .grid > .empty-state{ flex:0 0 calc(100% - 24px); padding:24px 20px; scroll-snap-align:center; }
  }

  ${pagerStyles('.marketplace-page')}
  ${buildStateStyles('.marketplace-page')}
  ${listingCardStyles('.marketplace-page')}

  @media (prefers-reduced-motion:reduce){
    .marketplace-page .grid.is-revealing > .card, .marketplace-page .mkt-search-clear, .marketplace-page .mkt-suggest, .marketplace-page .skeleton{ animation:none; }
    .marketplace-page .pill-btn, .marketplace-page .mkt-summary-chip, .marketplace-page .mkt-filters-btn, .marketplace-page.filters-open .mkt-featured-col{ transition:none; }
    .marketplace-page .pill-btn:active, .marketplace-page .mkt-summary-chip:active, .marketplace-page .mkt-filters-btn:active{ transform:none; }
  }
`;
