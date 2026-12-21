// Client Home upgrade: fast in-app links, the shared phone bar, no dead
// buttons, small errors as a toast, search by name, the shared category
// control, a closable ⋮ menu, and the brand font from the shell.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');
const page = read('pages', 'client-home.tsx');
const css = read('pages', 'ClientHome.module.css');

test('in-app links switch page without reloading the app', () => {
  // Only external links (social, legal pages in a new tab) stay plain anchors.
  const anchors = page.match(/<a\b[^>]*href=\{?["'`][^"'`]*/g) || [];
  for (const anchor of anchors) {
    assert.match(anchor, /href="(https?:|\/privacy|\/terms|\/support)|href=\{SOCIAL_LINKS/, `plain anchor: ${anchor}`);
  }
  for (const href of ['/booking?listing=', '/property-news"']) {
    assert.match(page, new RegExp(`<Link[^>]*href=\\{?[\`"]${href.replace(/[?]/g, '\\?')}`), href);
  }
  // Stories open at their short address.
  assert.match(page, /<Link href=\{newsHref\(news\)\}/);
  // A search opens on the side's own page, the words kept.
  assert.match(page, /<Link className=\{styles\.marketplaceSwitch\} href=\{marketplaceHref\(category, \[\], \{ q: term \}, side\)\}>\{`Browse \$\{sideLabel\} →`\}<\/Link>/);
  // "View on Map" opens the map card over the page, without leaving it.
  assert.match(page, /<MapLink target=\{\{ kind: 'listing', id: listing\.id \}\} className=\{styles\.mapLink\}>View on Map<\/MapLink>/);
});

test('phones open the sidebar from the menu button; no dead buttons', () => {
  assert.match(page, /<MenuButton className=\{styles\.mobileMenu\}>/);
  assert.doesNotMatch(page, /styles\.bottomBar|Inbox<\/|coming soon/);
  assert.doesNotMatch(css, /\.bottomBar/);
  assert.match(page, /<Link className=\{styles\.viewAllNews\} href="\/property-news">View all news →<\/Link>/);
  assert.doesNotMatch(page, /href="#"/, 'no links that go nowhere');
});

test('small failures are a toast; Retry stays for the feed itself', () => {
  assert.match(page, /showToast\('That like could not be saved\. Please try again\.'\)/);
  assert.match(page, /showToast\('That listing could not be saved\. Please try again\.'\)/);
  assert.match(page, /showToast\("We couldn't open the chat\. Please try again\."\)/);
  assert.doesNotMatch(page, /setError\(`Couldn't start that chat/);
});

test('search finds names and areas (safely), and @usernames', () => {
  assert.match(page, /const safeTerm = searchTerm\(term\.replace\(\/\^@\/, ''\)\);/);
  assert.match(page, /\.or\(`title\.ilike\.%\$\{safeTerm\}%,location_text\.ilike\.%\$\{safeTerm\}%`\)/);
  assert.match(page, /<SearchBox id="home-search" className=\{styles\.search\}/, 'the Marketplace search box (test/home-search.test.js)');
});

test('categories use the shared picture tiles; the ⋮ menu closes outside or on Escape', () => {
  // The Marketplace's row (components/marketplace/CategoryStrip), with the side's categories.
  assert.match(page, /<HomeCategoryRow side=\{side\} active=\{category\} onPick=\{setCategory\}/);
  assert.doesNotMatch(page, /SegmentedTabs/);
  assert.match(page, /document\.addEventListener\('pointerdown', onPointer\)/);
  assert.match(page, /if \(event\.key !== 'Escape'\) return;/);
  assert.match(css, /\.menuDropdown \{[^}]*animation: menuIn/);
});

test('the shell loads the logo font once; pages need not', () => {
  assert.doesNotMatch(page, /fonts\.googleapis/);
  const shell = read('components', 'shell', 'AppShell.tsx');
  assert.match(shell, /<BrandFont \/>/);
  assert.match(shell, /import BrandFont from '\.\.\/BrandFont';/);
  // One href under one set of <Head> keys for the whole app, so a client-side
  // navigation never removes and re-adds the font stylesheet.
  assert.match(read('components', 'BrandFont.tsx'), /<link rel="stylesheet" href=\{BRAND_FONT_HREF\} key="brand-font" \/>/);
  assert.match(read('lib', 'brandFont.ts'), /family=Fraunces/);
});
