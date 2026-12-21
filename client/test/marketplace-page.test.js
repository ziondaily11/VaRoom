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

test('the search starts from the URL; unknown categories, and the other side\'s, fall back to all', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(mkt.searchFromQuery({ q: 'Kilimani', category: 'Hotel', guests: '4' }, 'stays'))), { side: 'stays', q: 'Kilimani', category: 'hotel', guests: '4', path: [] });
  assert.equal(mkt.searchFromQuery({ category: 'castles' }, 'stays').category, 'all');
  assert.equal(mkt.searchFromQuery({ category: 'hotel' }, 'properties').category, 'all', 'the page moves such a link to its own side first');
  assert.equal(mkt.searchFromQuery({}, 'stays').q, '');
  assert.equal(mkt.sideOfQuery({ category: 'Hotel' }), 'stays');
  assert.equal(mkt.sideOfQuery({ category: 'officeshop' }), 'properties');
  assert.equal(mkt.sideOfQuery({ category: 'castles' }), null);
  assert.equal(mkt.sideOfQuery({}), null);
});

test('All is the side\'s categories only, and the cache keeps the sides apart', async () => {
  for (const [side, categories] of [['stays', ['airbnb', 'hotel', 'venue']], ['properties', ['office', 'shop', 'property']]]) {
    const client = fakeClient({ data: [], error: null, count: 0 });
    await mkt.fetchListingPage(client, { side, q: '', category: 'all', guests: '' }, 1, 9);
    assert.deepEqual(JSON.parse(JSON.stringify(client.calls.find((c) => c[0] === 'in' && c[1] === 'category'))), ['in', 'category', categories]);
  }
  const named = fakeClient({ data: [], error: null, count: 0 });
  await mkt.fetchListingPage(named, { side: 'stays', q: '', category: 'hotel', guests: '' }, 1, 9);
  assert.ok(!named.calls.some((c) => c[0] === 'in' && c[1] === 'category'), 'a category is one eq, as before');
  const parts = (side) => JSON.stringify(mkt.searchParts({ side, q: '', category: 'all', guests: '', path: [] }));
  assert.notEqual(parts('stays'), parts('properties'));
  // The empty state's way across: one count of the other side, same words, no rows.
  const other = fakeClient({ data: null, error: null, count: 3 });
  assert.equal(await mkt.countOnOtherSide(other, { side: 'stays', q: 'Kilimani', category: 'hotel', guests: '2', path: [] }), 3);
  assert.deepEqual(JSON.parse(JSON.stringify(other.calls.find((c) => c[0] === 'in' && c[1] === 'category'))), ['in', 'category', ['office', 'shop', 'property']]);
  assert.deepEqual(JSON.parse(JSON.stringify(other.calls.find((c) => c[0] === 'select'))), ['select', 'id', { count: 'exact', head: true }]);
});

test('only publicly listed spaces: active, available, online; search and category filter the query', async () => {
  const client = fakeClient({ data: [listing()], error: null, count: 40 });
  const now = new Date('2026-11-03T12:00:00Z');
  const page = await mkt.fetchListingPage(client, { q: 'Rose (Ave), 50%', category: 'hotel', guests: '' }, 3, 12, now);
  assert.equal(page.listings.length, 1);
  assert.equal(page.total, 40, 'the total for the pager comes with the page');
  const calls = client.calls;
  assert.deepEqual(calls.find((c) => c[0] === 'range'), ['range', 24, 35], 'page 3 of twelve');
  assert.ok(calls.some((c) => c[0] === 'eq' && c[1] === 'moderation_status' && c[2] === 'active'));
  assert.ok(calls.some((c) => c[0] === 'eq' && c[1] === 'availability_status' && c[2] === 'available'));
  // Online only: within its Silver / Gold term or the host's plan (listings.live_until).
  assert.ok(calls.some((c) => c[0] === 'gt' && c[1] === 'live_until' && c[2] === '2026-11-03T12:00:00.000Z'));
  assert.ok(calls.some((c) => c[0] === 'eq' && c[1] === 'category' && c[2] === 'hotel'));
  const search = calls.filter((c) => c[0] === 'or')[0][1];
  assert.equal(search, 'title.ilike.%Rose  Ave   50%,location_text.ilike.%Rose  Ave   50%,category.ilike.%Rose  Ave   50%', 'characters that break the filter are removed');
  assert.deepEqual(JSON.parse(JSON.stringify(calls.find((c) => c[0] === 'select'))), ['select', mkt.MARKETPLACE_SELECT, { count: 'exact' }], 'counted in the same request');
});

test('guests from a link narrow the listings themselves, so the pager counts what it shows', async () => {
  const rows = [listing({ id: 'b', listing_booking_details: [{ max_guests: 6 }] }), listing({ id: 'c', listing_booking_details: [{}] })];
  const client = fakeClient({ data: rows, error: null, count: 2 });
  const page = await mkt.fetchListingPage(client, { side: 'stays', q: '', category: 'all', guests: '4' }, 1, 9);

  // The details are joined, or the filter would narrow only the details
  // inside each row and leave the listings and the count untouched.
  const select = client.calls.find((c) => c[0] === 'select');
  assert.match(select[1], /listing_booking_details!inner\(\*\)/, 'the guests filter joins the details');
  assert.deepEqual(select[2], { count: 'exact' });
  // A place that has not said its capacity still matches; too small does not.
  assert.ok(client.calls.some((c) => c[0] === 'or' && c[1] === 'max_guests.gte.4,max_guests.is.null'
    && c[2] && c[2].referencedTable === 'listing_booking_details'), 'the server applies the filter');

  assert.deepEqual(page.listings.map((l) => l.id), ['b', 'c'], 'the rows are the server\'s, not filtered again here');
  assert.equal(page.total, 2, 'the count comes from the same filtered query');
  await assert.rejects(mkt.fetchListingPage(fakeClient({ data: null, error: { message: 'down' } }), { side: 'stays', q: '', category: 'all', guests: '' }, 1, 9));
});

test('without a guests filter the details are not joined, so listings without them still show', async () => {
  const client = fakeClient({ data: [listing()], error: null, count: 1 });
  await mkt.fetchListingPage(client, { side: 'stays', q: '', category: 'all', guests: '' }, 1, 9);
  const select = client.calls.find((c) => c[0] === 'select');
  assert.doesNotMatch(select[1], /!inner/);
  assert.ok(!client.calls.some((c) => c[0] === 'or' && String(c[1]).includes('max_guests')));
});

test('a guests value that is not a usable number is ignored, and never reaches the filter', async () => {
  for (const guests of ['', 'abc', '0', '-3', 'four']) {
    const client = fakeClient({ data: [], error: null, count: 0 });
    await mkt.fetchListingPage(client, { side: 'stays', q: '', category: 'all', guests }, 1, 9);
    const select = client.calls.find((c) => c[0] === 'select');
    assert.doesNotMatch(select[1], /!inner/, `guests=${JSON.stringify(guests)} should not join`);
    assert.ok(!client.calls.some((c) => c[0] === 'or' && String(c[1]).includes('max_guests')), `guests=${JSON.stringify(guests)} should not filter`);
  }
  // Only the parsed number is interpolated, so a crafted address cannot add filters.
  const client = fakeClient({ data: [], error: null, count: 0 });
  await mkt.fetchListingPage(client, { side: 'stays', q: '', category: 'all', guests: '4),max_guests.gte.0' }, 1, 9);
  const or = client.calls.find((c) => c[0] === 'or' && String(c[1]).includes('max_guests'));
  assert.equal(or[1], 'max_guests.gte.4,max_guests.is.null');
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
  assert.deepEqual(mkt.orderListings(items, { side: 'stays', q: '', category: 'all', guests: '' }, preferred).map((l) => l.id), ['old-hotel', 'new-office'], 'deduplicated, preferred first');
  assert.deepEqual(mkt.orderListings(items, { q: 'x', category: 'all', guests: '' }, preferred).map((l) => l.id), ['new-office', 'old-hotel'], 'a search ranks by date');
  assert.deepEqual(mkt.preferredCategories({ role: 'host', looking_timeline: 'soon', interested_categories: ['hotel'] }), []);
  // Buy and rent: property for sale ranks first for buyers, to let for renters ('both' suits either).
  const homes = [
    listing({ id: 'rent', category: 'property', listing_purpose: 'rent', created_at: '2026-10-03T00:00:00Z' }),
    listing({ id: 'sale', category: 'property', listing_purpose: 'sale', created_at: '2026-01-01T00:00:00Z' }),
    listing({ id: 'both', category: 'property', listing_purpose: 'both', created_at: '2026-01-02T00:00:00Z' }),
    listing({ id: 'hotel', category: 'hotel', created_at: '2026-10-04T00:00:00Z' }),
  ];
  const all = { side: 'stays', q: '', category: 'all', guests: '' };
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
  const search = { side: 'stays', q: '', category: 'all', guests: '' };
  const page = { listings: [listing()], total: 1 };
  mkt.setCachedPage(search, 2, 9, page, ['hotel'], 1000);
  assert.equal(mkt.getCachedPage(search, 2, 9, ['hotel'], 1000 + 119000), page);
  assert.equal(mkt.getCachedPage(search, 2, 9, ['hotel'], 1000 + 121000), null);
  assert.equal(mkt.getCachedPage({ ...search, category: 'hotel' }, 2, 9, ['hotel'], 1000), null);
  assert.equal(mkt.getCachedPage(search, 2, 12, ['hotel'], 1000), null, 'another page size is another page');
  assert.equal(mkt.getCachedPage(search, 2, 9, [], 1000), null, 'other interests order the pages differently');
});

// Evaluates the PostgREST filter subset interestGroups writes, on one row.
function rowMatches(filter, row) {
  const split = (text) => {
    const parts = [];
    let depth = 0; let start = 0;
    for (let i = 0; i < text.length; i += 1) {
      if (text[i] === '(') depth += 1;
      else if (text[i] === ')') depth -= 1;
      else if (text[i] === ',' && depth === 0) { parts.push(text.slice(start, i)); start = i + 1; }
    }
    return parts.concat(text.slice(start));
  };
  const one = (cond) => {
    const group = cond.match(/^(and|or)\((.*)\)$/);
    if (group) return group[1] === 'and' ? split(group[2]).every(one) : split(group[2]).some(one);
    const [, field, not, op, value] = cond.match(/^(\w+)\.(not\.)?(eq|in|is)\.(.*)$/);
    const v = row[field] ?? null;
    let result;
    if (op === 'is') result = v === null;
    else if (op === 'eq') result = v !== null && v === value;
    else result = v !== null && value.slice(1, -1).split(',').includes(v);
    // SQL: NOT on a null value is still not true.
    return not ? (op === 'is' ? !result : v !== null && !result) : result;
  };
  return split(filter).some(one);
}

test('interests first across every page: the two filters split every listing exactly once, by the card rule', () => {
  const rows = [];
  for (const category of ['airbnb', 'hotel', 'venue', 'office', 'shop', 'property', null]) {
    for (const purpose of ['rent', 'sale', 'both', 'lease', null]) rows.push({ category, listing_purpose: purpose });
  }
  const picks = [['hotel'], ['buy'], ['rent'], ['buy', 'rent'], ['property'], ['airbnb', 'buy'], ['office', 'rent', 'venue'], ['airbnb', 'hotel', 'buy', 'rent', 'office', 'venue']];
  for (const preferred of picks) {
    const { match, rest } = mkt.interestGroups(preferred);
    for (const row of rows) {
      const inMatch = rowMatches(match, row);
      assert.notEqual(inMatch, rowMatches(rest, row), `${preferred} / ${row.category} ${row.listing_purpose}: in exactly one group`);
      if (row.category) assert.equal(inMatch, mkt.isPreferred(listing({ ...row, listing_booking_details: [] }), preferred), `${preferred} / ${row.category} ${row.listing_purpose}: same as the card rule`);
    }
  }
  assert.equal(mkt.interestGroups([]), null);
});

// Serves the default view from two in-memory groups, as PostgREST would (count, range, 416 past the end).
function groupedClient(match, rest) {
  const calls = [];
  return {
    calls,
    from() {
      const q = { group: null, head: false, start: 0, end: 0 };
      const builder = new Proxy({}, {
        get(_, prop) {
          if (prop === 'then') {
            return (resolve) => {
              calls.push({ ...q });
              const rows = q.group && q.group.startsWith('category.not.in') ? rest : match;
              if (q.start > 0 && q.start >= rows.length) return resolve({ data: null, error: { code: 'PGRST103' }, count: null });
              resolve({ data: q.head ? null : rows.slice(q.start, q.end + 1), error: null, count: rows.length });
            };
          }
          return (...args) => {
            if (prop === 'select') q.head = Boolean(args[1] && args[1].head);
            if (prop === 'range') { q.start = args[0]; q.end = args[1]; }
            if (prop === 'or' && !args[1]) q.group = args[0];
            return builder;
          };
        },
      });
      return builder;
    },
  };
}

test('a page spans the matches and then the rest; the total counts both; later pages skip the matches', async () => {
  const all = { side: 'stays', q: '', category: 'all', guests: '', path: [] };
  const match = Array.from({ length: 5 }, (_, i) => listing({ id: `m${i}`, category: 'hotel' }));
  const rest = Array.from({ length: 7 }, (_, i) => listing({ id: `r${i}`, category: 'office' }));
  const ids = (page) => page.listings.map((l) => l.id);
  let client = groupedClient(match, rest);
  let page = await mkt.fetchListingPage(client, all, 1, 4, undefined, ['hotel']);
  assert.deepEqual(ids(page), ['m0', 'm1', 'm2', 'm3']);
  assert.equal(page.total, 12);
  assert.equal(client.calls.length, 2, 'matches fill the page: one round (rows and the rest counted together)');
  page = await mkt.fetchListingPage(groupedClient(match, rest), all, 2, 4, undefined, ['hotel']);
  assert.deepEqual(ids(page), ['m4', 'r0', 'r1', 'r2']);
  page = await mkt.fetchListingPage(groupedClient(match, rest), all, 3, 4, undefined, ['hotel']);
  assert.deepEqual(ids(page), ['r3', 'r4', 'r5', 'r6'], 'past the matches: the rest from where page 2 stopped');
  page = await mkt.fetchListingPage(groupedClient(match, rest), all, 4, 4, undefined, ['hotel']);
  assert.deepEqual(page, { listings: [], total: 12 }, 'past the end: empty with the total, so the page moves back');
  // A search or a category keeps the usual single query.
  client = groupedClient(match, rest);
  await mkt.fetchListingPage(client, { ...all, category: 'hotel' }, 1, 4, undefined, ['hotel']);
  assert.equal(client.calls.length, 1);
  assert.equal(client.calls[0].group, null);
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
  const page = read('components', 'marketplace', 'MarketplacePage.tsx');
  for (const text of ['Listings could not load', '<title>{`${SIDES[side].label} · VaRoom`}</title>']) {
    assert.ok(page.includes(text), text);
  }
  assert.ok(read('components', 'marketplace', 'SearchBox.tsx').includes('Search by area, city or name'));
  assert.match(page, /if \(userId\) openListingTab\(target\);\s*else router\.push\(loginUrl\(target\)\);/, 'a new tab; visitors sign in first, then return to the listing (with its trail)');
  assert.match(page, /<div className="mkt-heading">\s*<MenuButton \/>/, 'phones: the hamburger opens the sidebar');
  assert.match(page, /<h1 className="mkt-title-trail">/);
  assert.match(page, /const titleHere = mapOpen \? 'Map' : trail\.length \? trail\[trail\.length - 1\]\.label : SIDES\[side\]\.label;/, 'the page is titled Stays or Properties, then › the category');
  assert.doesNotMatch(page, /price-min|verified-only|filters-reset/);
  assert.equal(fs.existsSync(path.join(root, 'components', 'marketplace', 'MarketplaceNav.tsx')), false, 'the role sidebar comes from the shared shell');
  assert.doesNotMatch(page, /desktop-sidebar|RoleSidebarLinks|MarketplaceBottomNav/);
  // The legacy page's hidden filter classes. The custom filter (FilterPanel, .filters-open) is its own, visible one.
  assert.doesNotMatch(read('components', 'marketplace', 'marketplaceStyles.ts'), /\.filters(?![\w-])|\.filter-rail|\.price-inputs/);
  assert.equal(fs.existsSync(path.join(root, 'legacy-pages', 'marketplace.html')), false);
  assert.match(read('next.config.js'), /source: '\/marketplace\.html',\s*destination: '\/marketplace'/);
  const server = fs.readFileSync(path.join(root, '..', 'server', 'server.js'), 'utf8');
  assert.match(server, /app\.get\(\['\/marketplace', '\/marketplace\.html', '\/legacy-pages\/marketplace\.html'\]/);
  assert.equal(fs.existsSync(path.join(root, 'public', 'js', 'skeleton-loader.js')), false, 'retired with Host Home (nothing called it)');
});

test('upgrade: one search box, removable summary, return to the same place, visitors can sign in', () => {
  const mk = loadTs(path.join(root, 'lib', 'marketplace', 'marketplace.ts'));
  assert.deepEqual(mk.searchSummary({ q: ' Kilimani ', category: 'hotel', guests: '4' }).map((part) => part.label), ['“Kilimani”', '4+ guests'], 'the category is the breadcrumb');
  assert.deepEqual(mk.searchSummary({ side: 'stays', q: '', category: 'all', guests: '' }), []);
  assert.equal(mk.emptyMessage({ q: 'zebra', category: 'all', guests: '' }).title, 'No places found');
  assert.doesNotMatch(JSON.stringify(mk.emptyMessage({ q: '', category: 'hotel', guests: '' })), /price/i, 'there is no price filter to widen');
  const search = { q: 'a', category: 'all', guests: '' };
  mk.setListScroll(search, 3, 900, 1000);
  assert.equal(mk.getListScroll(search, 3, 1000 + 60 * 1000), 900);
  assert.equal(mk.getListScroll(search, 2, 1000 + 60 * 1000), null, 'per page');
  assert.equal(mk.getListScroll(search, 3, 1000 + 3 * 60 * 1000), null, 'two minutes');

  const page = read('components', 'marketplace', 'MarketplacePage.tsx');
  // One search for every width. The page's box and the map's are never both
  // on screen, and both are the same draft, so there is no second search.
  const boxes = page.match(/<SearchBox\b[\s\S]*?\/>/g) || [];
  assert.equal(boxes.length, 2, 'the page box and the map box, and no others');
  boxes.forEach((box) => assert.match(box, /value=\{draft\}/, 'one search box for every width'));
  assert.match(read('components', 'marketplace', 'SearchBox.tsx'), /aria-label="Clear search"/);
  assert.match(page, /if \(left\) setListScroll\(left, at, scrollTopRef\.current\);/);
  assert.match(page, /<Link href=\{loginUrl\(sidePath\)\} className="pill-btn">Log in<\/Link>/);
  assert.match(page, /label="Property categories"/);
  assert.match(page, /tiles=\{CATEGORY_TILES\[side\]\}/, 'the categories are rectangular picture tiles');
  assert.doesNotMatch(page, /fonts\.googleapis|mobile-search|mode-switch/);

  const styles = read('components', 'marketplace', 'marketplaceStyles.ts').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  // The picker's own styles travel with CategoryStrip now, so everything left here is the page's and must be scoped.
  const own = styles.split('export const MARKETPLACE_STYLES = `')[1];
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
  const all = { side: 'stays', q: '', category: 'all', guests: '' };
  assert.deepEqual(mkt.orderListings([silverNew, gold, hotel, goldNew], all, []).map((l) => l.id), ['gold-new', 'gold-old', 'hotel', 'silver-new']);
  assert.deepEqual(mkt.orderListings([silverNew, gold, goldNew], { ...all, category: 'property' }, ['hotel']).map((l) => l.id), ['gold-new', 'gold-old', 'silver-new'], 'Property: Gold above Silver');
  assert.deepEqual(mkt.orderListings([silverNew, gold, hotel, goldNew], all, ['hotel']).map((l) => l.id), ['hotel', 'gold-new', 'gold-old', 'silver-new'], 'preferred first, then Gold');
  assert.deepEqual(mkt.orderListings([silverNew, gold], { ...all, q: 'x' }, []).map((l) => l.id), ['gold-old', 'silver-new'], 'a search keeps Gold first');
  assert.match(mkt.MARKETPLACE_SELECT, /,tier_rank,/);
});

test('paged for fast scanning: three full rows on laptops and desktops, twelve on phones; the page in the address', () => {
  assert.deepEqual([2, 3, 4, 6].map((columns) => mkt.pageSizeFor(columns, false)), [6, 9, 12, 18], 'three full rows of the 280px cards');
  assert.deepEqual([2, 3].map((columns) => mkt.pageSizeFor(columns, true)), [12, 12], 'phones and tablets: twelve');
  assert.equal(mkt.pageSizeFor(1, true), 12, 'one card per row on phones: still twelve on the page');
  assert.equal(mkt.PHONE_QUERY, '(max-width: 860px)');
  assert.deepEqual([0, 9, 10, 27, 28].map((total) => mkt.pageCount(total, 9)), [1, 1, 2, 3, 4]);
  assert.deepEqual(['3', '1', undefined, '0', '-2', '2x', ['4']].map(mkt.pageFromQuery), [3, 1, 1, 1, 1, 1, 1]);
  // The first and last page, those around the current one, "…" between (one hidden page is shown instead).
  assert.deepEqual([...mkt.pageItems(1, 1)], [1]);
  assert.deepEqual([...mkt.pageItems(1, 5, 1)], [1, 2, 3, 4, 5], 'few pages: all of them');
  assert.deepEqual([...mkt.pageItems(4, 7, 1)], [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual([...mkt.pageItems(1, 8, 1)], [1, 2, 'gap', 8]);
  assert.deepEqual([...mkt.pageItems(3, 8, 1)], [1, 2, 3, 4, 'gap', 8], 'one hidden page is shown instead of "…"');
  assert.deepEqual([...mkt.pageItems(5, 20, 1)], [1, 'gap', 4, 5, 6, 'gap', 20]);
  assert.deepEqual([...mkt.pageItems(5, 20, 2)], [1, 2, 3, 4, 5, 6, 7, 'gap', 20]);
  assert.deepEqual([...mkt.pageItems(20, 20, 1)], [1, 'gap', 19, 20]);

  const page = read('components', 'marketplace', 'MarketplacePage.tsx');
  assert.doesNotMatch(page, /IntersectionObserver|loadMore|Load more|You have seen every place/, 'no endless list');
  // The page size still follows the grid's own column count (map mode adds
  // options to the same call, so the match is on the option that matters).
  assert.match(page, /useCardGrid\(gridRef, \{ onColumns: setColumns[,}]/);
  // Phones show one full-width card per row, from the shared grid standard
  // (the page sets no breakpoint of its own).
  const cards = loadTs(path.join(root, 'components', 'marketplace', 'useCardGrid.ts'),
    { mocks: { react: { useEffect() {}, useLayoutEffect() {} } } });
  assert.equal(cards.SINGLE_COLUMN_QUERY, '(max-width: 760px)');
  assert.match(read('components', 'marketplace', 'useCardGrid.ts'), /singleColumnQuery = SINGLE_COLUMN_QUERY/, 'every grid gets it unless it says otherwise');
  assert.match(page, /const pageSize = columns !== null && phone !== null \? pageSizeFor\(columns, phone\) : null;/);
  assert.match(page, /const page = router\.isReady \? pageFromQuery\(router\.query\.page\) : 1;/);
  // The next page waits in the cache, so Next is instant (not while a new client is still picking interests).
  assert.match(page, /if \(!pickingRef\.current && page < pages && !getCachedPage\(search, page \+ 1, pageSize, preferred, undefined, near\)\) \{\s*fetchListingPage\(client, search, page \+ 1, pageSize, undefined, preferred, near\)/);
  // The client's interests order every page, so the first request waits for the account.
  assert.match(page, /if \(!search \|\| !pageSize \|\| !accountKnown\) return undefined;/);
  // A column more or fewer keeps the first listing that was showing.
  assert.match(page, /const next = Math\.floor\(\(\(page - 1\) \* previous\) \/ pageSize\) \+ 1;/);
  assert.match(page, /if \(page > pages && result\.listings\.length === 0\) \{ goToPage\(pages, \{ replace: true \}\); return; \}/, 'past the end: the last page');
  assert.match(page, /<Pager page=\{page\} pages=\{pageCount\(total, pageSize\)\} phone=\{Boolean\(phone\)\} onPage=\{choosePage\} \/>/);
  assert.match(read('components', 'marketplace', 'useCardGrid.ts'), /onColumnsRef\.current\?\.\(columns\);/);
});

test('the pager: Previous, the numbers with the current page marked, Next; nothing for a single page', () => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const Pager = loadTs(path.join(root, 'components', 'ui', 'Pager.tsx')).default;
  const html = (props) => renderToStaticMarkup(React.createElement(Pager, { onPage: () => {}, ...props }));
  assert.equal(html({ page: 1, pages: 1, phone: false }), '');
  const desk = html({ page: 5, pages: 20, phone: false });
  assert.match(desk, /^<nav class="vr-pager" aria-label="Pages"><button type="button" class="vr-pager-step" aria-label="Previous page">/);
  assert.deepEqual([...desk.matchAll(/aria-label="Page (\d+)"/g)].map((m) => Number(m[1])), [1, 2, 3, 4, 5, 6, 7, 20]);
  assert.match(desk, /aria-label="Page 5" aria-current="page">5</);
  assert.equal((desk.match(/vr-pager-gap/g) || []).length, 1);
  const phone = html({ page: 5, pages: 20, phone: true });
  assert.deepEqual([...phone.matchAll(/aria-label="Page (\d+)"/g)].map((m) => Number(m[1])), [1, 4, 5, 6, 20], 'phones: one either side');
  assert.match(html({ page: 1, pages: 3, phone: false }), /class="vr-pager-step" disabled="" aria-label="Previous page"/);
  assert.match(html({ page: 3, pages: 3, phone: false }), /class="vr-pager-step" disabled="" aria-label="Next page"/);
});

test('a page past the end (an old link): the server refuses the range, so the first page gives the total and the page moves to the last one', async () => {
  const results = [{ data: null, error: { code: 'PGRST103', message: 'Requested range not satisfiable' }, count: null }, { data: [listing()], error: null, count: 10 }];
  const ranges = [];
  const builder = new Proxy({}, {
    get(_, prop) {
      if (prop === 'then') return (resolve) => resolve(results.shift());
      return (...args) => { if (prop === 'range') ranges.push(args); return builder; };
    },
  });
  const page = await mkt.fetchListingPage({ from: () => builder }, { side: 'stays', q: '', category: 'all', guests: '' }, 9, 9);
  assert.deepEqual({ ...page, listings: [...page.listings] }, { listings: [], total: 10 });
  assert.deepEqual(ranges, [[72, 80], [0, 8]]);
  assert.match(read('components', 'marketplace', 'MarketplacePage.tsx'), /if \(page > pages && result\.listings\.length === 0\) \{ goToPage\(pages, \{ replace: true \}\); return; \}/);
});

test('the picker: every listing category is its own tile, Property is split into Buy and Rent', async () => {
  const tiles = loadTs(path.join(root, 'lib', 'marketplace', 'categoryTiles.ts'));
  const drill = loadTs(path.join(root, 'lib', 'marketplace', 'drilldown.ts'));

  // Each side's row: All, then its own categories (Shops and Offices are not
  // joined into one), with Property as Buy and Rent.
  assert.deepEqual(tiles.PICKER_TILES.stays.map((t) => t.value), ['all', 'airbnb', 'hotel', 'venue']);
  assert.deepEqual(tiles.PICKER_TILES.properties.map((t) => t.value), ['all', 'buy', 'rent', 'office', 'shop']);
  const every = [...tiles.PICKER_TILES.stays, ...tiles.PICKER_TILES.properties];
  const buy = every.find((t) => t.value === 'buy');
  const rent = every.find((t) => t.value === 'rent');
  assert.deepEqual([buy.category, buy.path], ['property', ['buy']], 'Buy is Property with the purpose already chosen');
  assert.deepEqual([rent.category, rent.path], ['property', ['rent']]);

  // No tile in the picker is plain, and the split pair do not share a photo.
  assert.deepEqual(every.filter((t) => !t.image).map((t) => t.value), [], 'every top tile has a photo');
  const shop = every.find((t) => t.value === 'shop');
  const office = every.find((t) => t.value === 'office');
  assert.notEqual(shop.image, office.image, 'Shops and Offices do not share a photo');
  assert.notEqual(buy.image, rent.image, 'Buy and Rent have their own pictures');

  // Every option of every step of every category has a photo too.
  const missing = [];
  for (const category of ['property', 'office', 'shop']) {
    for (const step of drill.categorySteps(category)) {
      for (const [value] of step.options) if (!tiles.stepImage(step.key, value)) missing.push(step.key + ':' + value);
    }
  }
  assert.deepEqual(missing, [], 'every drill-down option has a photo');

  // The selected tile follows the search, so Back and a shared link light the right one.
  assert.equal(tiles.selectedTile('property', ['buy']), 'buy');
  assert.equal(tiles.selectedTile('property', ['rent', 'apartment']), 'rent');
  assert.equal(tiles.selectedTile('property', []), '', 'a bare category link selects no tile');
  assert.equal(tiles.selectedTile('office', []), 'office');
  assert.equal(tiles.selectedTile('shop', []), 'shop');
  assert.equal(tiles.selectedTile('all', []), 'all');

  // Choosing Buy goes straight to the property type, skipping the purpose step.
  assert.equal(drill.currentStep('property', ['buy']).step.key, 'type');
  // Each commercial category narrows through its own types, and only its own.
  const officeTypes = drill.currentStep('office', []).step.options.map(([value]) => value);
  const shopTypes = drill.currentStep('shop', []).step.options.map(([value]) => value);
  assert.deepEqual(officeTypes, ['private_office', 'shared_office', 'serviced_office', 'coworking_desk', 'meeting_room']);
  assert.deepEqual(shopTypes, ['street_front_shop', 'mall_unit', 'showroom', 'studio']);
  assert.equal(officeTypes.filter((value) => shopTypes.includes(value)).length, 0, 'no type belongs to both');
  assert.deepEqual(drill.categorySteps('officeshop'), [], 'the joined category is gone');

  // A search names one category, so the query asks the database for that one.
  const client = fakeClient({ data: [listing()], error: null, count: 2 });
  await mkt.fetchListingPage(client, { q: '', category: 'shop', guests: '', path: [] }, 1, 9);
  assert.deepEqual(client.calls.find((c) => c[0] === 'eq' && c[1] === 'category'), ['eq', 'category', 'shop']);
  assert.equal(client.calls.find((c) => c[0] === 'in' && c[1] === 'category'), undefined, 'never two categories at once');

  // An address from the short-lived joined tile still lands somewhere useful.
  assert.equal(mkt.searchFromQuery({ category: 'officeshop' }, 'properties').category, 'office');
  assert.equal(mkt.searchFromQuery({ category: 'nonsense' }, 'properties').category, 'all');
  assert.equal(mkt.categoryLabel('shop'), 'Shops');
  assert.equal(mkt.CATEGORY_LABELS.office, 'Offices');
});

test('a shop listing ranks for the client who asked for shops and offices', () => {
  // Onboarding offers one "Shops & offices" tile, saved as 'office'. Unless
  // that interest reaches shop listings, a shop never ranks for the client
  // who asked for one.
  const interests = loadTs(path.join(root, 'lib', 'clientInterests.ts'));
  assert.ok(interests.listingMatchesInterests({ category: 'shop' }, ['office']), 'a shop matches the shops & offices interest');
  assert.ok(interests.listingMatchesInterests({ category: 'office' }, ['office']));
  assert.ok(!interests.listingMatchesInterests({ category: 'shop' }, ['hotel']), 'and not an unrelated interest');
  assert.ok(interests.listingMatchesInterests({ category: 'shop' }, ['shop']), 'a saved shop interest works on its own');
  assert.deepEqual(interests.interestCategories(['office']).sort(), ['office', 'shop']);

  // Which is what puts a shop above the rest of the page for that client.
  const preferred = mkt.preferredCategories({ role: 'client', looking_timeline: 'soon', interested_categories: ['office'] });
  assert.ok(mkt.isPreferred({ category: 'shop', listing_booking_details: [] }, preferred), 'and so it ranks first');
});

test('a category tile is short, and its label reads over any photo', () => {
  const strip = fs.readFileSync(path.join(root, 'components', 'marketplace', 'CategoryStrip.tsx'), 'utf8');
  // A quarter off the row's height, on every page that draws it.
  assert.match(strip, /\.mkt-cat\{[\s\S]*?height:39px; min-width:124px;/);
  assert.match(strip, /@media \(max-width:860px\)\{\s*\.mkt-cat\{ height:35px;/);
  // The scrim alone left the word washed out on a bright photo, and the page's
  // ink would be near-invisible on it in light mode: the label is always white.
  assert.match(strip, /\.mkt-cat-label\{[\s\S]*?color:#FFFFFF; text-shadow:0 1px 3px rgba\(0,0,0,\.65\)/);
  assert.match(strip, /\.mkt-cat\.is-plain \.mkt-cat-label\{ color:var\(--ink, #24211E\); text-shadow:none; \}/);
  assert.match(strip, /filter:brightness\(\.38\)/);
});
