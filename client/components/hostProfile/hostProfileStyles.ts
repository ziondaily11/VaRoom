// Styles for a host's public profile (/<username>, /host/<id>): the editorial
// layout. The hero photo fills the top, the identity sits on it over a scrim,
// and three figures, the about strip, the category tabs, the listing cards,
// one review and the contact dock follow on the page's own paper.
//
// Apple-style neutrals, matching client home and host home. One accent token
// (--host-profile-accent) instead of the red repeated in every rule.
//
// A plain style element carries this (as on Marketplace): styled-jsx drops
// interpolated CSS, and every rule after it.
//
// Motion (animation.md): the hero photo settles from 1.04 once per load, the
// identity and the figures rise once, the dock slides up when it first
// appears, buttons press to .97. Reduced motion turns all of it off.

/** Hero heights: the photo's frame on laptops and on phones. */
export const HERO_HEIGHT = { wide: 430, phone: 330 } as const;

export const HOST_PROFILE_STYLES = `
  :root {
    --host-profile-page: var(--va-light);
    --host-profile-surface: #f5f5f7;
    --host-profile-surface-raised: #e8e8ed;
    --host-profile-border: #d2d2d7;
    --host-profile-text: #1d1d1f;
    --host-profile-muted: #6e6e73;
    --host-profile-subtle: #86868b;
    --host-profile-avatar-fallback: #e8e8ed;
    --host-profile-rating-track: #e8e8ed;
    --host-profile-error: #a82038;
    --host-profile-accent: #e5384f;
    --host-profile-accent-strong: #c9233c;
    --host-profile-fill: rgba(118,118,128,.12);
    --host-profile-selected: var(--va-light);
    --host-profile-shadow: 0 1px 2px rgba(0,0,0,.04), 0 8px 24px rgba(0,0,0,.06);
    --host-profile-dock: rgba(255,255,255,.84);
    --host-profile-dock-fill: #f1efec;
    --host-profile-hero-fallback: linear-gradient(145deg,#ead9c6 0%,#d8c2ab 46%,#c9ae95 100%);
    --host-profile-gutter: 24px;
  }
  html[data-theme="dark"] {
    --host-profile-page: #000;
    --host-profile-surface: #1c1c1e;
    --host-profile-surface-raised: #2c2c2e;
    --host-profile-border: rgba(255,255,255,.12);
    --host-profile-text: #f5f5f7;
    --host-profile-muted: #a1a1a6;
    --host-profile-subtle: #86868b;
    --host-profile-avatar-fallback: #2c2c2e;
    --host-profile-rating-track: #2c2c2e;
    --host-profile-error: #f2a3ae;
    --host-profile-fill: rgba(118,118,128,.24);
    --host-profile-selected: #2c2c2e;
    --host-profile-shadow: none;
    --host-profile-dock: rgba(28,28,30,.86);
    --host-profile-dock-fill: #2c2c2e;
    --host-profile-hero-fallback: linear-gradient(145deg,#2b2520 0%,#1f1b18 54%,#141211 100%);
  }
  html, body, #__next { margin: 0; min-height: 100%; background: var(--host-profile-page); }
  body { overflow-x: hidden; }
  .host-profile-shell { min-height: 100vh; width: 100%; background: var(--host-profile-page); color: var(--host-profile-text); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; -webkit-font-smoothing: antialiased; }
  .host-profile-main { flex: 1; min-width: 0; }
  .host-profile-content { width: 100%; margin: 0; padding-bottom: 64px; }
  .host-profile-load-error { color: var(--host-profile-error); }
  .host-profile-load-muted { color: var(--host-profile-subtle); }

  /* ---------- Hero: the host's banner, else their first listing's photo ---------- */
  .host-profile-hero { position: relative; height: ${HERO_HEIGHT.wide}px; overflow: hidden; background: var(--host-profile-hero-fallback); isolation: isolate; }
  .host-profile-hero-photo { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: center 45%; animation: host-profile-settle 900ms var(--ease-out) both; }
  @keyframes host-profile-settle { from { transform: scale(1.04); } to { transform: none; } }
  /* The scrim: the identity stays readable on any photo, and on none. */
  .host-profile-hero::after { content: ''; position: absolute; inset: 0; z-index: 1; pointer-events: none; background: linear-gradient(to top, rgba(14,11,9,.84) 0%, rgba(14,11,9,.36) 34%, rgba(14,11,9,0) 62%); }
  .host-profile-hero-top { position: absolute; z-index: 3; top: 12px; left: 12px; right: 12px; display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
  .host-profile-hero-shot { position: absolute; z-index: 2; right: var(--host-profile-gutter); bottom: 26px; max-width: 40%; text-align: right; color: rgba(255,255,255,.8); font-size: 0.6875rem; letter-spacing: .02em; text-shadow: 0 1px 3px rgba(0,0,0,.5); }
  .host-profile-banner-actions { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
  .host-profile-banner-actions button { display: flex; align-items: center; gap: 7px; padding: 9px 12px; border: 1px solid rgba(255,255,255,.53); border-radius: 999px; background: rgba(9,9,9,.72); color: #fff; font: inherit; font-size: 0.75rem; cursor: pointer; backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); transition: transform var(--motion-press) var(--ease-out); }
  .host-profile-banner-actions button:active { transform: scale(var(--press-scale)); }
  .host-profile-banner-actions button:disabled { opacity: .6; cursor: wait; }
  .host-profile-banner-file-input { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; border: 0; }
  .host-profile-banner-message { position: absolute; z-index: 3; right: 12px; top: 58px; padding: 7px 10px; border-radius: 8px; background: rgba(16,16,16,.79); color: #fff; font-size: 0.75rem; }

  /* The identity over the hero: name on one line, then handle, city and rating. */
  .host-profile-identity { position: absolute; z-index: 2; left: var(--host-profile-gutter); right: var(--host-profile-gutter); bottom: 22px; display: flex; align-items: flex-end; gap: 16px; color: #fff; animation: host-profile-rise var(--motion-emphasis) var(--ease-out) both; }
  @keyframes host-profile-rise { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
  .host-profile-identity-who { min-width: 0; flex: 1; }
  .host-profile-avatar { width: 66px; height: 66px; border: 2px solid rgba(255,255,255,.9); border-radius: 50%; object-fit: cover; flex: 0 0 auto; }
  .host-profile-avatar-fallback { display: grid; place-items: center; background: var(--host-profile-avatar-fallback); color: var(--host-profile-text); font-size: 1.5rem; font-weight: 700; }
  .host-profile-name { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; }
  .host-profile-identity h1 { margin: 0; font-size: clamp(22px, 2.4vw, 32px); font-weight: 700; letter-spacing: -.02em; line-height: 1.1; color: #fff; }
  .host-profile-line { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; margin-top: 5px; font-size: 0.8125rem; color: rgba(255,255,255,.88); }
  .host-profile-line-sep { opacity: .5; }
  .host-profile-rating { display: inline-flex; align-items: center; gap: 6px; }
  .host-profile-rating-value { font-weight: 600; }
  .host-profile-stars { display: inline-flex; gap: 2px; }
  .host-profile-stars-on { color: var(--host-profile-accent); }
  .host-profile-stars-off { color: rgba(255,255,255,.45); }
  .host-profile-stars-off-ink { color: var(--host-profile-border); }
  .host-profile-identity .host-profile-message { flex: 0 0 auto; }

  /* ---------- Three figures ---------- */
  .host-profile-figures { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); border-bottom: 1px solid var(--host-profile-border); animation: host-profile-rise var(--motion-standard) var(--ease-out) both; }
  .host-profile-figure { padding: 20px var(--host-profile-gutter); min-width: 0; }
  .host-profile-figure + .host-profile-figure { border-left: 1px solid var(--host-profile-border); }
  .host-profile-figure-value { font-size: 1.625rem; font-weight: 700; line-height: 1.1; letter-spacing: -.02em; font-variant-numeric: tabular-nums; }
  .host-profile-figure-label { margin-top: 6px; font-size: 0.6875rem; font-weight: 600; letter-spacing: .11em; text-transform: uppercase; color: var(--host-profile-subtle); }

  /* ---------- About: the bio and what the host lists ---------- */
  .host-profile-about { padding: 22px var(--host-profile-gutter) 0; }
  .host-profile-bio { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; max-width: 62ch; margin: 0; color: var(--host-profile-text); font-size: 1rem; line-height: 1.6; }
  .host-profile-specialises { max-width: 62ch; margin: 8px 0 0; color: var(--host-profile-muted); font-size: 0.8125rem; }
  .host-profile-owner-note { margin: 14px var(--host-profile-gutter) 0; color: var(--host-profile-subtle); font-size: 0.8125rem; }
  .host-profile-body { padding: 20px var(--host-profile-gutter) 0; }
  .host-profile-listings-panel { padding: 20px var(--host-profile-gutter) 0; }

  /* ---------- One review, in the host's own column ---------- */
  .host-profile-quote { margin: 40px var(--host-profile-gutter) 0; padding: 30px 0; border-top: 1px solid var(--host-profile-border); border-bottom: 1px solid var(--host-profile-border); }
  .host-profile-quote figure { margin: 0; }
  .host-profile-quote blockquote { max-width: 34ch; margin: 0; font-family: 'Fraunces', Georgia, 'Times New Roman', serif; font-style: italic; font-size: 1.5rem; font-weight: 400; line-height: 1.34; letter-spacing: -.01em; }
  .host-profile-quote-by { display: flex; align-items: center; gap: 10px; margin-top: 16px; color: var(--host-profile-muted); font-size: 0.8125rem; }
  .host-profile-quote-by .host-profile-reviewer { width: 30px; height: 30px; font-size: 0.6875rem; }
  .host-profile-quote-more { margin-top: 20px; }

  /* ---------- The contact dock: the one action on the page, always reachable ---------- */
  .host-profile-dock-pad { height: 92px; }
  .host-profile-dock { position: sticky; bottom: 18px; z-index: 6; display: flex; justify-content: center; margin-top: -74px; padding: 0 16px; pointer-events: none; }
  .host-profile-dock.is-touch-open { z-index: 200; }
  .host-profile-dock-bar { position: relative; display: flex; align-items: center; gap: 10px; max-width: 100%; padding: 8px; border-radius: 999px; background: var(--host-profile-dock); box-shadow: 0 1px 0 rgba(0,0,0,.06), 0 14px 40px rgba(0,0,0,.18); backdrop-filter: blur(18px) saturate(160%); -webkit-backdrop-filter: blur(18px) saturate(160%); pointer-events: auto; animation: host-profile-dock-in var(--motion-standard) var(--ease-out) both; }
  @keyframes host-profile-dock-in { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
  html[data-theme="dark"] .host-profile-dock-bar { box-shadow: 0 1px 0 rgba(255,255,255,.06), 0 14px 40px rgba(0,0,0,.6); }
  /* In the dock the menu opens upward (on phones it stays the bottom sheet below). */
  .host-profile-dock .host-profile-touch-menu { top: auto; bottom: calc(100% + 10px); }

  /* ---------- Get in touch ---------- */
  .host-profile-message { display: flex; align-items: center; justify-content: center; gap: 8px; padding: 10px 20px; border: 0; border-radius: 999px; background: var(--host-profile-accent); color: #fff; font: inherit; font-size: 0.875rem; font-weight: 600; cursor: pointer; white-space: nowrap; text-decoration: none; transition: background-color var(--motion-micro) var(--ease-out), transform var(--motion-press) var(--ease-out); }
  .host-profile-message:active { transform: scale(var(--press-scale)); }
  @media (hover: hover) { .host-profile-message:hover { background: var(--host-profile-accent-strong); } }
  .host-profile-actions { display: flex; align-items: center; gap: 8px; }
  .host-profile-message:focus-visible, .host-profile-touch-option:focus-visible { outline: 2px solid var(--host-profile-accent); outline-offset: 2px; }
  .host-profile-touch { position: relative; }
  .host-profile-touch-scrim { display: none; }
  .host-profile-touch-menu { position: absolute; z-index: 30; top: calc(100% + 8px); right: 0; min-width: 220px; padding: 6px; border-radius: 16px; background: var(--host-profile-surface); color: var(--host-profile-text); box-shadow: 0 12px 32px rgba(0,0,0,.18), 0 0 0 1px var(--host-profile-border); animation: host-profile-touch-in var(--motion-quick) var(--ease-out) both; }
  .host-profile-touch-title { display: none; margin: 4px 8px 8px; font-size: 0.9375rem; font-weight: 700; }
  .host-profile-touch-option { display: flex; align-items: center; gap: 12px; width: 100%; padding: 10px; border: 0; border-radius: 10px; background: transparent; color: inherit; font: inherit; font-size: 0.875rem; font-weight: 500; text-align: left; text-decoration: none; cursor: pointer; box-sizing: border-box; }
  .host-profile-touch-icon { display: grid; place-items: center; width: 32px; height: 32px; flex: 0 0 auto; border-radius: 50%; background: var(--host-profile-fill); color: var(--host-profile-accent); }
  .host-profile-touch-icon img { width: 18px; height: 18px; display: block; }
  @media (hover: hover) { .host-profile-touch-option:hover { background: var(--host-profile-fill); } }
  @keyframes host-profile-touch-in { from { opacity: 0; transform: translateY(4px) scale(.98); } to { opacity: 1; transform: none; } }

  /* ---------- Reviews tab ---------- */
  .host-profile-review-summary { display: flex; gap: 28px; flex-wrap: wrap; background: var(--host-profile-surface); border: 0; border-radius: 20px; box-shadow: var(--host-profile-shadow); padding: 20px; margin-bottom: 20px; }
  .host-profile-review-score { display: flex; flex-direction: column; align-items: center; justify-content: center; min-width: 100px; border-right: 1px solid var(--host-profile-border); padding-right: 24px; }
  .host-profile-review-average { font-size: 2.125rem; font-weight: 700; font-variant-numeric: tabular-nums; }
  .host-profile-review-count { margin-top: 6px; }
  .host-profile-review-rows { flex: 1; min-width: 180px; display: flex; flex-direction: column; justify-content: center; gap: 6px; }
  .host-profile-review-row { display: flex; align-items: center; gap: 8px; }
  .host-profile-review-row-star { width: 10px; font-size: 0.75rem; color: var(--host-profile-subtle); }
  .host-profile-review-row-track { flex: 1; height: 6px; border-radius: 4px; background: var(--host-profile-rating-track); overflow: hidden; }
  .host-profile-review-row-fill { height: 100%; background: var(--host-profile-accent); }
  .host-profile-review-row-pct { width: 30px; font-size: 0.75rem; color: var(--host-profile-subtle); }
  .host-profile-review-list { display: flex; flex-direction: column; gap: 14px; }
  .host-profile-review { background: var(--host-profile-surface); border: 0; border-radius: 20px; box-shadow: var(--host-profile-shadow); padding: 18px; }
  .host-profile-review-head { display: flex; gap: 12px; align-items: center; }
  .host-profile-review-who { flex: 1; min-width: 0; }
  .host-profile-review-name { font-size: 0.875rem; font-weight: 600; }
  .host-profile-review-date { font-size: 0.75rem; color: var(--host-profile-subtle); }
  .host-profile-review-text { margin: 12px 0 0; color: var(--host-profile-muted); font-size: 0.875rem; line-height: 1.6; }
  .host-profile-reviewer { width: 38px; height: 38px; border-radius: 50%; background: var(--host-profile-avatar-fallback); display: flex; align-items: center; justify-content: center; font-size: 0.8125rem; font-weight: 600; color: var(--host-profile-text); flex-shrink: 0; overflow: hidden; }
  .host-profile-reviewer img { width: 100%; height: 100%; object-fit: cover; }
  .host-profile-more-reviews { display: flex; align-items: center; gap: 6px; padding: 10px 20px; border: 0; border-radius: 999px; background: var(--host-profile-fill); color: var(--host-profile-text); font: inherit; font-size: 0.8125rem; font-weight: 600; cursor: pointer; transition: background-color var(--motion-micro) var(--ease-out), transform var(--motion-press) var(--ease-out); }
  .host-profile-more-reviews-center { margin: 18px auto 0; }
  @media (hover: hover) { .host-profile-more-reviews:hover { background: var(--host-profile-surface-raised); } }
  .host-profile-more-reviews:active { transform: scale(var(--press-scale)); }

  /* ---------- Signed-out visitors ---------- */
  .host-profile-sign-in-option { display: flex; width: 100%; align-items: center; justify-content: center; gap: 10px; margin-top: 10px; padding: 11px 12px; border: 0; border-radius: 999px; background: var(--host-profile-fill); color: var(--host-profile-text); font: inherit; font-size: 0.875rem; font-weight: 500; cursor: pointer; transition: background-color var(--motion-micro) var(--ease-out), transform var(--motion-press) var(--ease-out); }
  .host-profile-sign-in-option:active { transform: scale(var(--press-scale)); }
  @media (hover: hover) { .host-profile-sign-in-option:hover { background: var(--host-profile-surface-raised); } }
  /* Sign-in sheet (animation.md §8.3): the scrim fades; the panel grows from .95 on wide screens and rises from the bottom on phones; exits are shorter. */
  .host-profile-sign-in-overlay { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center; padding: 16px; background: rgba(0,0,0,.4); backdrop-filter: blur(12px) saturate(140%); -webkit-backdrop-filter: blur(12px) saturate(140%); animation: hp-scrim-in var(--motion-quick) var(--ease-out) both; }
  .host-profile-sign-in-overlay.is-closing { animation: hp-scrim-out var(--motion-micro) var(--ease-in) both; pointer-events: none; }
  .host-profile-sign-in-modal { position: relative; width: 100%; max-width: 420px; box-sizing: border-box; padding: 24px 20px 20px; border: 0; border-radius: 22px; background: var(--host-profile-page); color: var(--host-profile-text); box-shadow: 0 24px 60px rgba(0,0,0,.25); animation: hp-panel-in var(--motion-standard) var(--ease-out) both; }
  .host-profile-sign-in-overlay.is-closing .host-profile-sign-in-modal { animation: hp-panel-out var(--motion-quick) var(--ease-in) both; }
  @keyframes hp-scrim-in { from { opacity: 0; } to { opacity: 1; } }
  @keyframes hp-scrim-out { from { opacity: 1; } to { opacity: 0; } }
  @keyframes hp-panel-in { from { opacity: 0; transform: scale(.95); } to { opacity: 1; transform: none; } }
  @keyframes hp-panel-out { from { opacity: 1; transform: none; } to { opacity: 0; transform: scale(.95); } }
  @keyframes hp-sheet-in { from { transform: translateY(100%); } to { transform: none; } }
  @keyframes hp-sheet-out { from { transform: none; } to { transform: translateY(100%); } }
  html[data-theme="dark"] .host-profile-sign-in-modal { background: var(--host-profile-surface); }
  .host-profile-sign-in-modal h2 { margin: 0 28px 8px 0; font-size: 1.125rem; line-height: 1.3; }
  .host-profile-sign-in-modal p { margin: 0 0 8px; color: var(--host-profile-subtle); font-size: 0.8125rem; line-height: 1.5; }
  .host-profile-sign-in-close { position: absolute; top: 10px; right: 12px; width: 32px; height: 32px; border: 0; border-radius: 50%; background: transparent; color: var(--host-profile-text); font-size: 1.625rem; line-height: 1; cursor: pointer; }

  /* ---------- Loading: the shape of the page above, not a spinner ---------- */
  .host-profile-skeleton-sr { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; border: 0; }
  .host-profile-skeleton-hero { position: relative; height: ${HERO_HEIGHT.wide}px; overflow: hidden; background: var(--host-profile-surface-raised); }
  .host-profile-skeleton-identity { position: absolute; inset: auto var(--host-profile-gutter) 22px; display: flex; align-items: flex-end; gap: 16px; }
  .host-profile-skeleton-avatar, .host-profile-skeleton-line, .host-profile-skeleton-figure, .host-profile-skeleton-card { background: linear-gradient(100deg,var(--host-profile-surface-raised) 20%,var(--host-profile-border) 38%,var(--host-profile-surface-raised) 58%); background-size: 220% 100%; animation: host-profile-shimmer 1.4s ease-in-out infinite; }
  .host-profile-skeleton-avatar { width: 66px; height: 66px; border-radius: 50%; flex: 0 0 auto; }
  .host-profile-skeleton-details { display: grid; gap: 10px; flex: 1; max-width: 560px; }
  .host-profile-skeleton-line { height: 12px; border-radius: 999px; }
  .host-profile-skeleton-name { width: min(250px,65%); height: 26px; }
  .host-profile-skeleton-handle { width: min(260px,70%); }
  .host-profile-skeleton-figures { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); border-bottom: 1px solid var(--host-profile-border); }
  .host-profile-skeleton-figure-cell { padding: 20px var(--host-profile-gutter); }
  .host-profile-skeleton-figure-cell + .host-profile-skeleton-figure-cell { border-left: 1px solid var(--host-profile-border); }
  .host-profile-skeleton-figure { width: 72px; height: 26px; border-radius: 8px; }
  .host-profile-skeleton-body { padding: 22px var(--host-profile-gutter) 0; }
  .host-profile-skeleton-bio { width: min(620px,86%); }
  .host-profile-skeleton-bio-short { width: min(420px,58%); margin-top: 8px; }
  .host-profile-skeleton-tabs { display: flex; gap: 18px; height: 52px; align-items: center; border-bottom: 1px solid var(--host-profile-border); margin-top: 14px; }
  .host-profile-skeleton-tabs .host-profile-skeleton-line { width: 72px; height: 14px; }
  /* The same sizes as the cards: about 280px, one per row on phones. */
  .host-profile-skeleton-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 16px; padding-top: 20px; }
  .host-profile-skeleton-card { aspect-ratio: 1 / 0.95; border-radius: 24px; }
  @keyframes host-profile-shimmer { to { background-position-x: -220%; } }

  /* ---------- Narrower screens ---------- */
  @media (max-width: 1100px) {
    /* Three columns of cards at most, so the first card stays the widest. */
    .host-profile-listings-panel .grid[data-cols="4"] { grid-template-columns: repeat(3, minmax(0,1fr)); }
  }
  @media (max-width: 760px) {
    :root { --host-profile-gutter: 16px; }
    .host-profile-hero, .host-profile-skeleton-hero { height: ${HERO_HEIGHT.phone}px; }
    .host-profile-hero-shot { display: none; }
    .host-profile-identity { bottom: 18px; gap: 12px; }
    .host-profile-avatar, .host-profile-skeleton-avatar { width: 56px; height: 56px; }
    .host-profile-identity h1 { font-size: 1.375rem; }
    .host-profile-line { gap: 7px; font-size: 0.75rem; }
    .host-profile-figures, .host-profile-skeleton-figures { grid-template-columns: 1fr; }
    .host-profile-figure + .host-profile-figure, .host-profile-skeleton-figure-cell + .host-profile-skeleton-figure-cell { border-left: 0; border-top: 1px solid var(--host-profile-border); }
    .host-profile-figure { padding: 14px var(--host-profile-gutter); display: flex; align-items: baseline; gap: 10px; }
    .host-profile-figure-value { font-size: 1.25rem; }
    .host-profile-figure-label { margin-top: 0; }
    .host-profile-bio { font-size: 0.9375rem; }
    .host-profile-quote blockquote { font-size: 1.25rem; }
    .host-profile-content { padding-bottom: 24px; }
    /* The dock becomes the bar it already resembles: the full width, above the safe area. */
    .host-profile-dock { bottom: 0; margin-top: -68px; padding: 0; }
    .host-profile-dock-bar { width: 100%; justify-content: center; border-radius: 22px 22px 0 0; padding: 12px 16px calc(12px + env(safe-area-inset-bottom)); }
    .host-profile-dock .host-profile-message { flex: 1; }
    .host-profile-sign-in-overlay { align-items: flex-end; padding: 0; }
    .host-profile-sign-in-modal { max-width: none; border-radius: 22px 22px 0 0; padding-bottom: calc(20px + env(safe-area-inset-bottom)); animation-name: hp-sheet-in; }
    .host-profile-sign-in-overlay.is-closing .host-profile-sign-in-modal { animation-name: hp-sheet-out; }
    .host-profile-touch-scrim { display: block; position: fixed; inset: 0; z-index: 29; background: rgba(0,0,0,.4); animation: hp-scrim-in var(--motion-quick) var(--ease-out) both; }
    .host-profile-touch-menu, .host-profile-dock .host-profile-touch-menu { position: fixed; top: auto; left: 0; right: 0; bottom: 0; min-width: 0; padding: 16px 12px calc(16px + env(safe-area-inset-bottom)); border-radius: 22px 22px 0 0; box-shadow: 0 -12px 40px rgba(0,0,0,.25); animation: hp-sheet-in var(--motion-standard) var(--ease-out) both; }
    .host-profile-touch-title { display: block; }
    .host-profile-touch-option { padding: 12px 10px; font-size: 0.9375rem; }
    .host-profile-review-score { border-right: 0; border-bottom: 1px solid var(--host-profile-border); padding: 0 0 16px; width: 100%; }
  }

  @media (prefers-reduced-motion: reduce) {
    .host-profile-hero-photo, .host-profile-identity, .host-profile-figures, .host-profile-dock-bar, .host-profile-touch-menu { animation: none; }
    .host-profile-skeleton-avatar, .host-profile-skeleton-line, .host-profile-skeleton-figure, .host-profile-skeleton-card { animation: none; }
    .host-profile-message, .host-profile-more-reviews, .host-profile-sign-in-option, .host-profile-banner-actions button { transition: none; }
    .host-profile-message:active, .host-profile-more-reviews:active, .host-profile-sign-in-option:active, .host-profile-banner-actions button:active { transform: none; }
    .host-profile-sign-in-overlay, .host-profile-sign-in-overlay.is-closing, .host-profile-sign-in-modal, .host-profile-sign-in-overlay.is-closing .host-profile-sign-in-modal { animation-duration: 1ms; }
  }
`;
