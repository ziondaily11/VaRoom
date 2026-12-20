const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

const root = path.join(__dirname, '..');
const filters = loadTs(path.join(root, 'lib', 'marketplace', 'filters.ts'));
const mkt = loadTs(path.join(root, 'lib', 'marketplace', 'marketplace.ts'));
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');
const plain = (value) => JSON.parse(JSON.stringify(value));
const NONE = filters.NO_FILTERS;

function fakeClient(result) {
  const calls = [];
  const builder = new Proxy({}, {
    get(_, prop) {
      if (prop === 'then') return (resolve) => resolve(result);
      return (...args) => { calls.push([prop, ...args]); return builder; };
    },
  });
  return { calls, from(table) { calls.push(['from', table]); return builder; } };
}
const has = (calls, method, column, value) => calls.some((call) => call[0] === method && call[1] === column && (value === undefined || JSON.stringify(call[2]) === JSON.stringify(value)));

test('the address: only what the category offers survives, areas read as one name, amounts are whole and bounded', () => {
  const property = filters.filtersFromQuery({
    area: ['kilimani', 'Kilimani', 'Karen (south)'], min: '20000', max: 'abc', kinds: 'house,castle,apartment', sizes: '2,9', amenities: 'gym,hot_tub,pool', baths: '2', bedrooms: '3',
  }, 'property');
  assert.deepEqual(plain(property), {
    areas: ['Kilimani', 'Karen South'], min: 20000, max: null, kinds: ['apartment', 'house'], sizes: ['2'], bedrooms: null, baths: 2, amenities: ['gym', 'pool'],
  });
  const stay = filters.filtersFromQuery({ kinds: 'house', sizes: '2', bedrooms: '2', amenities: 'hot_tub' }, 'airbnb');
  assert.deepEqual(plain(stay.kinds), [], 'Airbnbs have no types');
  assert.deepEqual(plain(stay.sizes), []);
  assert.equal(stay.bedrooms, 2);
  assert.deepEqual(plain(stay.amenities), ['hot_tub']);
  assert.equal(filters.filtersFromQuery({ min: '9'.repeat(13) }, 'all').min, null, 'not a sensible amount');

  const query = filters.filterQuery(property);
  assert.deepEqual(plain(query), { area: ['Kilimani', 'Karen South'], min: '20000', kinds: 'apartment,house', sizes: '2', baths: '2', amenities: 'gym,pool' });
  assert.deepEqual(plain(filters.filtersFromQuery(query, 'property')), plain(property), 'the address round-trips');
});

test('a search without filters keeps its old shape; with them it carries them', () => {
  assert.deepEqual(plain(mkt.searchFromQuery({ category: 'property', purpose: 'rent' }, 'properties')), { side: 'properties', q: '', category: 'property', guests: '', path: ['rent'] });
  const search = mkt.searchFromQuery({ category: 'property', purpose: 'rent', amenities: 'gym' }, 'properties');
  assert.deepEqual(plain(search.filters.amenities), ['gym']);
});

test('the trail and the panel are one set of choices: one choice goes in the trail, more sit beside it', () => {
  const one = filters.placeChoices('property', { purpose: 'rent', kinds: ['apartment'], sizes: ['2'] }, NONE);
  assert.deepEqual(plain(one.path), ['rent', 'apartment', '2'], 'the breadcrumb shows it all');
  assert.deepEqual(plain(one.filters.kinds), []);

  const two = filters.placeChoices('property', { purpose: 'rent', kinds: ['house', 'apartment'], sizes: ['3'] }, NONE);
  assert.deepEqual(plain(two.path), ['rent']);
  assert.deepEqual(plain(two.filters.kinds), ['apartment', 'house'], 'in the options order, so one set has one address');
  assert.deepEqual(plain(two.filters.sizes), ['3'], 'the trail cannot reach bedrooms past two types');

  const noPurpose = filters.placeChoices('property', { purpose: '', kinds: ['villa'], sizes: [] }, NONE);
  assert.deepEqual(plain(noPurpose.path), [], 'a type with no Buy/Rent is not a trail step');
  assert.deepEqual(plain(noPurpose.filters.kinds), ['villa']);

  const office = filters.placeChoices('office', { purpose: '', kinds: ['private_office'], sizes: [] }, NONE);
  assert.deepEqual(plain(office.path), ['private_office']);

  // And back: what the panel shows ticked.
  assert.deepEqual(plain(filters.stepChoices('property', ['rent', 'apartment'], { ...NONE, sizes: ['2', '3'] })), { purpose: 'rent', kinds: ['apartment'], sizes: ['2', '3'] });
});

test('moving the trail: what the new place offers is kept, a price from another scale and the moved steps’ extras go', () => {
  const chosen = { ...NONE, areas: ['Karen'], min: 50000, max: 150000, kinds: ['house', 'villa'], amenities: ['gym', 'wifi'] };
  const toBuy = filters.carryFilters(chosen, { category: 'property', path: ['rent'] }, { category: 'property', path: ['buy'] });
  assert.equal(toBuy.min, null, 'a month’s rent is not a sale price');
  assert.deepEqual(plain(toBuy.areas), ['Karen']);
  const toStays = filters.carryFilters(chosen, { category: 'property', path: [] }, { category: 'airbnb', path: [] });
  assert.deepEqual(plain(toStays.kinds), []);
  assert.deepEqual(plain(toStays.amenities), ['gym', 'wifi']);
  assert.deepEqual(plain(filters.trimChoices('property', { ...NONE, kinds: ['house'], sizes: ['2'] }, 2).kinds), ['house'], 'choosing bedrooms keeps the types');
  assert.deepEqual(plain(filters.trimChoices('property', { ...NONE, kinds: ['house'], sizes: ['2'] }, 1)), plain(NONE), 'choosing a type drops both');
});

test('the query: every filter narrows the listings themselves, in the one query behind cards, pins and the near-me scan', async () => {
  const search = {
    q: '', category: 'property', guests: '', path: ['buy'],
    filters: { ...NONE, areas: ['Kilimani', 'Karen'], min: 5000000, max: 20000000, kinds: ['house', 'villa'], sizes: ['studio', '2'], baths: 2, amenities: ['gym', 'pool'] },
  };
  const client = fakeClient({ data: [], error: null, count: 0 });
  await mkt.fetchListingPage(client, search, 1, 6);
  const { calls } = client;
  assert.match(calls.find((call) => call[0] === 'select')[1], /listing_booking_details!inner\(\*\)/);
  assert.ok(has(calls, 'in', 'listing_booking_details.property_type', ['house', 'villa']));
  assert.ok(calls.some((call) => call[0] === 'or' && call[1] === 'size_or_type.ilike.Studio,size_or_type.ilike.2 bedrooms'
    && call[2] && call[2].referencedTable === 'listing_booking_details'));
  assert.ok(calls.some((call) => call[0] === 'or' && call[1] === 'location_text.ilike.%Kilimani%,location_text.ilike.%Karen%'));
  assert.ok(has(calls, 'gte', 'listing_booking_details.sale_price_amount', 5000000), 'Buy filters the sale price');
  assert.ok(has(calls, 'lte', 'listing_booking_details.sale_price_amount', 20000000));
  assert.ok(has(calls, 'gte', 'listing_booking_details.bathrooms', 2));
  assert.ok(has(calls, 'contains', 'listing_booking_details.amenities', ['gym', 'pool']), 'a place must have every amenity');

  const rent = fakeClient({ data: [], error: null, count: 0 });
  await mkt.fetchListingPins(rent, { q: '', category: 'airbnb', guests: '', path: [], filters: { ...NONE, max: 8000, bedrooms: 2 } });
  assert.ok(has(rent.calls, 'lte', 'listing_booking_details.price_amount', 8000), 'elsewhere, the price the card shows');
  assert.ok(has(rent.calls, 'gte', 'listing_booking_details.bedrooms', 2));
  assert.match(rent.calls.find((call) => call[0] === 'select')[1], /listing_booking_details!inner\(/, 'the map’s pins are filtered the same way');

  const plainSearch = fakeClient({ data: [], error: null, count: 0 });
  await mkt.fetchListingPage(plainSearch, { q: '', category: 'hotel', guests: '' }, 1, 6);
  assert.doesNotMatch(plainSearch.calls.find((call) => call[0] === 'select')[1], /!inner/, 'no filter, no join');
});

test('the photos are ordered only by a read that has them (PostgREST refuses an order on an absent embed: PGRST108)', async () => {
  const photoOrder = (calls) => calls.some((call) => call[0] === 'order' && call[2] && call[2].referencedTable === 'listing_photos');
  const cards = fakeClient({ data: [], error: null, count: 0 });
  await mkt.fetchListingPage(cards, { q: '', category: 'office', guests: '' }, 1, 6);
  assert.ok(photoOrder(cards.calls), 'the cards keep the host’s cover first');
  const pins = fakeClient({ data: [], error: null });
  await mkt.fetchListingPins(pins, { q: '', category: 'office', guests: '', filters: { ...NONE, baths: 3 } });
  assert.ok(!photoOrder(pins.calls), 'the map’s pins read no photos');
  const areas = fakeClient({ data: [], error: null });
  await mkt.fetchAreaCounts(areas, { q: '', category: 'shop', guests: '' });
  assert.ok(!photoOrder(areas.calls), 'the areas read no photos');
  const near = fakeClient({ data: [], error: null, count: 0 });
  await mkt.fetchListingPage(near, { q: '', category: 'hotel', guests: '' }, 1, 6, undefined, [], { lat: -1.29, lng: 36.82 });
  assert.ok(!photoOrder(near.calls), 'the near-me scan reads no photos (no ids came back, so no cards were read)');
});

test('each set of filters is its own cached page; no filters at all is the same page as before', () => {
  const base = { q: '', category: 'property', guests: '', path: ['rent'] };
  assert.equal(mkt.pageKey(base, 1, 6), mkt.pageKey({ ...base, filters: NONE }, 1, 6));
  assert.notEqual(mkt.pageKey(base, 1, 6), mkt.pageKey({ ...base, filters: { ...NONE, amenities: ['gym'] } }, 1, 6));
});

test('Location lists the areas with places, most first, whatever the hosts’ capitals', async () => {
  assert.equal(filters.areaOf('ongata rongai, Kajiado'), 'Ongata Rongai');
  assert.equal(filters.areaOf('Location to be added'), '');
  assert.deepEqual(plain(filters.countAreas([
    { location_text: 'Kilimani, Nairobi' }, { location_text: 'kilimani, Nairobi' }, { location_text: 'Diani, Kwale' }, { location_text: null },
  ])), [{ area: 'Kilimani', count: 2 }, { area: 'Diani', count: 1 }]);

  const client = fakeClient({ data: [{ location_text: 'Karen, Nairobi' }], error: null });
  const search = { q: 'pool', category: 'venue', guests: '10', path: [], filters: { ...NONE, areas: ['Runda'] } };
  const [first, second] = await Promise.all([mkt.fetchAreaCounts(client, search), mkt.fetchAreaCounts(client, { ...search, q: 'other' })]);
  assert.deepEqual(plain(first), [{ area: 'Karen', count: 1 }]);
  assert.equal(first, second, 'one read per category and trail, shared');
  assert.equal(client.calls.filter((call) => call[0] === 'from').length, 1);
  assert.ok(!client.calls.some((call) => call[0] === 'or'), 'the panel’s own areas and the search words do not narrow the list of areas');
});

test('the summary line: one removable chip per filter; nothing found says so', () => {
  const search = { q: '', category: 'property', guests: '', path: [], filters: { ...NONE, areas: ['Karen'], min: 50000, max: 150000, kinds: ['house', 'villa'], amenities: ['gym'] } };
  assert.deepEqual(plain(mkt.searchSummary(search)), [
    { key: 'area', label: 'Karen', value: 'Karen' }, { key: 'price', label: 'KSh 50K – 150K' }, { key: 'kinds', label: 'House, Villa' }, { key: 'amenities', label: 'Gym' },
  ]);
  assert.deepEqual(plain(filters.withoutPart(search.filters, 'area', 'Karen').areas), []);
  assert.equal(filters.withoutPart(search.filters, 'price').max, null);
  assert.equal(filters.priceLabel(null, 50000), 'Under KSh 50K');
  assert.equal(filters.priceLabel(10000000, null), 'Over KSh 10M');
  assert.equal(mkt.emptyMessage(search).title, 'No places match these filters');
  assert.ok(!mkt.emptyMessage(search).building, 'a filter that matched nothing is not VaRoom being built');
  assert.equal(filters.activeCount(search.filters, '4'), 5);
});

test('wiring: the Filters button opens the panel in the rail’s place; a card is featured; only one map read', () => {
  const page = read('components', 'marketplace', 'MarketplacePage.tsx');
  assert.match(page, /const filtersOpen = router\.isReady && router\.query\.filters === '1' && !mapOpen;/);
  assert.match(page, /const FilterPanel = dynamic\(\(\) => import\('\.\/FilterPanel'\), \{ ssr: false \}\);/, 'loaded when first opened');
  assert.match(page, /maxColumns: filtersOpen \? 2 : undefined/);
  assert.match(page, /onOpen=\{showFeatured \? \(\) => feature\(listing\) : openListing\}/);
  assert.match(page, /if \(panel \?\? router\.query\.filters === '1'\) query\.filters = '1';/, 'a filter change keeps the panel open');
  assert.match(page, /\{featuredVisible && \(\s*<FeaturedListing/, 'no map is loaded for a column that is not showing');
  const styles = read('components', 'marketplace', 'marketplaceStyles.ts');
  assert.match(styles, /\.shell-rail-layout:has\(\.marketplace-page\.filters-open\) > \.sidebar\{ display:none; \}/, 'hidden, not unmounted');
  const featured = read('components', 'marketplace', 'FeaturedListing.tsx');
  assert.match(featured, />\{busy \? 'Opening chat…' : 'Contact host'\}</);
  assert.match(featured, /return `Request to \$\{action\.toLowerCase\(\)\}`;/);
  assert.doesNotMatch(featured, /Reviews|Overview|from\(/, 'no tabs, and no reads of its own');
});

test('every amenity the filter offers has its own icon, in the panel and beside the featured place', () => {
  const { amenityIcon } = loadTs(path.join(root, 'lib', 'marketplace', 'amenityIcons.ts'));
  const { ICON_GENERIC_AMENITY } = loadTs(path.join(root, 'lib', 'booking', 'bookingIcons.ts'));
  for (const [category, options] of Object.entries(filters.AMENITY_CHOICES)) {
    for (const [key] of options) {
      assert.match(amenityIcon(key), /^<svg[^>]*viewBox="0 0 24 24"/, `${category}: ${key}`);
      assert.notEqual(amenityIcon(key), ICON_GENERIC_AMENITY, `${category}: ${key} has an icon of its own`);
    }
  }
  assert.equal(amenityIcon('something_new'), ICON_GENERIC_AMENITY);
  assert.match(read('components', 'marketplace', 'FilterPanel.tsx'), /icon=\{amenityIcon\(value\)\}/);
  assert.match(read('components', 'marketplace', 'FeaturedListing.tsx'), /\{ text: amenityLabel\(key\), icon: amenityIcon\(key\) \}/);
});

test('the columns scroll with 4px bars shown on hover; the listings’ bar sits close to the cards', () => {
  const styles = read('components', 'marketplace', 'marketplaceStyles.ts');
  const columns = ':is(.mkt-filter-scroll, .results-col, .mkt-featured-col)';
  const rule = (text) => assert.ok(styles.includes(text), text);
  rule(`.marketplace-page.filters-open ${columns}::-webkit-scrollbar{ width:4px; }`);
  rule(`.marketplace-page.filters-open ${columns}::-webkit-scrollbar-thumb{ border-radius:4px; background:transparent; }`);
  rule(`.marketplace-page.filters-open ${columns}:hover::-webkit-scrollbar-thumb{ background:var(--line-strong); }`);
  rule(`.marketplace-page.filters-open ${columns}{ scrollbar-width:auto; scrollbar-color:auto; }`);
  assert.match(styles, /@media \(min-width:1280px\)\{\s*\.marketplace-page\.filters-open \.results-col\{ padding-right:6px; \}\s*\.marketplace-page\.filters-open \.mkt-featured-col\{ padding-left:6px; \}/);
});
