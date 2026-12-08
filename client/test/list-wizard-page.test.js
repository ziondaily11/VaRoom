'use strict';

// The listing wizard page (pages/list.tsx) and its dialogs. The components
// are rendered; what lives only in the page's event handlers (the order of
// the publish and pay flows) keeps a minimal source check, since those
// handlers close over React state. Their logic is tested in
// list-wizard-flows.test.js (reviewActions, fetchListingEntitlement,
// uploadPendingMedia) and pricing-page.test.js (startListingTierCheckout).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { loadTs } = require('./helpers/loadTs');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const root = path.join(__dirname, '..');

/** Loads a .tsx component (and its relative .ts/.tsx imports) for server rendering. */
function loadTsx(entry) {
  const cache = new Map();
  const load = (file) => {
    if (cache.has(file)) return cache.get(file).exports;
    const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      fileName: file,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.React, esModuleInterop: true },
    }).outputText;
    const module = { exports: {} };
    cache.set(file, module);
    const localRequire = (specifier) => {
      if (!specifier.startsWith('.')) return require(specifier);
      const resolved = path.resolve(path.dirname(file), specifier);
      const found = ['.ts', '.tsx', ''].map((extension) => resolved + extension).find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
      return load(found);
    };
    new Function('module', 'exports', 'require', output)(module, module.exports, localRequire);
    return module.exports;
  };
  return load(path.join(root, entry));
}

const { LeaveDialog } = loadTsx('components/listWizard/LeaveDialog.tsx');
const { OfficeShopTypeChoice } = loadTsx('components/listWizard/WizardFields.tsx');
const { ListingTierChoice } = loadTsx('components/listWizard/ListingTierChoice.tsx');
const pricingCards = loadTsx('lib/billing/pricing.ts');
const { PRICING_STYLES } = loadTsx('components/pricing/pricingStyles.ts');

const noop = () => {};
const leave = (props) => renderToStaticMarkup(React.createElement(LeaveDialog, {
  open: true, stage: 'choose', canDiscard: true, busy: null, onStay: noop, onSave: noop, onDiscard: noop, onConfirmDiscard: noop, onCancelDiscard: noop, ...props,
}));
const actions = (html) => [...html.matchAll(/data-leave-action="([^"]+)"( hidden="")?/g)].map((match) => match[1] + (match[2] ? ' (hidden)' : ''));

test('leaving asks to keep editing, save as a draft or discard; discarding needs its own confirmation', () => {
  const choose = leave();
  assert.match(choose, /<h2 id="listing-leave-title">Leave this listing\?<\/h2>/);
  assert.match(choose, /Save your progress as a draft, or discard your changes\./);
  assert.deepEqual(actions(choose), ['stay', 'save', 'discard']);

  const confirm = leave({ stage: 'confirm' });
  assert.match(confirm, /Discard this unpublished listing\? This cannot be undone\./);
  assert.deepEqual(actions(confirm), ['cancel-discard', 'confirm-discard']);
  assert.match(leave({ stage: 'confirm', busy: 'discard' }), /disabled="">Discarding…<\/button>/);

  assert.deepEqual(actions(leave({ canDiscard: false })), ['stay', 'save', 'discard (hidden)'], 'a paid listing cannot be discarded');
  assert.match(leave({ busy: 'save' }), /disabled="">Saving draft…<\/button>/);
});

test('the office/shop choice marks only the chosen kind as selected', () => {
  const render = (category) => renderToStaticMarkup(React.createElement(OfficeShopTypeChoice, { category, onChoose: noop }));
  const selected = (html) => [...html.matchAll(/data-office-shop-type="(\w+)" class="selected"/g)].map((match) => match[1]);
  assert.deepEqual(selected(render('shop')), ['shop']);
  assert.deepEqual(selected(render('office')), ['office']);
  assert.deepEqual(selected(render('airbnb')), []);
  const styles = fs.readFileSync(path.join(root, 'components', 'listWizard', 'listWizardStyles.ts'), 'utf8');
  assert.match(styles, /\(\.office-shop-type button, \.hotel-offer-option, \.property-purpose-option, \.sale-mode-option\)\.selected\{ border-color:var\(--red\); background:var\(--red-tint\); \}/);
  assert.match(styles, /\.submit-row \[hidden\]\{ display:none !important; \}/);
});

test('the plan choice is the pricing page over the step card: no eyebrow or Pricing headline, the same cards, a way back home', () => {
  const html = renderToStaticMarkup(React.createElement(ListingTierChoice, { cards: pricingCards.LISTING_TIER_CARDS, onChoose: noop }));
  assert.match(html, /role="dialog" aria-modal="true" aria-labelledby="tier-choice-title"/);
  assert.match(html, /<div class="pricing-page"><div class="pricing-bg" aria-hidden="true"><\/div><div class="pricing-wrap">/);
  assert.doesNotMatch(html, /class="eyebrow"|class="pricing-title"|Host plans/);
  assert.match(html, /<h2 class="tier-choice-title" id="tier-choice-title">Choose your listing plan<\/h2>/);
  assert.match(html, /It stays live for 30 days from when you publish it\./);
  assert.match(html, /class="plans plans--two"/, 'two plans sit centred like /pricing');
  assert.deepEqual([...html.matchAll(/class="plan-name" id="[\w-]+">(\w+)</g)].map((match) => match[1]), ['Silver', 'Gold']);
  assert.deepEqual([...html.matchAll(/<span class="amt">([\d,]+)<\/span> <span class="per">\/listing<\/span>/g)].map((match) => match[1]), ['1,000', '2,000']);
  assert.match(html, /<article class="plan plan--featured" data-plan="gold"/, 'Gold is the highlighted plan');
  assert.match(html, /class="plan-cta plan-cta--primary"[^>]*>Choose Gold<\/button>/);
  assert.match(html, /href="\/host-home"[^>]*>Not now, back to Home<\/a>/);
  // Silver and Gold are literal: the part above the divider is a silver or gold gradient, edge to edge.
  assert.equal((html.match(/<div class="plan-head"><p class="plan-price">[\s\S]*?<p class="plan-desc">[^<]*<\/p><\/div><hr class="plan-divider"\/>/g) || []).length, 2);
  assert.match(PRICING_STYLES, /\.plan\[data-plan="silver"\] \.plan-head\{ background:linear-gradient\(115deg, #fdfdfd/);
  assert.match(PRICING_STYLES, /\.plan\[data-plan="gold"\] \.plan-head\{ color:#241a03; background:linear-gradient\(115deg, #fff4c4/);
  assert.match(PRICING_STYLES, /\.plan-head\{\s*margin:calc\(-1 \* var\(--plan-pad-t\)\) calc\(-1 \* var\(--plan-pad-x\)\) 0;/);

  // Airbnb, Hotel, Venue: the niche's monthly plans, priced per month.
  const hotel = renderToStaticMarkup(React.createElement(ListingTierChoice, { cards: pricingCards.NICHE_PLAN_CARDS.hotel, onChoose: noop }));
  assert.match(hotel, /<h2 class="tier-choice-title" id="tier-choice-title">Choose your plan<\/h2>/);
  assert.match(hotel, /Your listings stay online while your plan is paid\./);
  assert.match(hotel, /class="plans plans--four"/);
  assert.deepEqual([...hotel.matchAll(/class="plan-name" id="[\w-]+">([\w ]+)</g)].map((match) => match[1]), ['Dining', 'Boutique', 'Hotel', 'Hotel Plus']);
  assert.equal((hotel.match(/\/month</g) || []).length, 4);

  // Bring back online (a listing's ⋮ menu): its own words, over the whole page, and Not now closes it.
  const renew = renderToStaticMarkup(React.createElement(ListingTierChoice, { cards: pricingCards.LISTING_TIER_CARDS, onChoose: noop, onClose: noop, title: 'Bring it back online', sub: 'Pay again.' }));
  assert.match(renew, /<div class="tier-choice-overlay is-screen" role="dialog"/);
  assert.match(renew, /<h2 class="tier-choice-title" id="tier-choice-title">Bring it back online<\/h2><p class="tier-choice-sub" id="tier-choice-sub">Pay again\.<\/p>/);
  assert.match(renew, /<button type="button" class="tier-choice-back">Not now<\/button>/);
  assert.doesNotMatch(renew, /href="\/host-home"/);

  // The pricing page's own cards and styles, so the two never drift apart.
  const source = fs.readFileSync(path.join(root, 'components', 'listWizard', 'ListingTierChoice.tsx'), 'utf8');
  assert.match(source, /import \{ PlanCards \} from '\.\.\/pricing\/PlanCards'/);
  assert.match(source, /__html: PRICING_STYLES/);
  assert.match(fs.readFileSync(path.join(root, 'pages', 'pricing.tsx'), 'utf8'), /<PlanCards cards=\{shown\}/);
});

const { CheckoutWindow, CHECKOUT_STYLES } = loadTsx('components/billing/CheckoutWindow.tsx');
const gold = { name: 'Gold listing', priceKes: 2000, per: '/listing', lines: ['One listing live for 30 days', 'Eligible for the landing page; featuring is not guaranteed'] };
const checkout = (props) => renderToStaticMarkup(React.createElement(CheckoutWindow, {
  open: true, item: gold, allowMpesa: true, paidText: 'Ready.', start: async () => ({}), confirm: async () => 'pending', onPaid: noop, onClose: noop, ...props,
}));
const text = (html) => html.replace(/<!-- -->/g, '');

test('the checkout window: VaRoom summary and M-Pesa first, Card second, never a Paystack page', () => {
  const html = text(checkout());
  assert.match(html, /role="dialog" aria-modal="true" aria-labelledby="vr-checkout-title"/);
  assert.match(html, /<span class="va">Va<\/span>Room checkout/);
  assert.match(html, /Gold listing/);
  assert.match(html, /<h2 id="vr-checkout-title">Pay KSh 2,000<\/h2>/);
  // Each method shows its logo (decorative) before its name.
  assert.deepEqual([...html.matchAll(/role="tab" aria-selected="(true|false)"[^>]*><svg class="vr-pay-mark"[^>]*aria-hidden="true"[\s\S]*?<\/svg>([\w-]+)</g)].map((match) => [match[2], match[1]]), [['M-Pesa', 'true'], ['Card', 'false']]);
  assert.match(html, /<path fill="#39b54a"/, 'the M-Pesa logo is drawn in its green');
  assert.match(html, /<circle cx="10" cy="10" r="10" fill="#EB001B"><\/circle><circle cx="22" cy="10" r="10" fill="#F79E1B">/, 'the card tab shows the Mastercard circles');
  assert.match(html, /<label for="vr-checkout-phone">M-Pesa number<\/label>/);
  assert.match(html, /type="tel"[^>]*placeholder="0712 345 678"/);
  assert.match(html, /You&#x27;ll get a prompt on your phone to enter your M-Pesa PIN\./);
  assert.match(html, />Pay KSh 2,000 with M-Pesa<\/button>/);
  assert.match(html, /Payments are processed securely by Paystack\./);
  assert.doesNotMatch(html, /iframe|checkout\.paystack\.com/);
  assert.equal(checkout({ open: false }), '');

  const plan = text(checkout({ allowMpesa: false, item: { ...gold, name: 'Pro plan', per: '/month' } }));
  assert.doesNotMatch(plan, /role="tablist"|M-Pesa number/, 'monthly plans renew on cards only');
  assert.match(plan, />Pay KSh 2,000 by card<\/button>/);
  assert.match(plan, /A secure Paystack card window opens on top of this one\. You stay on VaRoom\./);
});

test('the checkout window is dark like the auth panel, above the page, full screen on phones; the server confirms every payment', () => {
  assert.match(CHECKOUT_STYLES, /\.vr-checkout\{ position:fixed; inset:0; z-index:9000;/);
  assert.match(CHECKOUT_STYLES, /backdrop-filter:blur\(10px\)/);
  assert.match(CHECKOUT_STYLES, /\.vr-checkout-card\{[^}]*grid-template-columns:minmax\(0,1fr\) minmax\(0,1fr\)/);
  assert.match(CHECKOUT_STYLES, /@media \(max-width:760px\)\{[\s\S]*\.vr-checkout-card\{ grid-template-columns:minmax\(0,1fr\);[^}]*min-height:100dvh/);
  const source = fs.readFileSync(path.join(root, 'components', 'billing', 'CheckoutWindow.tsx'), 'utf8');
  // M-Pesa: the window waits for the server, which verifies with Paystack, through the 180 s PIN window and a grace period.
  assert.match(source, /await confirm\(started\.reference, elapsed < MPESA_WINDOW_MS \+ MPESA_GRACE_MS\)/);
  assert.match(source, /if \(state === 'paid'\) \{ finish\(mine, started\.reference\); return; \}/);
  // Card: Paystack's popup; a popup "success" is confirmed by the server before anything unlocks.
  assert.match(source, /if \(result\.outcome === 'success'\) \{ await confirmCard\(mine, started\.reference\); return; \}/);
  // A blocked popup offers Paystack's own page, after the caller saves what it needs.
  assert.match(source, /try \{ await onFallback\?\.\(\); \}[\s\S]*window\.location\.assign\(fallbackUrl\)/);
  assert.match(source, /createPortal\(layer, document\.body\)/);
});

test('a blocked Paystack card window never traps the host (privacy settings, ad blockers)', () => {
  const source = fs.readFileSync(path.join(root, 'components', 'billing', 'CheckoutWindow.tsx'), 'utf8');
  const card = source.slice(source.indexOf('const payCard = async'), source.indexOf('const leaveForPaystack'));
  // Paystack's own page is offered from the moment its card window is asked for, not only after an error.
  const opening = card.slice(card.indexOf("setStage('card');"), card.indexOf('await payByCard('));
  assert.match(opening, /setFallbackUrl\(started\.authorizationUrl\);/);
  // No sign of the card window within 8 s: say so (it may be blocked) instead of waiting for ever.
  assert.match(source, /const POPUP_SHOW_MS = 8000;/);
  assert.match(card, /if \(!shown && attempt\.current === mine\) setError\(BLOCKED_TEXT\);/);
  assert.match(source, /A browser privacy setting or an ad blocker may be stopping it\. Open Paystack in this tab instead/);
  // Every browser may load Paystack: its card script and the API it calls are allowed by the site's CSP.
  const csp = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8')).headers
    .flatMap((rule) => rule.headers).find((header) => header.key === 'Content-Security-Policy').value;
  assert.match(csp, /script-src [^;]*https:\/\/js\.paystack\.co/);
  assert.match(csp, /connect-src [^;]*https:\/\/\*\.paystack\.co/);
  assert.match(csp, /frame-src [^;]*https:\/\/\*\.paystack\.com/);
  // Close always works; the window never disables it.
  assert.match(source, /const close = useCallback\(\(\) => \{ attempt\.current \+= 1; onClose\(\); \}, \[onClose\]\);/);
  assert.doesNotMatch(source, /aria-label="Close"[^>]*disabled/);
  const popup = fs.readFileSync(path.join(root, 'lib', 'billing', 'paystackPopup.ts'), 'utf8');
  assert.match(popup, /resumeTransaction\(accessCode, \{\s*onLoad,/, 'Paystack tells us when its window has actually shown');
});

const { ReviewHero } = loadTsx('components/listWizard/ReviewStep.tsx');

test('the review carousel never flickers while it slides, and stays in range when photos are removed', () => {
  // Checked in a real browser too (clicks, keys, swipes, removing photos): each move changes the photo once.
  const source = fs.readFileSync(path.join(root, 'components', 'listWizard', 'ReviewStep.tsx'), 'utf8');
  // Positions passed during its own slide are ignored until it lands.
  assert.match(source, /if \(slidingTo\.current !== null\) \{ if \(showing === slidingTo\.current\) stopSliding\(\); return; \}/);
  assert.match(source, /slideTimer\.current = setTimeout\(stopSliding, 1000\);/, 'a slide that never lands cannot freeze the count');
  assert.match(source, /onPointerDown=\{stopSliding\}\s*onWheel=\{stopSliding\}/, 'the host swiping takes over');
  // Neighbours slide; wrap-arounds and far dots jump straight there.
  assert.match(source, /const slide = Math\.abs\(next - shown\) === 1;[\s\S]*behavior: slide \? 'smooth' : 'auto'/);
  // Removing photos past the one showing moves the remembered position to the last photo.
  assert.match(source, /if \(index > count - 1\) \{ onIndex\(count - 1\); return; \}/);
  assert.match(source, /<ReviewGallery media=\{media\} index=\{index\} onIndex=\{onIndex\} \/>/, 'the carousel sees the real position, not a trimmed copy');
});

test('the review carousel shows every chosen photo and video, with arrows, dots and a count', () => {
  const media = [{ url: 'blob:a', video: false }, { url: 'blob:b', video: true }, { url: 'blob:c', video: false }];
  const html = text(renderToStaticMarkup(React.createElement(ReviewHero, { media, index: 1, onIndex: noop })));
  assert.match(html, /aria-roledescription="carousel"/);
  assert.equal((html.match(/class="review-gallery-slide"/g) || []).length, 3);
  assert.match(html, /<img src="blob:a" alt="Listing cover photo"\/>/);
  assert.match(html, /<video src="blob:b" muted="" playsinline="" controls="">/i);
  assert.match(html, /class="review-gallery-count" aria-live="polite">2 \/ 3<\/span>/);
  assert.equal((html.match(/class="review-gallery-dot( active)?"/g) || []).length, 3);
  assert.match(html, /class="review-gallery-dot active" aria-label="Show photo 2" aria-current="true"/);
  assert.match(html, /aria-label="Previous photo"[\s\S]*aria-label="Next photo"/);

  const single = renderToStaticMarkup(React.createElement(ReviewHero, { media: media.slice(0, 1), index: 0, onIndex: noop }));
  assert.doesNotMatch(single, /review-gallery-arrow|review-gallery-count/, 'one photo needs no controls');
  const none = renderToStaticMarkup(React.createElement(ReviewHero, { media: [], index: 0, onIndex: noop }));
  assert.match(none, /step-5\.jpg/, 'no media keeps the step picture');

  const styles = fs.readFileSync(path.join(root, 'components', 'listWizard', 'listWizardStyles.ts'), 'utf8');
  const wide = styles.slice(0, styles.indexOf('@media (max-width:900px)'));
  assert.match(wide, /#listing-page \.review-gallery\{ position:absolute; inset:0;/, 'on every screen size, not phones only');
  const listPage = fs.readFileSync(path.join(root, 'pages', 'list.tsx'), 'utf8');
  assert.match(listPage, /cover=\{reviewMedia\[Math\.min\(reviewIndex, reviewMedia\.length - 1\)\] \|\| null\}/, 'the review card thumbnail follows the carousel');
});

// ---------- The page's handlers (minimal source checks) ----------

const page = fs.readFileSync(path.join(root, 'pages', 'list.tsx'), 'utf8');
const between = (start, end) => {
  const from = page.indexOf(start);
  assert.ok(from >= 0, `${start} is in list.tsx`);
  return page.slice(from, page.indexOf(end, from));
};
const tierPayment = between('// ---------- Silver / Gold, or a monthly plan ----------', '// ---------- Publish');
const publishFlow = between('const publish = async', '// ---------- Review');

test('the review has only Publish; Pay to list and Go Pro are gone', () => {
  assert.match(page, /<button type="submit" className="submit-btn" id="submit-btn" hidden=\{submitHidden\}/);
  assert.match(page, /= reviewActions\(paymentNeeded, flags\.entitlementChecked\)/);
  assert.match(page, /id="listing-entitlement-note" hidden=\{!entitlementNote\}>\s*\{entitlementNote \? 'Unable to confirm your listing allowance\. Refresh this page to try again before publishing or paying\.' : ''\}/);
  assert.match(page, /editMode \? 'Save changes' : 'Publish Listing'/);
  assert.doesNotMatch(page, /pay-to-list-btn|go-pro-btn|payToList|goPro|\/pricing\?niche=/);
});

test('the Silver / Gold choice covers the showing step until a paid listing is there to use', () => {
  assert.match(page, /const tierChoice = showTierChoice && !flags\.publishBlocked && choiceCards\.length\s*\? \(\s*<ListingTierChoice /);
  for (let step = 1; step <= 6; step += 1) assert.ok(page.includes(`<StepFrame step={${step}} active={step === ${step}} overlay={overlayFor(${step})}`), `step ${step}`);
  assert.match(page, /hasListingCredit: hasListingCredit\(flags\)/, 'a paid listing counts as covered');
  assert.match(page, /'Choose Silver or Gold before publishing this listing\.'/);
  assert.match(page, /state\.flags\.planLimit \? 'Upgrade your plan, or pause a listing, before publishing this one\.' : 'Choose a plan before publishing this listing\.'/);
  // Silver / Gold for Property and Shops & Offices; the niche's monthly plans otherwise.
  // At a plan's listing cap: that plan and the ones above it, which for Property and
  // Shops & Offices are the Agent and Enterprise packages.
  assert.match(page, /const packageUpgrades = isPaidNiche\(category\) && flags\.planLimit \? upgradeCards\(packageCardsFor\(category\), flags\.planLimit\.planId\) : \[\];/);
  assert.match(page, /const choiceCards = packageUpgrades\.length \? packageUpgrades\s*: isPaidNiche\(category\) \? LISTING_TIER_CARDS\s*: flags\.planLimit \? upgradeCards\(NICHE_PLAN_CARDS\[category\] \|\| \[\], flags\.planLimit\.planId\) : \(NICHE_PLAN_CARDS\[category\] \|\| \[\]\);/);
});

test('paying for Silver / Gold happens in the VaRoom window over the wizard; the draft carries on', () => {
  assert.match(page, /<ListingTierChoice cards=\{choiceCards\} limit=\{packageUpgrades\.length \|\| isPlanNiche\(category\) \? flags\.planLimit : null\} onChoose=\{chooseCard\}/);
  assert.match(page, /if \(card\.quoted\) void router\.push\(ENTERPRISE_HELP\); else setCheckoutCard\(card\);/, 'Enterprise is invoiced, so it never opens a checkout');
  // M-Pesa for Silver / Gold; monthly plans renew on cards only.
  assert.match(page, /<CheckoutWindow open allowMpesa=\{Boolean\(checkoutCard\.perListing\)\}/);
  assert.match(tierPayment, /if \(!checkoutCard\.perListing\) return startCheckout\(accessToken, checkoutCard\.id\);/);
  assert.match(tierPayment, /setFlags\(\(previous\) => \(\{ \.\.\.previous, hasActiveNichePlan: true, planLimit: null \}\)\);/, 'a confirmed plan (or upgrade) unlocks publishing in place');
  assert.match(tierPayment, /startListingTierCheckout\(accessToken, checkoutCard\.id as ListingTier, payment, \{ draft: !editMode && current \? current\.draftId : null, edit: editMode \? editListingId : null \}\)/);
  assert.match(tierPayment, /return checkListingPayment\(accessToken, reference, \{ waitingForPin \}\)/);
  assert.match(tierPayment, /listingCredits: \{ \.\.\.previous\.listingCredits, \[tier\]: previous\.listingCredits\[tier\] \+ 1 \}/, 'the confirmed payment unlocks the wizard in place');
  // Only Paystack's own page (the fallback) leaves: the draft save finishes and autosave stops first.
  assert.ok(tierPayment.indexOf('await current.settled()') < tierPayment.indexOf('current.checkoutHandoff = true'));
  assert.doesNotMatch(page, /window\.location\.assign/, 'the wizard never leaves for Paystack by itself');
  assert.doesNotMatch(tierPayment, /requestSubmit|saveListing\(|uploadListing/);
});

test('the listing shell is created by Save as draft and by the first picked file, and nowhere else', () => {
  assert.equal((page.match(/\.ensureShell\(/g) || []).length, 2);
  // Picked photos belong to a listing, so picking one creates this draft's
  // shell: the same shell Save as draft and checkout use.
  assert.match(page, /const listingId = await current\.ensureShell\(accessToken, \(\) => shellPayload\(state\.category, state\.form\), isPaidNiche\(state\.category\)\);\s*store\.startPhotos\(files\.filter\(\(file\) => !isVideoFile\(file\)\), listingId\);\s*store\.startVideos\(files\.filter\(isVideoFile\), listingId\);/);
  assert.match(page, /const listingId = await current\.ensureShell\(accessToken, \(\) => shellPayload\(latest\.current\.category, latest\.current\.form\), isPaidNiche\(latest\.current\.category\)\);\s*await persistSelectedDocuments\(listingId\);/);
  // Only Property and Shops & Offices wait for payment; the server refuses a
  // payment draft for the other niches.
  const api = fs.readFileSync(path.join(root, 'lib', 'listWizard', 'api.ts'), 'utf8');
  assert.match(api, /export async function createListingShell\(token: string, payload: Json, paymentDraft: boolean\)/);
  assert.match(api, /payment_draft: paymentDraft/);
});

test('publishing reuses the listing a failed attempt made and stops before activation when media failed', () => {
  assert.match(publishFlow, /const existingId = editMode \? editListingId : current \? current\.listingId : null/);
  assert.match(publishFlow, /saveListing\(accessToken, existingId, listingPayload\(cat, stateForm, !existingId\)\)/);
  const failed = publishFlow.indexOf('if (mediaUploadBlocksPublish(editMode, files.length, failedCount))');
  const activation = publishFlow.indexOf('if (shouldActivate(', failed);
  assert.ok(failed >= 0 && activation > failed);
  const branch = publishFlow.slice(failed, activation);
  assert.match(branch, /Media upload failed, so the listing was not published\. Your private draft and uploaded media are preserved/);
  assert.match(branch, /return;/);
  assert.doesNotMatch(branch, /activateListing/);
  assert.doesNotMatch(publishFlow, /from\(['"]listing_booking_details['"]\)\.insert/, 'booking details go through the API');
  assert.match(publishFlow, /await draftCache\.clearForHost\(userId\)/);
  assert.match(publishFlow, /await current\.clearCheckoutState\(listingId\)/);
});

test('discarding removes the checkout copy, and nothing uses window.confirm or reopens a paid listing in edit mode', () => {
  assert.match(between('const discardAndLeave = async', '// ---------- Pay to list'), /if \(current\.listingId\) await current\.clearCheckoutState\(current\.listingId\)/);
  assert.doesNotMatch(page, /window\.confirm\(/);
  assert.doesNotMatch(page, /\/list\?edit=/);
});

test('wizard look: the app sidebar, one progress arc, messages in the page, scoped styles, motion', () => {
  const page = fs.readFileSync(path.join(root, 'pages', 'list.tsx'), 'utf8');
  assert.equal(fs.existsSync(path.join(root, 'components', 'listWizard', 'WizardChrome.tsx')), false, 'the wizard no longer draws its own sidebar');
  assert.doesNotMatch(page, /WizardSidebar|WizardTopNav|correction-step|step-tracker|progress-ring/, 'one progress arc instead of three');
  assert.match(page, /<WizardProgress step=\{step\} furthest=\{form\.furthestStep\} saveStatus=\{saveStatus\} onGo=\{jumpTo\} \/>/);
  assert.doesNotMatch(page, /window\.alert|reportValidity\(\)/, 'no browser pop-ups');
  assert.match(page, /report\(step, field, invalidMessage\(field\)\)/);
  assert.match(page, /field\.setAttribute\('aria-invalid', 'true'\)/);
  assert.match(page, /document\.addEventListener\('click', onClick, true\)/, 'Home in the app sidebar still asks to save or discard');
  assert.match(page, /'a\[href="\/host-home"\], a\[href\^="\/host-home\?"\], \[data-nav="home"\], \[data-nav="my-listings"\]'/);
  const frame = fs.readFileSync(path.join(root, 'components', 'listWizard', 'StepFrame.tsx'), 'utf8');
  assert.match(frame, /export const STEP_LABELS = \['Basics', 'Location', 'The space', 'Photos', 'Price & terms', 'Review'\] as const;/);
  assert.match(frame, /<StepAlert text=\{alert\} \/>/, 'the reason sits above Continue');
  const styles = fs.readFileSync(path.join(root, 'components', 'listWizard', 'listWizardStyles.ts'), 'utf8');
  for (const global of [/\n\s*\*\{/, /\n\s*body\{/, /\n\s*:root\{/, /\n\s*label\{/, /\n\s*input, textarea, select\{/, /\n\s*header\{/]) assert.doesNotMatch(styles, global, `no page-wide rule ${global}`);
  assert.match(styles, /#listing-page\.nav-forward \.step-frame\.active \.step-panel > :not\(\.panel-actions\)\{ animation:lw-from-right/);
  assert.match(styles, /#listing-page\.nav-back \.step-frame\.active \.step-panel > :not\(\.panel-actions\)\{ animation:lw-from-left/);
  assert.match(styles, /\.step-panel\{ position:relative; min-width:0; min-height:0; overflow-y:auto;/, 'the form scrolls in its own column, buttons kept in view');
  assert.match(styles, /\.panel-actions\{ position:fixed; z-index:20; left:0; right:0; bottom:0;/, 'on phones the buttons sit at the bottom of the screen');
  // Desktop: one split, not a card inside a page. The step adds no box of its
  // own, so its form and its photo are the shell's own columns.
  assert.match(styles, /#listing-page\{ min-height:100vh; min-height:100dvh; background:var\(--page\); padding:0; \}/);
  assert.match(styles, /\.wizard-shell\{ position:relative; display:grid; grid-template-columns:minmax\(0,1\.15fr\) minmax\(0,\.85fr\);/);
  assert.match(styles, /\.step-frame\.active\{ display:contents; \}/);
  assert.match(styles, /\.step-photo\{ position:relative; grid-column:2; grid-row:1 \/ span 2;/, 'the photo reaches the top and bottom of the window');
  assert.doesNotMatch(styles, /border-radius:24px/, 'no card around the wizard on desktop');
  // The progress arc, and scrollbars that are a hairline and hide themselves.
  assert.match(styles, /\.wz-arc-seg\{[^}]*transition:stroke var\(--motion-standard,250ms\) var\(--ease-in-out/);
  assert.doesNotMatch(styles, /wz-progress-fill|wz-progress-seg/, 'the segmented bar is gone');
  assert.match(styles, /scrollbar-width:thin; scrollbar-color:transparent transparent;/);
  assert.match(styles, /::-webkit-scrollbar, \.listing-leave-dialog::-webkit-scrollbar\{ width:3px; height:3px; \}/);
  const frameSource = fs.readFileSync(path.join(root, 'components', 'listWizard', 'StepFrame.tsx'), 'utf8');
  assert.match(frameSource, /<div className="wz-arc" role="group"/);
  assert.match(frameSource, /<svg viewBox="0 0 100 56" focusable="false">/);
  assert.match(frameSource, /onClick=\{\(\) => go\(target, reached\)\}/, 'a step already reached still opens from the arc');
  assert.match(styles, /@media \(prefers-reduced-motion:reduce\)\{[\s\S]*animation-duration:1ms !important/);
  const copy = fs.readFileSync(path.join(root, 'lib', 'listWizard', 'copy.ts'), 'utf8');
  assert.doesNotMatch(copy, /aboutEyebrow|Turn Your Space Into an Opportunity/);
});

test('the progress arc: one segment per step, the count inside it, a reached step opens from it', () => {
  const frame = loadTs(path.join(root, 'components', 'listWizard', 'StepFrame.tsx'), {
    mocks: { '../shell/MenuButton': { __esModule: true, default: () => null } },
  });
  const jumped = [];
  const markup = renderToStaticMarkup(React.createElement(frame.WizardProgress, {
    step: 2, furthest: 3, saveStatus: { message: 'Saved', state: 'saved' }, onGo: (step) => jumped.push(step),
  }));
  const segments = markup.match(/<path[^>]*class="wz-arc-seg[^"]*"[^>]*>/g) || [];
  assert.equal(segments.length, frame.STEP_LABELS.length, 'one segment per step');
  // Step 2 of 6, with steps 1 and 3 reached: 1 and 3 done, 2 current, 4-6 to come.
  assert.match(segments[0], /is-done/);
  assert.match(segments[1], /is-current/);
  assert.match(segments[2], /is-done/);
  assert.match(segments[3], /is-next/);
  // The arc is also the step nav: reached steps are focusable buttons, later ones are not.
  assert.match(segments[0], /role="button" tabindex="0"/);
  assert.match(segments[1], /tabindex="-1"[^>]*aria-current="step"/, 'the step the host is on is not a jump');
  assert.match(segments[3], /tabindex="-1"[^>]*aria-disabled="true"/);
  assert.match(segments[3], /aria-label="Step 4: Photos \(not reached yet\)"/);
  // Half a circle: the first segment starts at the left end, the last ends at the right.
  assert.match(segments[0], /d="M8\.06 47\.80A42 42 0 0 1 /, 'the arc starts on the left');
  assert.match(segments[5], /A42 42 0 0 1 91\.94 47\.80"/, 'and ends on the right');
  assert.match(markup, /<div class="wz-arc" role="group" aria-label="Step 2 of 6: Location">/);
  assert.match(markup, /<p class="wz-arc-count" aria-hidden="true">2<span>\/6<\/span><\/p>/, 'the count sits inside the arc');
  assert.match(markup, /<p class="wz-progress-label">Location<\/p>/);
  assert.match(markup, /<span class="listing-save-status" [^>]*data-state="saved">Saved<\/span>/);
  // Clicking a reached segment opens that step; an unreached one does nothing.
  const onGo = [];
  const arc = frame.WizardProgress({ step: 2, furthest: 3, saveStatus: { message: '', state: null }, onGo: (step) => onGo.push(step) });
  const segmentsOf = (node) => (Array.isArray(node) ? node.flatMap(segmentsOf)
    : !node || typeof node !== 'object' ? []
      : String(node.props?.className || '').startsWith('wz-arc-seg') ? [node] : segmentsOf(node.props?.children));
  const paths = segmentsOf(arc);
  assert.equal(paths.length, 6);
  paths[0].props.onClick();
  paths[4].props.onClick();
  paths[1].props.onClick();
  assert.deepEqual(onGo, [1], 'only a step already reached, and never the one in view');
});

test('six steps in a better order: the space before photos, price last; old drafts reopen on the same place', () => {
  const page = fs.readFileSync(path.join(root, 'pages', 'list.tsx'), 'utf8');
  const order = ['STEP 1 — About', 'STEP 2 — Location', 'STEP 3 — The space', 'STEP 4 — Photos', 'STEP 5 — Price & terms', 'STEP 6 — Review'].map((label) => page.indexOf(label));
  assert.ok(order.every((at, index) => at > 0 && (index === 0 || at > order[index - 1])), 'steps in order');
  assert.match(page, /id="location-neighbourhood" required/);
  assert.match(page, /id="location-city" required/);
  assert.doesNotMatch(page, /separated by a comma/, 'no comma rule: two boxes');
  const formState = loadTs(path.join(root, 'lib', 'listWizard', 'formState.ts'));
  assert.equal(formState.REVIEW_STEP, 6);
  assert.deepEqual({ ...formState.listingAreaParts({ 'location-text': 'Westlands, Nairobi' }) }, { neighbourhood: 'Westlands', city: 'Nairobi' }, 'older drafts fill both boxes');
  assert.deepEqual({ ...formState.listingAreaParts({ 'location-neighbourhood': 'West ', 'location-city': '' }) }, { neighbourhood: 'West ', city: '' }, 'typing keeps its spaces');
  assert.equal(formState.joinListingArea(' Karen ', 'Nairobi '), 'Karen, Nairobi');
  const drafts = loadTs(path.join(root, 'lib', 'listWizard', 'drafts.ts'));
  assert.deepEqual([1, 2, 3, 4, 5].map((step) => drafts.savedStep(step, undefined)), [1, 2, 4, 5, 6], 'five-step drafts: Photos 4, Pricing 5, Review 6');
  assert.deepEqual([3, 6, 9].map((step) => drafts.savedStep(step, drafts.STEP_VERSION)), [3, 6, 6]);
  const fields = fs.readFileSync(path.join(root, 'components', 'listWizard', 'WizardFields.tsx'), 'utf8');
  const space = fields.slice(fields.indexOf('export function SpaceFields'), fields.indexOf('export function BookingFields'));
  for (const id of ['size-or-type', 'max-guests', 'property-bedroom-type', 'property-bathrooms', 'property-units-available']) assert.ok(space.includes(`'${id}'`), `${id} is under "The space"`);
  const booking = fields.slice(fields.indexOf('export function BookingFields'));
  assert.ok(booking.indexOf('id="property-sale-section"') < booking.indexOf('id="short-stay-fields"'), 'the sale price follows the rent price');
});

test('office and shop: about 25 questions; amounts the server needs are required when they apply', () => {
  const office = fs.readFileSync(path.join(root, 'components', 'listWizard', 'OfficeShopFields.tsx'), 'utf8');
  for (const gone of ['os-power-note', 'os-internet-note', 'os-accessibility-note', 'os-ceiling-height', 'os-room-count', 'os-foot-traffic', 'os-nearby-anchors', 'os-lock-in', 'os-notice-period', 'os-renewal', 'os-payment-methods', 'os-rent-increases', 'os-add-charge', 'os-permitted-uses', 'os-subletting', 'os-documents-on-request']) {
    assert.ok(!office.includes(`'${gone}'`) && !office.includes(`"${gone}"`), `${gone} is no longer asked`);
  }
  assert.match(office, /required=\{conditions\.serviceAmountRequired\}/);
  assert.match(office, /required=\{conditions\.utilitiesAmountRequired\}/);
  assert.match(office, /required=\{conditions\.parkingAmountRequired\}/);
  assert.match(office, /card\.slot !== 'documents'/, 'floor plan and policy only');
  const os = loadTs(path.join(root, 'lib', 'listWizard', 'officeShop.ts'));
  const conditions = os.officeShopConditions({ 'os-service-charge': 'not_included', 'os-utilities': 'fixed_fee', 'os-parking-cost': 'paid', 'os-pricing-basis': 'per_desk' }, 'office');
  assert.equal(conditions.serviceAmountRequired, true);
  assert.equal(conditions.utilitiesAmountRequired, true);
  assert.equal(conditions.parkingAmountRequired, true);
  assert.equal(conditions.desksForPricing, true);
  // An older listing keeps answers the form no longer asks.
  const patch = os.hydrateOfficeShopDetails({ subtype: 'private_office', amenities: { power_note: '3-phase' }, lease: { lock_in: '12 months' } });
  const form = { fields: patch.fields, officeShopAmenitySelections: {}, officeShopPermittedUses: [], officeShopCharges: [] };
  const saved = os.collectOfficeShopDetails(form, 'office');
  assert.equal(saved.amenities.power_note, '3-phase');
  assert.equal(saved.lease.lock_in, '12 months');
});

test('at a plan\'s listing cap the choice becomes an upgrade: the host\'s plan marked current, the plans above it to pick', () => {
  const airbnb = pricingCards.NICHE_PLAN_CARDS.airbnb;
  const render = (planId, limit) => renderToStaticMarkup(React.createElement(ListingTierChoice, {
    cards: pricingCards.upgradeCards(airbnb, planId), limit: { planId, limit }, onChoose: noop,
  }));
  const starter = render('airbnb_starter', 2);
  assert.match(starter, /<h2 class="tier-choice-title" id="tier-choice-title">Upgrade to list more<\/h2>/);
  assert.match(starter, /Your Starter plan includes 2 listings online, and all are in use\. Upgrade for more, or pause a listing to publish this one\./);
  assert.deepEqual([...starter.matchAll(/class="plan-name" id="[\w-]+">(\w+)</g)].map((match) => match[1]), ['Starter', 'Pro', 'Business']);
  assert.match(starter, /data-plan="airbnb_starter"[\s\S]*?aria-current="true" disabled="">Current Plan<\/button>/);
  assert.match(starter, /Go Pro<\/button>[\s\S]*Choose Business<\/button>/);
  assert.match(starter, /href="\/host-home"[^>]*>Not now, back to Home<\/a>/);

  // From Pro: Pro and Business; the cheaper Starter is never offered.
  assert.deepEqual(pricingCards.upgradeCards(airbnb, 'airbnb_pro').map((card) => card.id), ['airbnb_pro', 'airbnb_business']);
  // An older plan the niche doesn't sell: every plan.
  assert.equal(pricingCards.upgradeCards(airbnb, 'growth').length, 3);

  // On the largest plan: nothing above it, so pausing a listing is the way.
  const business = render('airbnb_business', 15);
  assert.match(business, /Your Business plan includes 15 listings online, and all are in use\. Pause a listing to publish this one\./);
  assert.match(business, /class="plans plans--one"/);
  const styles = fs.readFileSync(path.join(root, 'components', 'pricing', 'pricingStyles.ts'), 'utf8');
  assert.match(styles, /\.pricing-page \.plans\.plans--one\{ grid-template-columns:calc\(\(100% - 3\.2em\) \/ 3\); justify-content:center; \}/, 'a single card sits centred');

  // Property and Shops & Offices: at an Agent or Enterprise package's cap, the packages above it.
  const agent = renderToStaticMarkup(React.createElement(ListingTierChoice, {
    cards: pricingCards.upgradeCards(pricingCards.packageCardsFor('property'), 'property_agent'), limit: { planId: 'property_agent', limit: 20 }, onChoose: noop,
  }));
  assert.match(agent, /Your Agent plan includes 20 listings online, and all are in use\. Upgrade for more, or pause a listing to publish this one\./);
  assert.deepEqual([...agent.matchAll(/class="plan-name" id="[\w-]+">([\w ]+)</g)].map((match) => match[1]), ['Agent', 'Agent Elite', 'Enterprise']);
  assert.match(agent, /data-plan="property_agent"[\s\S]*?aria-current="true" disabled="">Current Plan<\/button>/);
  assert.match(agent, /Talk to us<\/button>/, 'Enterprise asks the team instead of charging a card');
  assert.equal((agent.match(/\/month</g) || []).length, 3, 'a package is monthly, never per listing');

  // A host paying per listing is pointed at the packages, without leaving the wizard.
  const tiers = renderToStaticMarkup(React.createElement(ListingTierChoice, {
    cards: pricingCards.LISTING_TIER_CARDS, onChoose: noop,
    note: React.createElement('span', null, 'Listing many spaces?'),
  }));
  assert.match(tiers, /<p class="tier-choice-note"><span>Listing many spaces\?<\/span><\/p>/);
  assert.match(fs.readFileSync(path.join(root, 'components', 'listWizard', 'ListingTierChoice.tsx'), 'utf8'), /\.tier-choice-note a\{ font-weight:600;/);
});
