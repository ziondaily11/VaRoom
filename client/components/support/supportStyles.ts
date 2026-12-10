// Styles for the Support page (Help & Guides and Talk to us), scoped under
// .support-page. Every colour is a variable: dark is the default (black), and
// html[data-theme="light"] swaps the set (the moon in the nav).
// Rendered only while the page is mounted.

export const SUPPORT_STYLES = `
  .support-page {
    --bg:#000; --text:#f0eee9; --strong:#fff; --text-2:#aab0b7; --text-3:#8a9098;
    --line:rgba(255,255,255,.12); --card:rgba(255,255,255,.03); --card-2:rgba(255,255,255,.05);
    --chip:rgba(255,255,255,.07); --hover:rgba(255,255,255,.08); --nav-bg:rgba(255,255,255,.06);
    --field:rgba(10,12,14,.9); --field-line:#2f353b; --pop:#0b0d0f; --pop-line:#2b3035; --scrim:rgba(4,6,8,.75);
    --inv:#f0eee9; --on-inv:#000; --link:#ff8fa3; --err:#f0c2c5; --ok:#8fc99f; --art:#fff;
    --hero:radial-gradient(55% 130% at 88% 45%, rgba(237,35,71,.24), transparent 70%), linear-gradient(135deg,#15181b,#0a0c0d);
    --red:#ed2347; --display:'Fraunces', Georgia, serif; --body:var(--font-body);
    --r:12px; --r-sm:8px;
  }
  html[data-theme="light"] .support-page {
    --bg:#fafafa; --text:#14171a; --strong:#000; --text-2:#4b535b; --text-3:#6b7280;
    --line:rgba(0,0,0,.12); --card:#fff; --card-2:#f2f3f5;
    --chip:rgba(0,0,0,.06); --hover:rgba(0,0,0,.06); --nav-bg:rgba(0,0,0,.05);
    --field:#fff; --field-line:#cfd4da; --pop:#fff; --pop-line:#d8dce1; --scrim:rgba(20,23,26,.45);
    --inv:#14171a; --on-inv:#fff; --link:#c81d3f; --err:#b4233f; --ok:#2f7d4a; --art:#ff9aab;
    --hero:radial-gradient(55% 130% at 88% 45%, rgba(237,35,71,.16), transparent 70%), linear-gradient(135deg,#fff,#f1f2f4);
  }
  .support-page, .support-page * { box-sizing:border-box; }
  .support-page { margin:0; color:var(--text); background:var(--bg); font-family:var(--body); }
  .support-page:before { content:"V"; position:fixed; z-index:-1; top:4rem; right:5%; color:rgba(237,35,71,.045); font:700 31rem/1 var(--display); pointer-events:none; }
  .support-page a { color:inherit; text-decoration:none; }
  .support-page button, .support-page input { font:inherit; }
  .support-page button { cursor:pointer; }
  .support-page :focus-visible { outline:2px solid var(--red); outline-offset:3px; }
  .support-page.page { max-width:1120px; margin:0 auto; padding:0 2rem 2.5rem; }
  .support-page .logo { font:700 1.55rem var(--display); letter-spacing:-.04em; }
  .support-page .logo .va { color:var(--red); }
  .support-page h1, .support-page h2, .support-page h3, .support-page p { margin:0; }
  .support-page .section-label { display:flex; align-items:center; gap:.55rem; color:var(--text-2); font-size:.62rem; letter-spacing:.24em; text-transform:uppercase; }
  .support-page .section-label:before { content:""; width:22px; height:1px; background:var(--red); }

  /* ---------- Top bar ---------- */
  .support-page .topbar { position:relative; display:grid; grid-template-columns:1fr auto 1fr; align-items:center; gap:1rem; min-height:76px; }
  .support-page .topbar-left { display:flex; align-items:center; gap:.75rem; }
  .support-page .topbar-right { justify-self:end; display:flex; align-items:center; gap:.6rem; }
  .support-page .va-menu-btn { background:var(--chip); color:var(--text); }
  .support-page .pill-nav { display:flex; gap:.2rem; padding:.3rem; border:1px solid var(--line); border-radius:999px; background:var(--nav-bg); }
  .support-page .pill-nav a, .support-page .pill-nav button { padding:.5rem 1.05rem; border:0; border-radius:999px; color:var(--text-2); background:transparent; font-size:.8rem; white-space:nowrap;
    transition:color var(--motion-micro,150ms) var(--ease-out,ease), background-color var(--motion-micro,150ms) var(--ease-out,ease), transform var(--motion-press,120ms) var(--ease-out,ease); }
  @media (hover:hover){ .support-page .pill-nav a:hover, .support-page .pill-nav button:hover { color:var(--strong); } }
  .support-page .pill-nav a:active, .support-page .pill-nav button:active { transform:scale(var(--press-scale,.97)); }
  .support-page .mode-toggle { display:grid; place-items:center; width:38px; height:38px; padding:0; border:1px solid var(--line); border-radius:50%; color:var(--text); background:var(--nav-bg);
    transition:background-color var(--motion-micro,150ms) var(--ease-out,ease), transform var(--motion-press,120ms) var(--ease-out,ease); }
  .support-page .mode-toggle svg { width:17px; height:17px; }
  .support-page .mode-toggle[aria-pressed="true"] svg { fill:currentColor; }
  @media (hover:hover){ .support-page .mode-toggle:hover { background:var(--hover); } }
  .support-page .mode-toggle:active { transform:scale(var(--press-scale,.97)); }
  .support-page .nav-login { padding:.55rem 1.15rem; border-radius:999px; color:var(--on-inv); background:var(--inv); font-size:.8rem; font-weight:600; }

  /* ---------- Hero ---------- */
  .support-page .hero-card { position:relative; overflow:hidden; display:flex; align-items:center; min-height:340px; margin-top:.4rem; padding:3.5rem 3.5rem; border:1px solid var(--line); border-radius:var(--r); background:var(--hero); }
  .support-page .hero-text { position:relative; z-index:1; max-width:560px; }
  .support-page h1 { font:600 clamp(2.5rem,5.2vw,3.9rem)/1.06 var(--display); letter-spacing:-.045em; }
  .support-page .hero-copy { margin-top:.9rem; color:var(--text-2); font-size:1rem; line-height:1.65; }
  .support-page .hero-art { position:absolute; right:6%; top:50%; width:290px; transform:translateY(-50%); pointer-events:none; }
  .support-page .search { display:flex; align-items:center; gap:.75rem; max-width:500px; margin-top:1.8rem; padding:.35rem .4rem .35rem 1rem; border:1px solid var(--field-line); border-radius:999px; background:var(--field); }
  .support-page .search svg { flex:none; color:var(--text-2); }
  .support-page .search input { min-width:0; flex:1; border:0; outline:0; color:var(--text); background:transparent; box-shadow:none; -webkit-appearance:none; appearance:none; font-size:.82rem; }
  .support-page .search input::placeholder { color:var(--text-3); }
  .support-page .search button { display:grid; place-items:center; width:31px; height:31px; border:0; border-radius:50%; color:var(--text); background:var(--chip); }
  .support-page .search button:hover { color:#fff; background:var(--red); }
  .support-page .search-results { max-width:500px; margin-top:.6rem; padding:.5rem; border:1px solid var(--pop-line); border-radius:var(--r); background:var(--pop); animation:sp-fade-up var(--motion-quick,200ms) var(--ease-out,ease) both; }
  .support-page .search-count { padding:.35rem .6rem .45rem; color:var(--text-3); font-size:.7rem; }
  .support-page .search-results ul { margin:0; padding:0; list-style:none; }
  .support-page .search-results li button { display:flex; align-items:baseline; justify-content:space-between; gap:1rem; width:100%; padding:.7rem; border:0; border-radius:var(--r-sm); color:var(--text); background:transparent; text-align:left;
    transition:background-color var(--motion-micro,150ms) var(--ease-out,ease); }
  @media (hover:hover){ .support-page .search-results li button:hover { background:var(--hover); } }
  .support-page .search-results li button:focus-visible { background:var(--hover); }
  .support-page .search-result-title { font-size:.88rem; font-weight:600; }
  .support-page .search-result-topic { flex:none; color:var(--text-3); font-size:.7rem; }
  .support-page .search-empty { display:flex; align-items:center; justify-content:space-between; gap:1rem; padding:.5rem .6rem; }
  .support-page .search-empty p { color:var(--text-2); font-size:.82rem; }

  /* ---------- Help & Guides ---------- */
  .support-page .help-layout { display:grid; grid-template-columns:minmax(230px,300px) minmax(0,1fr); gap:2.2rem; align-items:start; margin-top:2.4rem; }
  .support-page .cats { display:flex; flex-direction:column; }
  .support-page .cats .section-label { margin-bottom:.6rem; }
  .support-page .cat-head { display:flex; align-items:center; justify-content:space-between; gap:1rem; width:100%; padding:.85rem .15rem; border:0; color:var(--text); background:transparent; font-size:.95rem; font-weight:600; text-align:left; }
  .support-page .cat-plus { flex:none; color:var(--text-3); font-size:1.25rem; line-height:1; }
  /* Opens and closes by animating its grid row (animation.md C5). */
  .support-page .cat-panel { display:grid; grid-template-rows:0fr; opacity:0;
    transition:grid-template-rows var(--motion-standard,250ms) var(--ease-in-out,ease-in-out), opacity var(--motion-quick,200ms) var(--ease-out,ease); }
  .support-page .cat.is-open .cat-panel { grid-template-rows:1fr; opacity:1; }
  .support-page .cat-list { min-height:0; overflow:hidden; display:flex; flex-direction:column; gap:.15rem; }
  .support-page .cat.is-open .cat-list { padding-bottom:.6rem; }
  .support-page .cat-link { padding:.65rem .85rem; border:0; border-radius:var(--r-sm); color:var(--text-2); background:transparent; font-size:.8rem; line-height:1.4; text-align:left;
    transition:background-color var(--motion-micro,150ms) var(--ease-out,ease), color var(--motion-micro,150ms) var(--ease-out,ease); }
  @media (hover:hover){ .support-page .cat-link:hover { color:var(--strong); } }
  .support-page .cat-link.is-active { color:var(--strong); background:var(--hover); }
  .support-page .article-card { padding:2rem; border:1px solid var(--line); border-radius:var(--r); background:var(--card); scroll-margin-top:1rem; animation:sp-fade-up var(--motion-quick,200ms) var(--ease-out,ease) both; }
  .support-page .article-card h2 { font:600 clamp(1.5rem,3vw,2.1rem)/1.15 var(--display); letter-spacing:-.03em; }
  .support-page .article-body { margin-top:1.4rem; padding:1.5rem; border-radius:var(--r-sm); background:var(--card-2); }
  .support-page .article-summary { color:var(--text); font-size:.92rem; line-height:1.65; }
  .support-page .article-body ol { margin:1rem 0 0; padding-left:1.2rem; color:var(--text-2); font-size:.88rem; line-height:1.75; }
  .support-page .article-body li { padding-left:.25rem; }
  .support-page .article-body strong { color:var(--strong); font-weight:600; }
  .support-page .article-note { margin-top:1rem; padding:.6rem .75rem; border-left:2px solid var(--red); color:var(--text-2); font-size:.8rem; line-height:1.5; }
  .support-page .article-link { display:inline-block; margin-top:.9rem; color:var(--link); font-size:.8rem; font-weight:600; }
  @media (hover:hover){ .support-page .article-link:hover { text-decoration:underline; } }
  .support-page .still-help { display:flex; align-items:center; justify-content:space-between; gap:1rem; margin-top:1rem; padding:1rem 1.25rem; border:1px solid var(--line); border-radius:var(--r); background:var(--card); color:var(--text-2); font-size:.85rem; }

  /* ---------- Talk to us ---------- */
  .support-page .talk-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:1rem; margin-top:1.4rem; }
  .support-page .action { min-height:150px; padding:1.3rem; text-align:left; color:var(--text); border:1px solid var(--line); border-radius:var(--r); background:var(--card);
    transition:border-color var(--motion-micro,150ms) var(--ease-out,ease), transform var(--motion-press,120ms) var(--ease-out,ease); }
  @media (hover:hover){ .support-page .action:hover { border-color:var(--text-3); } }
  .support-page .action:active { transform:scale(var(--press-scale,.97)); }
  .support-page .action.is-active { border-color:rgba(237,35,71,.65); box-shadow:0 0 0 1px rgba(237,35,71,.2); }
  .support-page .action-icon { display:grid; place-items:center; width:38px; height:38px; margin-bottom:1rem; border-radius:50%; color:var(--text); background:var(--chip); }
  .support-page .action h3 { font:600 1.1rem var(--display); }
  .support-page .action p { margin-top:.4rem; color:var(--text-2); font-size:.78rem; line-height:1.55; }
  .support-page .write-button { flex:none; padding:.7rem 1rem; border:1px solid var(--field-line); border-radius:999px; color:var(--text); background:transparent; font-size:.75rem; }
  .support-page .write-button:hover { border-color:var(--red); color:var(--strong); }

  /* ---------- Dialog and forms ---------- */
  .support-page .support-modal-backdrop { position:fixed; inset:0; display:grid; place-items:center; padding:1rem; background:var(--scrim); backdrop-filter:blur(2px); z-index:20; }
  .support-page .support-modal-backdrop[hidden] { display:none; }
  .support-page .support-modal { position:relative; width:min(100%, 540px); max-height:90vh; overflow:auto; padding:1.2rem 1.2rem 1.1rem; border:1px solid var(--line); border-radius:var(--r); background:var(--pop); box-shadow:0 24px 80px rgba(0,0,0,.35); }
  .support-page .support-modal-close { position:absolute; top:.85rem; right:.85rem; display:grid; place-items:center; width:32px; height:32px; border:1px solid var(--line); border-radius:50%; color:var(--text-2); background:transparent; }
  .support-page .support-panel, .support-page .support-form { display:flex; flex-direction:column; gap:.8rem; width:100%; }
  .support-page .support-panel h2, .support-page .support-form h2 { font:600 1.8rem/1.1 var(--display); letter-spacing:-.04em; }
  .support-page .support-panel p, .support-page .support-form p { color:var(--text-2); font-size:.78rem; line-height:1.6; }
  .support-page .field-label { margin-top:.15rem; color:var(--text); font-size:.68rem; letter-spacing:.08em; text-transform:uppercase; }
  .support-page .support-form input, .support-page .support-form textarea, .support-page .support-form select { width:100%; min-height:44px; padding:.8rem .9rem; border:1px solid var(--field-line); border-radius:var(--r-sm); color:var(--text); background:var(--field); font:inherit; }
  .support-page .support-form textarea { min-height:140px; resize:vertical; }
  .support-page .support-form input:focus, .support-page .support-form textarea:focus, .support-page .support-form select:focus { border-color:var(--red); outline:none; }
  .support-page .support-form select { appearance:none; cursor:pointer; padding-right:2.4rem;
    background-image:linear-gradient(45deg, transparent 50%, var(--text-3) 50%), linear-gradient(135deg, var(--text-3) 50%, transparent 50%);
    background-position:calc(100% - 1.2rem) 50%, calc(100% - .85rem) 50%; background-size:.35rem .35rem; background-repeat:no-repeat; }
  .support-page .support-form select option { color:var(--text); background:var(--pop); }
  .support-page .reply-email-known { display:flex; align-items:center; justify-content:space-between; gap:1rem; min-height:44px; padding:.55rem .55rem .55rem .9rem; border:1px solid var(--field-line); border-radius:var(--r-sm); background:var(--field); color:var(--text); font-size:.85rem; letter-spacing:.02em; }
  .support-page .reply-email-change { flex:none; padding:.4rem .75rem; border:1px solid var(--line); border-radius:999px; background:transparent; color:var(--text-2); font-size:.7rem; cursor:pointer; }
  .support-page .reply-email-change:hover { border-color:var(--red); color:var(--strong); }
  .support-page .support-form-actions, .support-page .support-panel-actions { display:flex; justify-content:flex-end; gap:.8rem; margin-top:.25rem; }
  .support-page .support-form-secondary { padding:.7rem 1rem; border:1px solid var(--line); border-radius:999px; background:transparent; color:var(--text); font-size:.75rem; }
  .support-page .support-form-message { min-height:1.2rem; margin-top:.2rem; color:var(--err); font-size:.72rem; }
  .support-page .success-icon { display:grid; place-items:center; width:56px; height:56px; margin-bottom:.2rem; border-radius:50%; background:rgba(105,168,123,.14); color:var(--ok); font-size:1.7rem; font-weight:700; }
  .support-page .support-success-compact { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:.7rem; min-height:190px; padding:1.4rem .75rem; text-align:center; }
  .support-page .support-success-compact .success-icon { position:relative; flex:none; width:58px; height:58px; margin:0 0 .3rem; animation:success-pop .35s ease-out both; }
  .support-page .support-success-compact .success-icon:after { content:""; position:absolute; inset:7px; border:1px solid rgba(143,201,159,.38); border-radius:50%; animation:success-ring .65s ease-out both; }
  .support-page .support-success-compact strong { font:600 1.3rem/1.1 var(--display); }
  .support-page .support-success-compact p { max-width:300px; margin:0; color:var(--text-2); font-size:.78rem; line-height:1.55; }
  @keyframes success-pop { from { opacity:0; transform:scale(.72); } to { opacity:1; transform:scale(1); } }
  @keyframes success-ring { from { opacity:.8; transform:scale(.7); } to { opacity:0; transform:scale(1.25); } }
  .support-page .is-submitting { opacity:.7; pointer-events:none; }

  /* Rate VaRoom */
  .support-page .rate-card { margin-top:1.8rem; padding:1.5rem; border:1px solid var(--line); border-radius:var(--r); background:var(--card); }
  .support-page .rate-card h2 { font:600 1.35rem var(--display); }
  .support-page .rate-card > p { margin-top:.35rem; color:var(--text-3); font-size:.78rem; line-height:1.6; }
  .support-page .rate-form { display:grid; gap:.9rem; margin-top:1.1rem; }
  .support-page .rate-stars { display:flex; gap:.35rem; border:0; padding:0; margin:0; }
  .support-page .rate-star { width:44px; height:44px; display:inline-flex; align-items:center; justify-content:center; border:1px solid var(--field-line); border-radius:var(--r-sm); background:var(--field); color:var(--text-3); font-size:1.35rem; line-height:1; cursor:pointer; transition:color .15s ease, border-color .15s ease, transform .15s ease; }
  .support-page .rate-star.is-on { color:var(--red); border-color:rgba(237,35,71,.55); }
  .support-page .rate-star:hover { transform:translateY(-1px); border-color:var(--red); }
  .support-page .rate-form textarea { width:100%; min-height:96px; padding:.8rem .9rem; border:1px solid var(--field-line); border-radius:var(--r-sm); color:var(--text); background:var(--field); font:inherit; font-size:.85rem; resize:vertical; }
  .support-page .rate-form textarea:focus { border-color:var(--red); outline:none; }
  .support-page .rate-footer { display:flex; align-items:center; justify-content:space-between; gap:1rem; flex-wrap:wrap; }
  .support-page .rate-note { color:var(--text-3); font-size:.72rem; }
  .support-page .rate-note.is-error { color:var(--err); }
  .support-page .rate-card .write-button:disabled { opacity:.55; cursor:default; }
  .support-page .rate-signin { display:inline-flex; margin-top:1rem; }

  .support-page footer { display:flex; align-items:center; justify-content:space-between; gap:1rem; margin-top:2.5rem; padding-top:1.1rem; border-top:1px solid var(--line); color:var(--text-3); font-size:.6rem; }
  .support-page footer strong { color:var(--text); font:600 1.35rem var(--display); }
  .support-page footer nav { display:flex; flex-wrap:wrap; gap:1rem; }
  .support-page footer nav a:hover { color:var(--text); }
  @keyframes sp-fade-up { from { opacity:0; transform:translateY(4px); } to { opacity:1; transform:none; } }
  @media (max-width:800px) {
    .support-page.page { padding:0 1rem 1.5rem; }
    .support-page .topbar { grid-template-columns:1fr auto; min-height:64px; }
    .support-page .pill-nav { grid-column:1 / -1; grid-row:2; justify-self:start; max-width:100%; overflow-x:auto; scrollbar-width:none; margin-bottom:.4rem; }
    .support-page .pill-nav::-webkit-scrollbar { display:none; }
    .support-page .hero-card { min-height:260px; padding:2.4rem 1.4rem; }
    .support-page .hero-art { right:-2rem; width:190px; opacity:.45; }
    .support-page .help-layout { grid-template-columns:1fr; gap:1.6rem; }
    .support-page .article-card { padding:1.3rem; }
    .support-page .article-body { padding:1.1rem; }
    .support-page:before { right:-7rem; font-size:22rem; }
  }
  @media (max-width:560px) {
    .support-page h1 { font-size:2.3rem; }
    .support-page .talk-grid { grid-template-columns:1fr; }
    .support-page .action { min-height:0; }
    .support-page .still-help, .support-page .search-empty { align-items:flex-start; flex-direction:column; }
    .support-page footer { align-items:flex-start; flex-direction:column; }
    .support-page .support-form-actions, .support-page .support-panel-actions { flex-direction:column-reverse; }
    .support-page .support-form-secondary, .support-page .write-button.submit-button { width:100%; }
  }
  @media (prefers-reduced-motion:reduce) {
    .support-page .cat-panel, .support-page .cat-link, .support-page .pill-nav a, .support-page .pill-nav button, .support-page .mode-toggle, .support-page .action, .support-page .search-results li button { transition:none; }
    .support-page .search-results, .support-page .article-card { animation:none; }
    .support-page .action:active, .support-page .pill-nav a:active, .support-page .pill-nav button:active, .support-page .mode-toggle:active { transform:none; }
  }
  /* Hover transitions are off for the frame the colours change (animation.md §11). */
  [data-theme-switching] .support-page, [data-theme-switching] .support-page *, [data-theme-switching] .support-page *::before { transition:none !important; }

  /* Support paints its own canvas; global theme selectors must not alter it. */
  html:has(.support-page), body:has(.support-page), #__next:has(.support-page), #__next > main:has(.support-page) { background:#000 !important; }
  html[data-theme="light"]:has(.support-page), html[data-theme="light"] body:has(.support-page), html[data-theme="light"] #__next:has(.support-page), html[data-theme="light"] #__next > main:has(.support-page) { background:#fafafa !important; }
  .support-page, .support-page .topbar, .support-page main, .support-page footer { background:var(--bg) !important; }
  .support-page .search { background:var(--field) !important; border-color:var(--field-line) !important; }
  .support-page .search input, .support-page #search-input { background:transparent !important; background-color:transparent !important; border:none !important; outline:none !important; box-shadow:none !important; -webkit-appearance:none !important; appearance:none !important; color:var(--text) !important; }
  .support-page .search button { background:var(--chip) !important; border:0 !important; }
  .support-page .search button:hover { background:var(--red) !important; }
  .support-page .pill-nav button { background:transparent !important; }
  .support-page .pill-nav .is-active { background:var(--inv) !important; color:var(--on-inv) !important; }
  .support-page .support-form input, .support-page .support-form textarea, .support-page .support-form select { background-color:var(--field) !important; border-color:var(--field-line) !important; }
  [data-theme="dark"] .support-page .action,
  [data-theme="dark"] .support-page .rate-card,
  [data-theme="dark"] .support-page .article-card { background:var(--card) !important; border-color:var(--line) !important; box-shadow:none !important; }
  [data-theme="dark"] .support-page .action-icon { background:var(--chip) !important; }
`;
