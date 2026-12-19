const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

// Stays and Properties (docs/marketplace/STAYS_AND_PROPERTIES_PLAN.md): which
// side a listing belongs to, which side a client's picks lean to, and which
// side opens when the link names none.

const root = path.join(__dirname, '..');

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
