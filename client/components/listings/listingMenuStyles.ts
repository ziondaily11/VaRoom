// The styles for the ⋮ menu on a host's own listing card, its confirmation
// dialogs and the location dialog. Their own module so that any of them can
// use these without importing the menu itself.

import { useEffect } from 'react';

const STYLE_ID = 'vr-listing-menu-styles';
const STYLES = `
  .vr-listing-menu-wrap{ position:relative; }
  .vr-listing-menu-btn{ width:30px; height:30px; border-radius:50%; display:flex; align-items:center; justify-content:center; font-size:1.2rem; cursor:pointer; }
  .vr-listing-menu{ position:fixed; z-index:1000; min-width:180px; max-width:calc(100vw - 16px); padding:.4rem; overflow-y:auto; overscroll-behavior:contain;
    background:var(--va-light); color:#24211E; border:1px solid #E4E1DA; border-radius:12px; box-shadow:0 12px 30px rgba(26,18,16,.2); }
  .vr-listing-menu .card-menu-item{ display:block; width:100%; text-align:left; padding:.55rem .7rem; border-radius:8px; color:inherit; font-size:.8rem; background:transparent; border:0; cursor:pointer; font-family:inherit; }
  .vr-listing-menu .card-menu-item:hover{ background:rgba(196,30,58,.08); }
  .vr-listing-menu .card-menu-item:disabled{ opacity:.6; cursor:default; }
  .vr-listing-menu .card-menu-item:disabled:hover{ background:transparent; }
  .vr-listing-menu .card-menu-item.destructive{ border-top:1px solid #E4E1DA; margin-top:.3rem; border-radius:0 0 8px 8px; color:#C41E3A; }
  .vr-listing-menu .card-menu-section{ padding:.45rem .7rem .2rem; opacity:.75; font-size:.68rem; font-weight:700; text-transform:uppercase; letter-spacing:.05em; }
  html[data-theme="dark"] .vr-listing-menu{ background:#141212; color:#E7E9EA; border-color:rgba(255,255,255,.11); box-shadow:0 12px 30px rgba(0,0,0,.6); }
  html[data-theme="dark"] .vr-listing-menu .card-menu-item.destructive{ color:#ff7186; border-top-color:rgba(255,255,255,.11); }
  .vr-listing-confirm{ position:fixed; inset:0; z-index:1100; display:flex; align-items:center; justify-content:center; padding:1.5rem; background:rgba(26,18,16,.5); }
  .vr-listing-confirm-card{ background:var(--va-light); color:#24211E; border-radius:20px; max-width:460px; width:100%; padding:2rem 1.8rem; box-shadow:0 40px 80px -30px rgba(26,18,16,.5); }
  .vr-listing-confirm-card h2{ font-family:'Helvetica Neue', Arial, sans-serif; font-weight:600; font-size:1.3rem; margin:0 0 1.4rem; }
  .vr-listing-confirm-card p{ margin:0; line-height:1.5; }
  .vr-listing-confirm-actions{ display:flex; gap:.8rem; margin-top:1.4rem; }
  .vr-listing-confirm-actions button{ flex:1; padding:.8rem; border-radius:100px; font-weight:600; font-size:.9rem; cursor:pointer; font-family:inherit; }
  .vr-listing-confirm-cancel{ background:transparent; border:1.5px solid #E4E1DA; color:inherit; }
  .vr-listing-confirm-delete{ background:#8F1229; color:#fff; border:0; }
  .vr-listing-confirm-delete:disabled{ opacity:.6; cursor:not-allowed; }
  .vr-listing-confirm-ok{ background:#24211E; color:#fff; border:0; }
  .vr-listing-confirm-ok:disabled{ opacity:.6; cursor:not-allowed; }
  .vr-listing-field{ display:block; margin-top:1.1rem; font-size:.82rem; font-weight:600; }
  .vr-listing-field small{ font-weight:400; opacity:.7; }
  .vr-listing-field input{ display:block; width:100%; box-sizing:border-box; margin-top:.35rem; padding:.65rem .8rem; border:1.5px solid #E4E1DA; border-radius:12px; font:inherit; font-weight:400; background:transparent; color:inherit; }
  .vr-listing-confirm-error{ margin-top:.9rem !important; color:#C41E3A; font-size:.85rem; }
  html[data-theme="dark"] .vr-listing-confirm-card{ background:#000; color:#E7E9EA; }
  html[data-theme="dark"] .vr-listing-confirm-cancel{ border-color:rgba(255,255,255,.12); }
  html[data-theme="dark"] .vr-listing-confirm-ok{ background:#E7E9EA; color:#000; }
  html[data-theme="dark"] .vr-listing-field input{ border-color:rgba(255,255,255,.15); }
  html[data-theme="dark"] .vr-listing-confirm-error{ color:#ff7186; }
  /* The location dialog: a map needs more room than a question. */
  .vr-listing-confirm-card.is-wide{ max-width:560px; }
  .vr-listing-confirm-card.is-wide h2{ margin-bottom:.7rem; }
  .vr-listing-confirm-card.is-wide > p{ font-size:.85rem; line-height:1.5; margin-bottom:1.1rem; opacity:.85; }
  .vr-listing-pin-loading{ margin:0; padding:2.4rem 0; text-align:center; font-size:.85rem; opacity:.7; }
  .vr-listing-pin-area{ margin:.8rem 0 0 !important; font-size:.78rem; opacity:.7; }
  .vr-listing-pin-notice{ display:inline-flex; align-items:center; gap:5px; padding:4px 10px; border:0; border-radius:999px;
    background:#C41E3A; color:#fff; font:inherit; font-size:.68rem; font-weight:700; letter-spacing:.02em; cursor:pointer; }
  .vr-listing-pin-notice:hover{ background:#8F1229; }
`;

/** The menu and confirmation styles, added once (also used by the draft card's Discard). */
export function useListingMenuStyles() {
  useEffect(() => {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = STYLES;
    document.head.appendChild(style);
  }, []);
}
