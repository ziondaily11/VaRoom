// Styles for /get-verified, scoped to .verify-page; light by default and dark
// under the site's [data-theme="dark"], with Host Home's colours and type.

export const VERIFY_STYLES = `
  .verify-page{
    --red:#C41E3A; --red-deep:#8F1229; --ink:#0F1419; --muted:#536471; --line:#CFD9DE; --line-soft:#E1E8ED;
    --surface:#F7F9F9; --field:#FFFFFF; --soft-red:rgba(196,30,58,.08);
    max-width:680px; margin:0 auto; padding:2.5rem 1.25rem 4rem; color:var(--ink);
    font-family:-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  }
  html[data-theme="dark"] .verify-page{
    --ink:#E7E9EA; --muted:#71767b; --line:#2f3336; --line-soft:#202327; --surface:#0d0d0d; --field:#000000; --soft-red:rgba(237,35,71,.12);
  }
  .verify-page *{ box-sizing:border-box; }
  .verify-page h1{ display:flex; align-items:center; gap:.6rem; margin:0 0 .5rem; font-size:1.75rem; font-weight:800; letter-spacing:-.02em; }
  .verify-page h2{ margin:0 0 .25rem; font-size:1rem; font-weight:700; }
  .verify-page p{ margin:0; line-height:1.5; }
  .verify-page .verify-lead{ color:var(--muted); font-size:.95rem; margin-bottom:1.75rem; }
  .verify-page .verify-card{ border:1px solid var(--line-soft); border-radius:16px; background:var(--surface); padding:1.25rem; margin-bottom:1rem; }
  .verify-page .verify-hint{ color:var(--muted); font-size:.82rem; margin-bottom:.9rem; }
  .verify-page .verify-choices{ display:grid; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); gap:.6rem; }
  .verify-page .verify-choice{
    display:flex; flex-direction:column; gap:.2rem; padding:.85rem 1rem; border:1px solid var(--line); border-radius:12px;
    background:var(--field); color:var(--ink); font:inherit; text-align:left; cursor:pointer;
  }
  .verify-page .verify-choice small{ color:var(--muted); font-size:.8rem; }
  .verify-page .verify-choice[aria-pressed="true"]{ border-color:var(--red); box-shadow:0 0 0 1px var(--red); background:var(--soft-red); }
  .verify-page .verify-field{ display:flex; flex-direction:column; gap:.35rem; margin-top:.9rem; font-size:.85rem; font-weight:600; }
  .verify-page .verify-field input{
    padding:.7rem .85rem; border:1px solid var(--line); border-radius:10px; background:var(--field); color:var(--ink); font:inherit; font-weight:400; font-size:.95rem;
  }
  .verify-page .verify-field input:focus{ outline:none; border-color:var(--red); box-shadow:0 0 0 1px var(--red); }
  .verify-page .verify-file{ display:flex; flex-wrap:wrap; align-items:center; gap:.85rem; padding:.85rem 0; border-top:1px solid var(--line-soft); }
  .verify-page .verify-file:first-of-type{ border-top:0; }
  .verify-page .verify-file-text{ flex:1; min-width:0; }
  .verify-page .verify-file-text strong{ display:block; font-size:.9rem; }
  .verify-page .verify-file-text small{ display:block; color:var(--muted); font-size:.8rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .verify-page .verify-thumb{ flex:none; width:56px; height:42px; border-radius:8px; object-fit:cover; background:var(--line-soft); }
  .verify-page .verify-thumb--doc{ display:grid; place-items:center; color:var(--muted); font-size:.7rem; font-weight:700; }
  .verify-page .verify-btn{
    display:inline-flex; align-items:center; justify-content:center; gap:.4rem; padding:.55rem 1rem; border:1px solid var(--line); border-radius:999px;
    background:var(--field); color:var(--ink); font:inherit; font-size:.85rem; font-weight:700; cursor:pointer; white-space:nowrap; text-decoration:none;
  }
  .verify-page .verify-btn:hover{ border-color:var(--ink); }
  .verify-page .verify-btn--primary{ border-color:var(--red); background:var(--red); color:#fff; padding:.8rem 1.4rem; font-size:.95rem; }
  .verify-page .verify-btn--primary:hover{ background:var(--red-deep); border-color:var(--red-deep); }
  .verify-page .verify-btn:disabled{ opacity:.55; cursor:default; }
  .verify-page .verify-btn input{ display:none; }
  .verify-page :focus-visible{ outline:2px solid var(--red); outline-offset:2px; }
  .verify-page .verify-camera{ flex-basis:100%; border-radius:12px; overflow:hidden; background:#000; }
  .verify-page .verify-camera video{ display:block; width:100%; max-height:360px; object-fit:cover; transform:scaleX(-1); }
  .verify-page .verify-camera-actions{ display:flex; gap:.5rem; justify-content:center; padding:.75rem; }
  .verify-page .verify-consent{ display:flex; gap:.65rem; align-items:flex-start; margin:1.25rem 0; font-size:.85rem; line-height:1.5; color:var(--muted); }
  .verify-page .verify-consent input{ margin-top:.2rem; accent-color:var(--red); width:16px; height:16px; flex:none; }
  .verify-page .verify-note{ padding:.9rem 1rem; border-radius:12px; background:var(--soft-red); font-size:.88rem; margin-bottom:1rem; }
  .verify-page .verify-note strong{ display:block; margin-bottom:.2rem; }
  .verify-page .verify-error{ color:var(--red); font-size:.88rem; margin:.5rem 0 0; }
  .verify-page .verify-status{ text-align:center; padding:2.5rem 1.25rem; }
  .verify-page .verify-status h2{ font-size:1.25rem; margin:.75rem 0 .4rem; }
  .verify-page .verify-status p{ color:var(--muted); max-width:440px; margin:0 auto 1.25rem; }
  .verify-page .verify-holds{ list-style:none; display:grid; gap:.5rem; max-width:440px; margin:0 auto 1.25rem; padding:0; }
  .verify-page .verify-holds li{ border:1px solid var(--line-soft); border-radius:12px; padding:.65rem .85rem; }
  .verify-page .verify-holds span{ display:block; color:var(--muted); font-size:.88rem; margin-top:.15rem; }
  .verify-page .verify-loading{ display:grid; place-items:center; min-height:240px; }
  .verify-page .verify-done{ display:flex; align-items:center; gap:.8rem; }
  .verify-page .verify-done strong, .verify-page .verify-done small{ display:block; }
  .verify-page .verify-done small{ color:var(--muted); font-size:.82rem; }
  .verify-page .verify-listing{ border-top:1px solid var(--line-soft); }
  .verify-page .verify-listing .verify-file{ border-top:0; }
  .verify-page .verify-listing-status{ flex:none; text-align:right; max-width:42%; }
  .verify-page .verify-listing-status strong{ display:block; font-size:.82rem; }
  .verify-page .verify-listing-status small{ display:block; color:var(--muted); font-size:.76rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .verify-page .verify-listing-status[data-state="Verified"] strong{ color:var(--red); }
  .verify-page .verify-rights-form{ padding:0 0 1rem; }
  @media (max-width:560px){ .verify-page .verify-listing-status{ max-width:none; flex-basis:100%; text-align:left; } }
`;
