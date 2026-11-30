const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

const root = path.join(__dirname, '..');
const mkt = loadTs(path.join(root, 'lib', 'marketplace', 'marketplace.ts'));
const bookmarks = loadTs(path.join(root, 'lib', 'bookmarks', 'bookmarks.ts'));
const video = loadTs(path.join(root, 'lib', 'media', 'listingVideo.ts'));
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');

const listing = (over = {}) => ({
  id: 'l1', title: 'Garden Loft', location_text: 'Kilimani', category: 'airbnb', verified: true, created_at: '2026-10-01T00:00:00Z',
  host_id: 'h1', listing_photos: [], listing_booking_details: [{ price_amount: 4500, price_unit: 'night', amenities: ['wifi', 'POOL', 'unknown', 'parking', 'tv', 'gym'] }],
  ...over,
});

// Records the PostgREST calls; awaiting the chain resolves `result`.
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

test('the search starts from the URL; unknown categories fall back to all', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(mkt.searchFromQuery({ q: 'Kilimani', category: 'Hotel', guests: '4' }))), { q: 'Kilimani', category: 'hotel', guests: '4', path: [] });
  assert.equal(mkt.searchFromQuery({ category: 'castles' }).category, 'all');
  assert.equal(mkt.searchFromQuery({}).q, '');
});

test('only publicly listed spaces: active, available, online; search and category filter the query', async () => {
  const client = fakeClient({ data: [listing()], error: null });
  const now = new Date('2026-11-03T12:00:00Z');
  const page = await mkt.fetchListingPage(client, { q: 'Rose (Ave), 50%', category: 'hotel', guests: '' }, 12, now);
  assert.equal(page.listings.length, 1);
  assert.equal(page.hasMore, false);
  const calls = client.calls;
  assert.deepEqual(calls.find((c) => c[0] === 'range'), ['range', 12, 23]);
  assert.ok(calls.some((c) => c[0] === 'eq' && c[1] === 'moderation_status' && c[2] === 'active'));
  assert.ok(calls.some((c) => c[0] === 'eq' && c[1] === 'availability_status' && c[2] === 'available'));
  // Online only: within its Silver / Gold term or the host's plan (listings.live_until).
  assert.ok(calls.some((c) => c[0] === 'gt' && c[1] === 'live_until' && c[2] === '2026-11-03T12:00:00.000Z'));
  assert.ok(calls.some((c) => c[0] === 'eq' && c[1] === 'category' && c[2] === 'hotel'));
  const search = calls.filter((c) => c[0] === 'or')[0][1];
  assert.equal(search, 'title.ilike.%Rose  Ave   50%,location_text.ilike.%Rose  Ave   50%,category.ilike.%Rose  Ave   50%', 'characters that break the filter are removed');
  assert.deepEqual(calls.find((c) => c[0] === 'select'), ['select', mkt.MARKETPLACE_SELECT], 'no exact count is requested');
});

test('guests from a link filter the embedded details and the rows', async () => {
  const rows = [listing({ id: 'a', listing_booking_details: [{ max_guests: 2 }] }), listing({ id: 'b', listing_booking_details: [{ max_guests: 6 }] }), listing({ id: 'c', listing_booking_details: [{}] })];
  const client = fakeClient({ data: rows, error: null });
  const page = await mkt.fetchListingPage(client, { q: '', category: 'all', guests: '4' }, 0);
  assert.deepEqual(page.listings.map((l) => l.id), ['b', 'c']);
  assert.equal(page.rows, 3, 'the next page starts after every returned row');
  assert.ok(client.calls.some((c) => c[0] === 'gte' && c[1] === 'listing_booking_details.max_guests' && c[2] === 4));
  await assert.rejects(mkt.fetchListingPage(fakeClient({ data: null, error: { message: 'down' } }), { q: '', category: 'all', guests: '' }, 0));
});

test('card rules: price, sale price, title and location clean-up, category tag', () => {
  assert.deepEqual({ ...mkt.formatPrice([{ price_amount: '4500', price_unit: null }], 'airbnb') }, { amount: 4500, unit: 'night' });
  assert.deepEqual({ ...mkt.formatPrice({ listing_purpose: 'sale', sale_price_amount: 9000000, sale_price_mode: 'starting' }, 'property') }, { amount: 9000000, unit: '', isSale: true, isStarting: true });
  assert.equal(mkt.formatPrice([{}], 'hotel'), null);
  assert.equal(mkt.normalizeListingTitle('  test '), 'Property');
  assert.equal(mkt.normalizeListingTitle('...'), 'Property');
  assert.equal(mkt.normalizeListingTitle('Sea  View'), 'Sea View');
  assert.equal(mkt.sanitizeLocationText('Location to be added'), '');
  assert.equal(mkt.cardLocation(listing({ location_text: null, listing_booking_details: [{ location_text: ' Westlands ' }] })), 'Westlands');
  assert.equal(mkt.categoryLabel('venue'), 'Event Venues');
  assert.equal(mkt.categoryTone('hotel'), 'amber');
  assert.equal(mkt.categoryTone('castle'), 'teal', 'unknown categories fall back to one tone');
  const rooms = (category, details) => mkt.propertyRooms(listing({ category, listing_booking_details: [details] }));
  assert.deepEqual(rooms('property', { size_or_type: '3 bedrooms', bathrooms: 2 }), { beds: '3', baths: 2 });
  assert.deepEqual(rooms('property', { size_or_type: 'Studio', bathrooms: 0 }), { beds: 'Studio', baths: null });
  assert.deepEqual(rooms('property', { size_or_type: 'Penthouse' }), { beds: null, baths: null });
  assert.deepEqual(rooms('airbnb', { size_or_type: '2 bedrooms', bathrooms: 1 }), { beds: null, baths: 1 }, 'Airbnb cards use the bedroom count, not the text');
  assert.deepEqual(rooms('airbnb', { bedrooms: 2, bathrooms: 1 }), { beds: '2', baths: 1 });
  assert.deepEqual(rooms('hotel', { bedrooms: 1, bathrooms: 1 }), { beds: null, baths: null }, 'property and Airbnb cards only');
});

test('newest first; a looking-soon client sees their categories first only in the default view', () => {
  const items = [
    listing({ id: 'old-hotel', category: 'hotel', created_at: '2026-01-01T00:00:00Z' }),
    listing({ id: 'new-office', category: 'office', created_at: '2026-10-01T00:00:00Z' }),
    listing({ id: 'new-office', category: 'office', created_at: '2026-10-01T00:00:00Z' }),
  ];
  const preferred = mkt.preferredCategories({ role: 'client', looking_timeline: 'soon', interested_categories: ['Hotel', 'castle'] });
  assert.deepEqual(preferred, ['hotel']);
  assert.deepEqual(mkt.orderListings(items, { q: '', category: 'all', guests: '' }, preferred).map((l) => l.id), ['old-hotel', 'new-office'], 'deduplicated, preferred first');
  assert.deepEqual(mkt.orderListings(items, { q: 'x', category: 'all', guests: '' }, preferred).map((l) => l.id), ['new-office', 'old-hotel'], 'a search ranks by date');
  assert.deepEqual(mkt.preferredCategories({ role: 'host', looking_timeline: 'soon', interested_categories: ['hotel'] }), []);
  // Buy and rent: property for sale ranks first for buyers, to let for renters ('both' suits either).
  const homes = [
    listing({ id: 'rent', category: 'property', listing_purpose: 'rent', created_at: '2026-10-03T00:00:00Z' }),
    listing({ id: 'sale', category: 'property', listing_purpose: 'sale', created_at: '2026-01-01T00:00:00Z' }),
    listing({ id: 'both', category: 'property', listing_purpose: 'both', created_at: '2026-01-02T00:00:00Z' }),
    listing({ id: 'hotel', category: 'hotel', created_at: '2026-10-04T00:00:00Z' }),
  ];
  const all = { q: '', category: 'all', guests: '' };
  const buyer = mkt.preferredCategories({ role: 'client', looking_timeline: 'soon', interested_categories: ['buy'] });
  assert.deepEqual(buyer, ['buy']);
  assert.deepEqual(mkt.orderListings(homes, all, buyer).map((l) => l.id), ['both', 'sale', 'hotel', 'rent']);
  assert.deepEqual(mkt.orderListings(homes, all, ['rent']).map((l) => l.id), ['rent', 'both', 'hotel', 'sale']);
  assert.deepEqual(mkt.orderListings(homes, all, ['property']).map((l) => l.id), ['rent', 'both', 'sale', 'hotel'], 'an older property pick matches all property');
  assert.match(mkt.MARKETPLACE_SELECT, /,listing_purpose,/);
  // A listing paid for again after its 30 days (or relisted) is newest by when it was posted again.
  const back = listing({ id: 'back', category: 'property', created_at: '2026-01-01T00:00:00Z', live_since: '2026-10-05T00:00:00Z' });
  assert.deepEqual(mkt.orderListings([...homes, back], { q: 'x', category: 'all', guests: '' }, []).map((l) => l.id)[0], 'back');
  assert.match(mkt.MARKETPLACE_SELECT, /,live_since,/);
  assert.match(read('lib', 'marketplace', 'marketplace.ts'), /\.order\('tier_rank', \{ ascending: false \}\)\.order\('live_since', \{ ascending: false, nullsFirst: false \}\)/);
});

test('recent pages are reused for two minutes', () => {
  const search = { q: '', category: 'all', guests: '' };
  const page = { listings: [listing()], rows: 1, hasMore: false };
  mkt.setCachedPage(search, 0, page, 1000);
  assert.equal(mkt.getCachedPage(search, 0, 1000 + 119000), page);
  assert.equal(mkt.getCachedPage(search, 0, 1000 + 121000), null);
  assert.equal(mkt.getCachedPage({ ...search, category: 'hotel' }, 0, 1000), null);
});

test('bookmarks: loaded once per account, shared, optimistic with rollback, cleared on sign-out', async () => {
  bookmarks.clearBookmarks();
  let reads = 0;
  const writes = [];
  let failWrites = false;
  const client = {
    from() {
      const chain = {
        select() { return chain; },
        eq() { return chain; },
        delete() { writes.push('delete'); return chain; },
        insert() { writes.push('insert'); return Promise.resolve({ error: failWrites ? { message: 'denied' } : null }); },
        then(resolve) { if (writes[writes.length - 1] === 'delete') { resolve({ error: failWrites ? { message: 'denied' } : null }); return; } reads += 1; resolve({ data: [{ listing_id: 'a' }], error: null }); },
      };
      return chain;
    },
  };
  const seen = [];
  const stop = bookmarks.subscribeBookmarks((owner, ids) => seen.push([owner, [...ids].sort().join(',')]));
  const [first, second] = await Promise.all([bookmarks.loadBookmarks(client, 'u1'), bookmarks.loadBookmarks(client, 'u1')]);
  assert.equal(reads, 1, 'one request for concurrent callers');
  assert.deepEqual([...first], ['a']);
  assert.deepEqual([...second], ['a']);
  assert.equal(await bookmarks.toggleBookmark(client, 'u1', 'b'), true);
  assert.deepEqual([...bookmarks.peekBookmarks('u1')].sort(), ['a', 'b']);
  failWrites = true;
  await assert.rejects(bookmarks.toggleBookmark(client, 'u1', 'c'));
  assert.deepEqual([...bookmarks.peekBookmarks('u1')].sort(), ['a', 'b'], 'a failed save is rolled back');
  assert.deepEqual(seen.map((s) => s[1]), ['a', 'a,b', 'a,b,c', 'a,b']);
  assert.equal(bookmarks.peekBookmarks('u2'), null, 'another account never sees them');
  bookmarks.clearBookmarks();
  assert.equal(bookmarks.peekBookmarks('u1'), null);
  stop();
  assert.match(read('lib', 'auth', 'clearUserData.ts'), /clearBookmarks\(\);/);
});

test('listing videos: one request per listing, kept under the 5-minute URL lifetime', async () => {
  video.clearListingVideos();
  let calls = 0;
  const fetchFn = async (url) => {
    calls += 1;
    if (url.endsWith('/media')) return { ok: true, json: async () => ({ media: [{ id: 'm1', type: 'video' }] }) };
    return { ok: true, json: async () => ({ url: 'https://v/1.mp4', thumbnailUrl: null }) };
  };
  const [a, b] = await Promise.all([video.loadListingVideo('l1', null, fetchFn), video.loadListingVideo('l1', null, fetchFn)]);
  assert.equal(a.videoUrl, 'https://v/1.mp4');
  assert.equal(b, a);
  assert.equal(calls, 2, 'media + playback once');
  await video.loadListingVideo('l1', null, fetchFn);
  assert.equal(calls, 2, 'cached');
  assert.ok(video.VIDEO_TTL_MS < 5 * 60 * 1000);
  assert.equal(await video.loadListingVideo('l2', null, async () => { throw new Error('offline'); }), null);
});

test('page: wording; the shared shell sidebar; the shared shell sidebar; the hidden filters are gone; legacy file retired', () => {
  const page = read('pages', 'marketplace.tsx');
  for (const text of ['Search by area, city or name', 'Listings could not load', 'Load more', 'Marketplace · VaRoom', 'More places could not load.']) {
    assert.ok(page.includes(text), text);
  }
  assert.match(page, /router\.push\(userId \? target : loginUrl\(target\)\)/, 'visitors sign in first, then return to the listing (with its trail)');
  assert.match(page, /<div className="mkt-heading"><MenuButton \/><h1>Marketplace<\/h1><\/div>/, 'phones: the hamburger opens the sidebar');
  assert.doesNotMatch(page, /price-min|verified-only|filters-reset/);
  assert.equal(fs.existsSync(path.join(root, 'components', 'marketplace', 'MarketplaceNav.tsx')), false, 'the role sidebar comes from the shared shell');
  assert.doesNotMatch(page, /desktop-sidebar|RoleSidebarLinks|MarketplaceBottomNav/);
  assert.doesNotMatch(read('components', 'marketplace', 'marketplaceStyles.ts'), /\.filters\b|\.filter-rail|\.price-inputs/);
  assert.equal(fs.existsSync(path.join(root, 'legacy-pages', 'marketplace.html')), false);
  assert.match(read('next.config.js'), /source: '\/marketplace\.html',\s*destination: '\/marketplace'/);
  const server = fs.readFileSync(path.join(root, '..', 'server', 'server.js'), 'utf8');
  assert.match(server, /app\.get\(\['\/marketplace', '\/marketplace\.html', '\/legacy-pages\/marketplace\.html'\]/);
  assert.equal(fs.existsSync(path.join(root, 'public', 'js', 'skeleton-loader.js')), false, 'retired with Host Home (nothing called it)');
});

test('upgrade: one debounced search, removable summary, return to the same place, visitors can sign in', () => {
  const mk = loadTs(path.join(root, 'lib', 'marketplace', 'marketplace.ts'));
  assert.deepEqual(mk.searchSummary({ q: ' Kilimani ', category: 'hotel', guests: '4' }).map((part) => part.label), ['“Kilimani”', '4+ guests'], 'the category is the breadcrumb');
  assert.deepEqual(mk.searchSummary({ q: '', category: 'all', guests: '' }), []);
  assert.equal(mk.emptyMessage({ q: 'zebra', category: 'all', guests: '' }).title, 'No places found');
  assert.doesNotMatch(JSON.stringify(mk.emptyMessage({ q: '', category: 'hotel', guests: '' })), /price/i, 'there is no price filter to widen');
  const search = { q: 'a', category: 'all', guests: '' };
  mk.setListSnapshot(search, { listings: [], hasMore: true, offset: 24, scrollTop: 900 }, 1000);
  assert.equal(mk.getListSnapshot(search, 1000 + 60 * 1000).offset, 24);
  assert.equal(mk.getListSnapshot(search, 1000 + 3 * 60 * 1000), null, 'two minutes');

  const page = read('pages', 'marketplace.tsx');
  assert.equal((page.match(/<input\b/g) || []).length, 1, 'one search box for every width');
  assert.match(page, /window\.setTimeout\(\(\) => runSearch\(\{ \.\.\.search, q \}\), SEARCH_DELAY_MS\)/);
  assert.match(page, /aria-label="Clear search"/);
  assert.match(page, /new IntersectionObserver/);
  assert.match(page, /observer\.disconnect\(\)/);
  assert.match(page, /setListSnapshot\(left, \{ listings: list, hasMore: more, offset: rows, scrollTop/);
  assert.match(page, /<Link href=\{loginUrl\('\/marketplace'\)\} className="pill-btn">Log in<\/Link>/);
  assert.match(page, /<SegmentedTabs label="Property categories"/);
  assert.doesNotMatch(page, /fonts\.googleapis|mobile-search|mode-switch/);

  const styles = read('components', 'marketplace', 'marketplaceStyles.ts').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const own = styles.split('${SEGMENTED_TABS_STYLES}')[0].split('export const MARKETPLACE_STYLES = `')[1];
  for (const rule of own.match(/^\s*[^@\s}$][^{};]*\{/gm) || []) {
    if (/^\s*(from|to|\d+%)/.test(rule)) continue;
    assert.match(rule, /marketplace-page/, `unscoped rule: ${rule.trim()}`);
  }
  assert.doesNotMatch(own, /:root|font-size:\s*0\.625rem|☷/);
});

test('Gold comes before Silver and the rest, after the client\'s preferred categories; newest posted within each', () => {
  const at = (day) => `2026-11-${String(day).padStart(2, '0')}T00:00:00Z`;
  const gold = listing({ id: 'gold-old', category: 'property', listing_purpose: 'rent', tier_rank: 1, live_since: at(1) });
  const silverNew = listing({ id: 'silver-new', category: 'property', listing_purpose: 'rent', tier_rank: 0, live_since: at(20) });
  const goldNew = listing({ id: 'gold-new', category: 'property', listing_purpose: 'rent', tier_rank: 1, live_since: at(10) });
  const hotel = listing({ id: 'hotel', category: 'hotel', tier_rank: 0, live_since: at(25) });
  const all = { q: '', category: 'all', guests: '' };
  assert.deepEqual(mkt.orderListings([silverNew, gold, hotel, goldNew], all, []).map((l) => l.id), ['gold-new', 'gold-old', 'hotel', 'silver-new']);
  assert.deepEqual(mkt.orderListings([silverNew, gold, goldNew], { ...all, category: 'property' }, ['hotel']).map((l) => l.id), ['gold-new', 'gold-old', 'silver-new'], 'Property: Gold above Silver');
  assert.deepEqual(mkt.orderListings([silverNew, gold, hotel, goldNew], all, ['hotel']).map((l) => l.id), ['hotel', 'gold-new', 'gold-old', 'silver-new'], 'preferred first, then Gold');
  assert.deepEqual(mkt.orderListings([silverNew, gold], { ...all, q: 'x' }, []).map((l) => l.id), ['gold-old', 'silver-new'], 'a search keeps Gold first');
  assert.match(mkt.MARKETPLACE_SELECT, /,tier_rank,/);
});
