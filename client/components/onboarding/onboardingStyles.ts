// Onboarding: one light column, light in every theme. Hosts: the card is a #FAFAFA panel on the right, beside a room photo (HostBackdrop). Clients: the same card, centred over the real Marketplace (INTERESTS_OVERLAY_STYLES). Each step sits under a back arrow and a progress bar; what people list or
// look for is picked from photo tiles. Motion follows animation.md (C4 step
// slides, B9 progress, B4 press, B3 stagger) with a reduced-motion fallback.

export const ONBOARDING_STYLES = `
  .onb{ --ink:#24211E; --muted:#5c584f; --soft:#6b665e; --line:#E4E1DA; --paper:#FBFAF8; --card:#FFFFFF; --red:#C41E3A; --red-deep:#8F1229; --ok:#1e7a4a; --bad:#a82038;
    min-height:100vh; min-height:100dvh; display:flex; font-family:var(--font-body); color:var(--ink); background:var(--paper); color-scheme:light; }
  .onb *, .onb *::before, .onb *::after{ box-sizing:border-box; }

  .onb-main{ position:relative; z-index:1; flex:1; min-width:0; min-height:100vh; min-height:100dvh; display:flex; justify-content:center; align-items:center; padding:48px 32px; background:var(--paper); }
  /* The app's dark theme paints every <main> black; the form side stays light. */
  html[data-theme="dark"] .onb .onb-main{ background:var(--paper) !important; color:var(--ink); }

  /* Hosts: the room photo fills the page with the name on the left; the card is a #FAFAFA panel on the right with 8px corners. */
  .onb.is-split{ --paper:#FAFAFA; --panel-w:clamp(560px, 44vw, 720px); --panel-gap:max(24px, calc(25vw - var(--panel-w) / 2)); background:#1f1c19; }
  /* One card: the panel. Its fields sit straight on it, not in a second card. */
  .onb.is-split .onb-sheet{ padding:0; background:none; border:0; border-radius:0; box-shadow:none; }
  .onb.is-split .onb-sheet .onb-input{ background:var(--card); }
  .onb-host{ position:fixed; inset:0; z-index:0; overflow:hidden; pointer-events:none; background:#1f1c19; }
  .onb-host img{ display:block; width:100%; height:100%; object-fit:cover; object-position:left center; }
  .onb-host::after{ content:''; position:absolute; inset:0; background:linear-gradient(90deg, rgba(20,17,15,.55), rgba(20,17,15,.15) 55%, rgba(20,17,15,.35)); }
  .onb-host-name{ position:absolute; z-index:1; inset:0 calc(var(--panel-w) + var(--panel-gap)) 0 0; display:flex; align-items:center; justify-content:center; font:900 clamp(3rem, 5.5vw, 5.25rem)/1 Fraunces, Georgia, serif; letter-spacing:-.02em; color:#fff; text-shadow:0 2px 24px rgba(0,0,0,.35); }
  .onb-host-name span{ color:var(--red); }
  .onb.is-split .onb-main{ flex:none; width:var(--panel-w); min-height:calc(100vh - 32px); min-height:calc(100dvh - 32px); margin:16px var(--panel-gap) 16px auto; padding:48px clamp(36px, 3.5vw, 56px); border-radius:8px; box-shadow:0 24px 60px -20px rgba(0,0,0,.5); }
  @media (min-width: 901px) and (max-height: 860px){ .onb.is-split .onb-main{ padding-top:28px; padding-bottom:28px; } }
  @media (max-width: 900px){
    .onb.is-split{ flex-direction:column; }
    .onb-host{ position:relative; inset:auto; height:180px; flex-shrink:0; }
    .onb-host-name{ inset:0 0 8px; font-size:2.75rem; }
    .onb.is-split .onb-main{ flex:1; width:auto; min-height:0; margin:-8px 0 0; padding:24px 20px 32px; border-radius:8px 8px 0 0; box-shadow:none; }
  }
  .onb-flow{ width:min(480px, 100%); display:flex; flex-direction:column; gap:22px; }
  .onb-flow.is-wide{ width:min(640px, 100%); }
  .onb-topbar{ display:flex; align-items:center; gap:14px; }
  .onb-back-arrow{ width:40px; height:40px; margin-left:-8px; flex-shrink:0; border:0; border-radius:50%; background:transparent; color:var(--ink); display:flex; align-items:center; justify-content:center; cursor:pointer; transition:background-color var(--motion-micro,150ms) var(--ease-out,ease), transform var(--motion-press,120ms) var(--ease-out,ease); }
  .onb-back-arrow:active{ transform:scale(var(--press-scale,.97)); }
  .onb-back-arrow:focus-visible{ outline:3px solid rgba(196,30,58,.35); outline-offset:2px; }
  @media (hover:hover){ .onb-back-arrow:hover{ background:#EFEBE5; } }
  .onb-progress{ flex:1; height:4px; border-radius:999px; background:var(--line); overflow:hidden; }
  .onb-progress-fill{ display:block; height:100%; border-radius:inherit; background:var(--red); transform-origin:left center; transition:transform var(--motion-standard,250ms) var(--ease-in-out,ease-in-out); }
  .onb-stage.is-forward{ animation:onb-in-right var(--motion-standard,250ms) var(--ease-out,ease) both; }
  .onb-stage.is-back{ animation:onb-in-left var(--motion-standard,250ms) var(--ease-out,ease) both; }
  @keyframes onb-in-right{ from{ opacity:0; transform:translateX(24px); } to{ opacity:1; transform:none; } }
  @keyframes onb-in-left{ from{ opacity:0; transform:translateX(-24px); } to{ opacity:1; transform:none; } }
  .onb-form{ width:100%; display:flex; flex-direction:column; gap:24px; }
  .onb-sheet{ display:flex; flex-direction:column; gap:18px; padding:24px; background:var(--card); border:1px solid var(--line); border-radius:22px; box-shadow:0 1px 2px rgba(36,33,30,.04), 0 18px 40px -24px rgba(36,33,30,.28); }
  .onb-sheet .onb-input{ background:var(--paper); }
  .onb-sheet .onb-input:focus-within{ background:var(--card); }
  .onb-actions{ position:sticky; bottom:0; z-index:2; display:flex; flex-direction:column; gap:10px; margin-top:-6px; padding:12px 0 calc(4px + env(safe-area-inset-bottom)); background:linear-gradient(to top, var(--paper) 72%, rgba(251,250,248,0)); }
  .onb-heading{ display:flex; flex-direction:column; gap:10px; }
  .onb-heading h1{ margin:0; font-family:Fraunces, Georgia, serif; font-weight:700; font-size:clamp(34px, 3.4vw, 44px); line-height:1.05; letter-spacing:-0.02em; }
  .onb-heading p{ margin:0; font-size:1rem; line-height:1.5; color:var(--muted); }
  .onb-field{ display:flex; flex-direction:column; gap:7px; }
  .onb-field > label, .onb-label{ font-size:0.8125rem; font-weight:600; color:var(--ink); }
  .onb-input{ display:flex; align-items:center; gap:10px; height:52px; padding:0 16px; background:var(--card); border:1.5px solid var(--line); border-radius:12px; transition:border-color .15s ease, box-shadow .15s ease; }
  .onb-input:focus-within{ border-color:var(--ink); box-shadow:0 0 0 4px rgba(196,30,58,.12); }
  .onb-input.is-invalid{ border-color:var(--bad); }
  .onb-input input{ flex:1; min-width:0; height:100%; border:0; outline:0; background:transparent; font:500 1rem var(--font-body); color:var(--ink); }
  .onb-input input::placeholder{ color:#a39c93; font-weight:400; }
  .onb-prefix{ color:var(--soft); font-weight:500; }
  .onb-prefix.is-strong{ color:var(--ink); font-weight:600; }
  .onb-divider{ width:1px; height:20px; background:var(--line); }
  .onb-help{ margin:0; font-size:0.75rem; color:var(--soft); }
  .onb-help.is-ok{ color:var(--ok); font-weight:600; }
  .onb-help.is-error{ color:var(--bad); font-weight:600; }
  .onb-spinner{ width:16px; height:16px; border:2px solid #d8d3cb; border-top-color:var(--ink); border-radius:50%; animation:onb-spin .7s linear infinite; flex-shrink:0; }
  @keyframes onb-spin{ to{ transform:rotate(360deg); } }

  /* The photo: a large circle; the camera sits on its edge at the lower right (45°). */
  .onb-photo{ display:flex; flex-direction:column; align-items:center; gap:10px; text-align:center; }
  .onb-photo-ring{ --photo-size:144px; --cam-size:44px; position:relative; width:var(--photo-size); height:var(--photo-size); }
  .onb-photo-frame{ position:relative; width:100%; height:100%; border-radius:50%; overflow:hidden; background:#F3F1ED; display:flex; align-items:center; justify-content:center; touch-action:none; cursor:pointer; box-shadow:0 0 0 1px var(--line); }
  .onb-photo.has-photo .onb-photo-frame{ box-shadow:0 0 0 4px var(--card), 0 0 0 5px var(--line); }
  .onb-photo-camera{ position:absolute; right:calc(var(--photo-size) * .1464 - var(--cam-size) / 2); bottom:calc(var(--photo-size) * .1464 - var(--cam-size) / 2); width:var(--cam-size); height:var(--cam-size); border-radius:50%; border:3px solid var(--card); background:var(--ink); color:#fff; display:flex; align-items:center; justify-content:center; cursor:pointer; padding:0; box-shadow:0 4px 12px rgba(36,33,30,.22);
    transition:background-color var(--motion-micro,150ms) var(--ease-out,ease), transform var(--motion-press,120ms) var(--ease-out,ease); }
  .onb-photo-camera svg{ width:45%; height:45%; }
  .onb-photo-camera:active{ transform:scale(var(--press-scale,.97)); }
  .onb-photo-camera:focus-visible{ outline:3px solid rgba(196,30,58,.45); outline-offset:2px; }
  @media (hover:hover){ .onb-photo-camera:hover{ background:#000; } }
  .onb-photo-menu{ position:absolute; z-index:5; top:calc(100% + 10px); left:50%; width:200px; margin-left:-100px; padding:6px; border-radius:14px; background:var(--card); border:1px solid var(--line); box-shadow:0 18px 40px -12px rgba(36,33,30,.35); display:flex; flex-direction:column; transform-origin:top center;
    animation:onb-menu-in var(--motion-quick,200ms) var(--ease-out,ease) both; }
  .onb-photo-menu.is-closing{ animation:onb-menu-out 160ms var(--ease-in,ease) both; pointer-events:none; }
  .onb-photo-menu button{ height:42px; padding:0 12px; border:0; border-radius:10px; background:none; font:500 0.9375rem var(--font-body); color:var(--ink); text-align:left; cursor:pointer; transition:background-color var(--motion-micro,150ms) var(--ease-out,ease); }
  .onb-photo-menu button:focus-visible{ outline:none; background:#F3F1ED; }
  @media (hover:hover){ .onb-photo-menu button:hover{ background:#F3F1ED; } }
  .onb-photo-menu button.is-danger{ color:var(--bad); }
  .onb-photo-menu .onb-photo-menu-cancel, .onb-photo-scrim{ display:none; }
  @keyframes onb-menu-in{ from{ opacity:0; transform:scale(.95); } to{ opacity:1; transform:none; } }
  @keyframes onb-menu-out{ from{ opacity:1; transform:none; } to{ opacity:0; transform:scale(.95); } }
  @keyframes onb-sheet-in{ from{ transform:translateY(100%); } to{ transform:none; } }
  @keyframes onb-sheet-out{ from{ transform:none; } to{ transform:translateY(100%); } }
  @keyframes onb-fade-in{ from{ opacity:0; } to{ opacity:1; } }
  @keyframes onb-fade-out{ from{ opacity:1; } to{ opacity:0; } }
  .onb-photo-frame.is-adjustable{ cursor:grab; }
  .onb-photo-frame.is-adjusting{ cursor:grabbing; }
  .onb-photo-frame img{ position:absolute; max-width:none; user-select:none; -webkit-user-drag:none; transform:translate(-50%,-50%); pointer-events:none; }
  .onb-photo-frame img.is-whole{ inset:0; width:100%; height:100%; object-fit:cover; transform:none; }
  .onb-photo-actions{ display:flex; justify-content:center; gap:12px; flex-wrap:wrap; margin-top:2px; }
  .onb-link-btn{ padding:0; border:0; background:none; font:600 0.8125rem var(--font-body); color:var(--red-deep); cursor:pointer; text-decoration:underline; text-underline-offset:2px; }
  .onb-link-btn:hover{ color:#5e0c1b; }

  .onb-tiles{ display:grid; grid-template-columns:repeat(6, minmax(0, 1fr)); gap:16px 14px; }
  .onb-tile{ grid-column:span 2; display:flex; flex-direction:column; gap:8px; padding:0; border:0; background:none; font:inherit; color:var(--ink); text-align:center; cursor:pointer; -webkit-tap-highlight-color:transparent;
    animation:onb-tile-in var(--motion-standard,250ms) var(--ease-out,ease) both; animation-delay:calc(var(--onb-i, 0) * 30ms); transition:transform var(--motion-press,120ms) var(--ease-out,ease); }
  /* Hosts' five tiles sit in one row. */
  .onb-tiles.is-5{ grid-template-columns:repeat(5, minmax(0, 1fr)); gap:12px; }
  .onb-tiles.is-5 .onb-tile{ grid-column:auto; }
  .onb-tile:active{ transform:scale(var(--press-scale,.97)); }
  .onb-tile:focus-visible{ outline:none; }
  .onb-tile:focus-visible .onb-tile-media{ box-shadow:0 0 0 3px var(--paper), 0 0 0 6px rgba(196,30,58,.45); }
  .onb-tile-media{ position:relative; display:block; aspect-ratio:1 / 1; border-radius:18px; overflow:hidden; background:#EAE7E1; box-shadow:0 0 0 0 transparent; transition:box-shadow var(--motion-micro,150ms) var(--ease-out,ease); }
  .onb-tile-media img{ display:block; width:100%; height:100%; object-fit:cover; transition:transform var(--motion-emphasis,300ms) var(--ease-out,ease), filter var(--motion-micro,150ms) var(--ease-out,ease); }
  .onb-tile-media::after{ content:''; position:absolute; inset:0; background:linear-gradient(to bottom, rgba(0,0,0,.18), rgba(0,0,0,0) 40%); pointer-events:none; }
  @media (hover:hover){ .onb-tile:hover .onb-tile-media img{ transform:scale(1.04); } }
  .onb-tiles.is-5 .onb-tile-media{ aspect-ratio:3 / 4; border-radius:16px; }
  .onb-tiles.is-5 .onb-tile-label{ font-size:0.875rem; }
  .onb-tile.is-selected .onb-tile-media{ box-shadow:0 0 0 3px var(--paper), 0 0 0 6px var(--red); }
  .onb-tile.is-selected .onb-tile-media img{ filter:brightness(.88); }
  .onb-tile-check{ position:absolute; top:10px; right:10px; z-index:1; width:28px; height:28px; border-radius:50%; border:2px solid rgba(255,255,255,.95); background:rgba(0,0,0,.18); color:#fff; display:flex; align-items:center; justify-content:center;
    transition:background-color var(--motion-micro,150ms) var(--ease-out,ease), border-color var(--motion-micro,150ms) var(--ease-out,ease); }
  .onb-tile-check svg{ transform:scale(.4); opacity:0; transition:transform var(--motion-quick,200ms) var(--ease-out,ease), opacity var(--motion-micro,150ms) var(--ease-out,ease); }
  .onb-tile.is-selected .onb-tile-check{ background:var(--red); border-color:var(--red); }
  .onb-tile.is-selected .onb-tile-check svg{ transform:none; opacity:1; }
  .onb-tile-label{ font-weight:600; font-size:0.9375rem; line-height:1.25; }
  .onb-tile.is-selected .onb-tile-label{ color:var(--red-deep); }
  @keyframes onb-tile-in{ from{ opacity:0; transform:translateY(8px); } to{ opacity:1; transform:none; } }
  /* A client's picks under their side, a row of three each; the side to start in below. */
  .onb-groups{ display:flex; flex-direction:column; gap:14px; }
  .onb-group{ display:flex; flex-direction:column; gap:8px; }
  .onb-group-label{ margin:0; font-size:0.75rem; font-weight:700; letter-spacing:.08em; text-transform:uppercase; color:var(--soft); }
  .onb-instead{ align-self:center; }
  .onb-instead:disabled{ opacity:.6; cursor:default; }
  .onb-start{ display:flex; flex-direction:column; gap:8px; }
  .onb-start-q{ margin:0; text-align:center; font-weight:600; }
  .onb-start-row{ display:grid; grid-template-columns:1fr 1fr; gap:10px; }

  .onb-primary{ height:54px; border:0; border-radius:999px; background:var(--red); color:#fff; font:600 1rem var(--font-body); cursor:pointer; display:flex; align-items:center; justify-content:center; gap:10px;
    transition:background-color var(--motion-micro,150ms) var(--ease-out,ease), color var(--motion-micro,150ms) var(--ease-out,ease), transform var(--motion-press,120ms) var(--ease-out,ease); }
  .onb-primary:disabled{ background:#E7E3DC; color:#6b665e; cursor:not-allowed; }
  .onb-primary:not(:disabled):active{ transform:scale(var(--press-scale,.97)); }
  .onb-primary:focus-visible{ outline:3px solid rgba(196,30,58,.35); outline-offset:2px; }
  @media (hover:hover){ .onb-primary:not(:disabled):hover{ background:var(--red-deep); } }
  .onb-footnote{ margin:0; text-align:center; font-size:0.75rem; color:var(--soft); }
  .onb-alert{ margin:0; padding:12px 14px; border-radius:12px; background:#fbe8eb; color:var(--bad); font-size:0.875rem; font-weight:500; }
  .onb-upload-note{ display:flex; align-items:center; gap:8px; }
  .onb-upload-failed{ display:flex; flex-direction:column; gap:6px; }
  .onb-loading{ flex:1; display:flex; align-items:center; justify-content:center; }

  @media (max-width: 900px){
    .onb-main{ align-items:flex-start; padding:20px 20px 32px; }
    .onb-heading h1{ font-size:1.875rem; }
    .onb-heading p{ font-size:0.875rem; }
    .onb-form{ gap:20px; }
  }
  /* Laptops (often 640–800 px tall with display scaling): each step fits without scrolling. */
  @media (min-width: 901px) and (max-height: 860px){
    .onb-main{ padding:24px 32px; align-items:safe center; }
    .onb-form{ gap:16px; }
    .onb-heading{ gap:6px; }
    .onb-heading h1{ font-size:clamp(30px, 2.8vw, 36px); }
    .onb-heading p{ font-size:0.9375rem; }
    .onb-field{ gap:5px; }
    .onb-input{ height:46px; }
    .onb-flow{ gap:16px; }
    .onb-sheet{ padding:18px 22px; gap:14px; }
    .onb-photo{ gap:8px; }
    .onb-photo-ring{ --photo-size:120px; --cam-size:40px; }
    .onb-tile-media{ aspect-ratio:5 / 4; }
    .onb-tiles{ gap:12px; }
    .onb-primary{ height:48px; }
  }
  @media (min-width: 901px) and (max-height: 700px){
    .onb-main{ padding:16px 32px; }
    .onb-form{ gap:12px; }
    .onb-heading h1{ font-size:1.75rem; }
    .onb-heading p{ font-size:0.875rem; }
    .onb-input{ height:44px; }
    .onb-flow{ gap:12px; }
    .onb-sheet{ padding:14px 20px; gap:12px; }
    .onb-photo-ring{ --photo-size:96px; --cam-size:36px; }
    .onb-tile-media{ aspect-ratio:3 / 2; border-radius:14px; }
    .onb-tiles.is-5 .onb-tile-media{ aspect-ratio:1 / 1; }
    .onb-tiles{ gap:10px; }
    .onb-tile{ gap:5px; }
    .onb-tile-label{ font-size:0.875rem; }
    .onb-help{ font-size:0.7188rem; }
    .onb-primary{ height:46px; }
  }
  @media (max-width: 520px){
    .onb-tiles{ grid-template-columns:repeat(4, minmax(0, 1fr)); gap:14px 12px; }
    .onb-tiles.is-5{ grid-template-columns:repeat(4, minmax(0, 1fr)); gap:14px 12px; }
    .onb-tiles .onb-tile, .onb-tiles.is-5 .onb-tile{ grid-column:span 2; }
    .onb-tiles.is-5 .onb-tile:nth-child(5){ grid-column:2 / span 2; }
    .onb-tile-media, .onb-tiles.is-5 .onb-tile-media{ aspect-ratio:4 / 5; border-radius:16px; }
    .onb-tiles.is-5 .onb-tile-label{ font-size:0.9375rem; }
    .onb-tiles.is-3{ grid-template-columns:repeat(3, minmax(0, 1fr)); gap:10px; }
    .onb-tiles.is-3 .onb-tile{ grid-column:auto; }
    .onb-tiles.is-3 .onb-tile-label{ font-size:0.8125rem; }
    .onb-sheet{ padding:20px 16px; border-radius:20px; }
    .onb-photo-ring{ --photo-size:128px; --cam-size:42px; }
  }
  /* Phones: Change / Remove rises as a bottom sheet over a dimmed page. */
  @media (max-width: 640px){
    .onb-photo-scrim{ display:block; position:fixed; inset:0; z-index:40; background:rgba(0,0,0,.4); animation:onb-fade-in var(--motion-quick,200ms) var(--ease-out,ease) both; }
    .onb-photo-scrim.is-closing{ animation:onb-fade-out 160ms var(--ease-in,ease) both; }
    .onb-photo-menu{ position:fixed; z-index:41; top:auto; left:0; right:0; bottom:0; width:auto; margin:0; padding:10px 12px calc(12px + env(safe-area-inset-bottom)); border-radius:20px 20px 0 0; border:0; gap:2px; animation-name:onb-sheet-in; animation-duration:var(--motion-standard,250ms); }
    .onb-photo-menu.is-closing{ animation-name:onb-sheet-out; animation-duration:200ms; }
    .onb-photo-menu button{ height:52px; font-size:1rem; text-align:center; }
    .onb-photo-menu .onb-photo-menu-cancel{ display:block; margin-top:6px; background:#F3F1ED; font-weight:600; }
  }
  @media (prefers-reduced-motion: reduce){
    .onb-spinner{ animation:none; }
    .onb-stage.is-forward, .onb-stage.is-back, .onb-tile{ animation:none; }
    .onb-progress-fill, .onb-tile, .onb-tile-media, .onb-tile-media img, .onb-tile-check, .onb-tile-check svg, .onb-primary, .onb-back-arrow, .onb-photo-camera, .onb-photo-menu button{ transition:none; }
    .onb-photo-menu, .onb-photo-menu.is-closing, .onb-photo-scrim, .onb-photo-scrim.is-closing{ animation-duration:1ms; }
    .onb-tile:active, .onb-primary:not(:disabled):active, .onb-back-arrow:active, .onb-photo-camera:active{ transform:none; }
    .onb-tile:hover .onb-tile-media img{ transform:none; }
  }
`;

// Clients: the interests card centred over the real Marketplace
// (InterestsOverlay). Marketplace stays sharp behind a light shade, so its
// cards can be seen moving to the picks; the card scrolls on short screens.
export const INTERESTS_OVERLAY_STYLES = `
  .onb-int-layer{ position:fixed; inset:0; z-index:1200; display:flex; align-items:center; justify-content:center; padding:24px; background:rgba(20,16,14,.16); }
  .onb-int-panel{ width:min(720px, 100%); max-height:calc(100vh - 48px); max-height:calc(100dvh - 48px); overflow-y:auto; overscroll-behavior:contain; border-radius:8px; background:#FAFAFA; box-shadow:0 24px 70px -18px rgba(0,0,0,.45); outline:none; }
  .onb-int-panel .onb{ --paper:#FAFAFA; min-height:0; background:none; border-radius:inherit; }
  .onb-int-panel .onb-main{ min-height:0; padding:40px 48px 28px; border-radius:inherit; }
  @media (max-width: 640px){
    .onb-int-layer{ padding:12px; }
    .onb-int-panel{ max-height:calc(100vh - 24px); max-height:calc(100dvh - 24px); }
    .onb-int-panel .onb-main{ padding:24px 18px 16px; }
  }
`;
