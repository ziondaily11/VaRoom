const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

// Stays and Properties (docs/marketplace/STAYS_AND_PROPERTIES_PLAN.md): which
// side a listing belongs to, which side a client's picks lean to, and which
// side opens when the link names none.

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');

function storage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
  };
}

const load = (localStorage = storage()) => loadTs(path.join(root, 'lib', 'marketplace', 'sides.ts'), { globals: { window: { localStorage } } });
const sides = load();
const { CATEGORY_LABELS } = loadTs(path.join(root, 'lib', 'marketplace', 'marketplace.ts'));

test('every listing category is on exactly one side', () => {
  const all = [...sides.SIDES.stays.categories, ...sides.SIDES.properties.categories];
  assert.deepEqual([...all].sort(), Object.keys(CATEGORY_LABELS).sort());
  assert.deepEqual([...sides.SIDES.stays.categories].sort(), ['airbnb', 'hotel', 'venue']);
  for (const category of Object.keys(CATEGORY_LABELS)) assert.ok(sides.sideOfCategory(category), category);
  assert.equal(sides.sideOfCategory('office'), 'properties');
  assert.equal(sides.sideOfCategory('venue'), 'stays');
  assert.equal(sides.sideOfCategory('castle'), null);
  assert.equal(sides.sideOfCategory(null), null);
  assert.equal(sides.SIDES.stays.path, '/stays');
  assert.equal(sides.SIDES.properties.path, '/properties');
});

test('the majority of a client\'s picks decides; a tie or no picks decides nothing', () => {
  const lean = sides.sideOfInterests;
  assert.equal(lean(['airbnb']), 'stays');
  assert.equal(lean(['buy']), 'properties');
  assert.equal(lean(['airbnb', 'hotel', 'buy']), 'stays');
  assert.equal(lean(['venue', 'rent', 'office']), 'properties');
  assert.equal(lean(['airbnb', 'rent']), null);
  assert.equal(lean(['airbnb', 'hotel', 'buy', 'rent']), null);
  assert.equal(lean(['airbnb', 'hotel', 'venue', 'buy', 'rent', 'office']), null);
  assert.equal(lean([]), null);
  assert.equal(lean(null), null);
  // Repeats, case and unknown words do not count twice or at all.
  assert.equal(lean(['Airbnb', 'airbnb', ' airbnb ', 'buy', 'castle']), null);
  // An older 'property' pick is Buy and Rent together, as onboarding shows it.
  assert.equal(lean(['airbnb', 'property']), 'properties');
  assert.equal(lean(['airbnb', 'hotel', 'property']), null);
  // A saved 'shop' is Properties, like the 'office' tile that covers it.
  assert.equal(lean(['shop']), 'properties');
  // One pick at a time: Buy and Rent are Properties, a category is its own side.
  assert.deepEqual(['airbnb', 'hotel', 'venue', 'buy', 'rent', 'office', 'shop', 'property', 'castle'].map(sides.sideOfInterest),
    ['stays', 'stays', 'stays', 'properties', 'properties', 'properties', 'properties', 'properties', null]);
});

test('the side used last is kept per account on this device', () => {
  const local = storage();
  const remembered = load(local);
  assert.equal(remembered.rememberedSide('u1'), null);
  remembered.rememberSide('u1', 'properties');
  assert.equal(remembered.rememberedSide('u1'), 'properties');
  assert.equal(remembered.rememberedSide('u2'), null, 'another account has its own');
  assert.equal(remembered.rememberedSide(null), null, 'a visitor has their own');
  remembered.rememberSide(null, 'stays');
  assert.equal(remembered.rememberedSide(null), 'stays');
  assert.deepEqual([...local.values.keys()].sort(), ['varoom:marketplace-side:v1:guest', 'varoom:marketplace-side:v1:u1']);
  // Anything else stored there is ignored.
  local.values.set('varoom:marketplace-side:v1:u3', 'marketplace');
  assert.equal(remembered.rememberedSide('u3'), null);
});

test('storage that refuses does not break the page', () => {
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  const refused = load(broken);
  assert.doesNotThrow(() => refused.rememberSide('u1', 'stays'));
  assert.equal(refused.rememberedSide('u1'), null);
});

test('the side that opens: the side used last, then the host\'s niche or the client\'s picks, then Stays', () => {
  const start = sides.startSide;
  const client = (interested_categories) => ({ role: 'client', interested_categories });
  const host = (niche) => ({ role: 'host', interested_categories: null, listing_categories: niche ? [niche] : null });
  assert.equal(start('properties', client(['airbnb'])), 'properties');
  assert.equal(start('stays', host('office')), 'stays');
  assert.equal(start(null, client(['buy', 'rent', 'airbnb'])), 'properties');
  assert.equal(start(null, client(['airbnb', 'rent'])), 'stays');
  assert.equal(start(null, client([])), 'stays');
  assert.equal(start(null, host('shop')), 'properties');
  assert.equal(start(null, host('hotel')), 'stays');
  assert.equal(start(null, host(null)), 'stays');
  assert.equal(start(null, null), 'stays');
  assert.equal(sides.DEFAULT_SIDE, 'stays');
});

test('two pages, one component; /marketplace sends people to their side', () => {
  assert.match(read('pages', 'stays.tsx'), /<MarketplacePage side="stays" \/>/);
  assert.match(read('pages', 'properties.tsx'), /<MarketplacePage side="properties" \/>/);
  assert.doesNotMatch(read('pages', 'properties.tsx'), /from '\.\/list'/, '/properties is no longer the listing form');
  const resolver = read('pages', 'marketplace.tsx');
  assert.match(resolver, /const known = sideOfQuery\(router\.query\) \|\| rememberedSide\(user\?\.id \|\| null\);/, 'the link, then the side used last');
  assert.match(resolver, /if \(!known && status === 'signed-in' && !profileLoaded\(profile\) && !profileError\) return;/, 'a guess waits for the real profile');
  assert.match(resolver, /void router\.replace\(\{ pathname: SIDES\[side\]\.path, query: router\.query \}\);/, 'the rest of the link is kept');
  const page = read('components', 'marketplace', 'MarketplacePage.tsx');
  assert.match(page, /if \(elsewhere\) void router\.replace\(\{ pathname: SIDES\[elsewhere\]\.path, query: router\.query \}\);/, '/stays?category=office moves to Properties');
  assert.equal((page.match(/pathname: sidePath/g) || []).length, 3, 'every address change stays on the side');
  assert.doesNotMatch(page, /'\/marketplace'/);
  // The switch: in the visitors' bar, and beside the title on phones only.
  assert.match(page, /<Link href=\{SIDES\[other\]\.path\} className="pill-btn mkt-side-switch">/);
  const styles = read('components', 'marketplace', 'marketplaceStyles.ts');
  assert.match(styles, /\.marketplace-page \.mkt-heading \.mkt-side-switch\{ display:none;/);
  assert.match(styles, /@media \(max-width:860px\)\{[\s\S]*?\.mkt-heading \.mkt-side-switch\{ display:inline-flex;[\s\S]*?\.mkt-visitor \.mkt-side-switch\{ display:none; \}/);
});

test('both sides share the account shell and are public; the old form links reach the form', () => {
  const layout = loadTs(path.join(root, 'lib', 'accountRoleLayout.ts'));
  for (const route of ['/stays', '/properties']) {
    assert.equal(layout.getAccountLayout(route, route, 'client'), 'client', `${route} for clients`);
    assert.equal(layout.getAccountLayout(route, route, 'host'), 'host');
    assert.equal(layout.usesTopBar(route, route), true, `${route} has the top bar on laptops`);
    assert.equal(layout.usesIconRail(route, route), false);
  }
  assert.equal(layout.getAccountLayout('/list', '/list', 'client'), 'none', 'the form is still host-only');
  const startPage = loadTs(path.join(root, 'lib', 'navigation', 'startPage.ts'));
  for (const page of ['/stays', '/properties', '/marketplace']) assert.equal(startPage.isHostStartPage(page), true, page);
  const links = read('lib', 'navigation', 'appLinks.ts');
  assert.equal((links.match(/'\/stays',\s*'\/properties',/g) || []).length, 2, 'internal in both shells');
  assert.match(read('components', 'auth', 'LazyGoogleOneTap.tsx'), /'\/stays', '\/properties'/);
  const config = read('next.config.js');
  assert.match(config, /\['edit', 'draft', 'payment', 'subscription', 'reference', 'trxref'\]\.map\(\(key\) => \(\{\s*source: '\/properties',\s*has: \[\{ type: 'query', key \}\],\s*destination: '\/list',\s*permanent: false,/);
  assert.match(read('vercel.json'), /"source": "\/properties\.html", "destination": "\/list"/);
  // The sidebars reach both through one Marketplace item (test/home-search.test.js).
  assert.match(read('components', 'shell', 'ClientSidebar.tsx'), /data-nav="marketplace"/);
});
