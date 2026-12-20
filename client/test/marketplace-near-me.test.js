'use strict';

// "Near me" in the Marketplace: distances from the public ~1.1 km cell, the
// nearest-first page, and the viewer's own position (this tab only).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');
const nearMe = loadTs(path.join(root, 'lib', 'marketplace', 'nearMe.ts'));
const marketplace = loadTs(path.join(root, 'lib', 'marketplace', 'marketplace.ts'));

const NAIROBI = { lat: -1.2864, lng: 36.8172 };
const MOMBASA = { lat: -4.0435, lng: 39.6682 };

test('distance is measured between the two points', () => {
  const coast = nearMe.haversineKm(NAIROBI, MOMBASA);
  assert.ok(coast > 435 && coast < 445, `Nairobi to Mombasa is about 440 km, got ${coast}`);
  assert.equal(nearMe.haversineKm(NAIROBI, NAIROBI), 0);
  // Kilimani to Westlands, about 4 km.
  const km = nearMe.haversineKm({ lat: -1.2921, lng: 36.7833 }, { lat: -1.2655, lng: 36.8025 });
  assert.ok(km > 3 && km < 5, `expected about 4 km, got ${km}`);
});

test('the label never claims more precision than a ~1.1 km cell has', () => {
  assert.equal(nearMe.distanceLabel(null), null);
  assert.equal(nearMe.distanceLabel(Number.NaN), null);
  assert.equal(nearMe.distanceLabel(0), 'Under 1 km away');
  assert.equal(nearMe.distanceLabel(0.4), 'Under 1 km away');
  assert.equal(nearMe.distanceLabel(4.8), '~5 km away');
  assert.equal(nearMe.distanceLabel(12.3), '~12 km away');
  assert.equal(/\d\.\d/.test(String(nearMe.distanceLabel(4.8))), false, 'no decimals: the point is only good to about half a kilometre');
});

test('a listing nobody has pinned has no distance at all', () => {
  const pinned = { id: 'L1', approx_lat: -1.285, approx_lng: 36.785 };
  assert.ok(nearMe.listingDistanceKm(pinned, NAIROBI) > 0);
  assert.equal(nearMe.listingDistanceKm(pinned, null), null, 'the viewer has not said where they are');
  assert.equal(nearMe.listingDistanceKm({ id: 'L2' }, NAIROBI), null);
  assert.equal(nearMe.listingDistanceKm({ id: 'L3', approx_lat: null, approx_lng: null }, NAIROBI), null);
  assert.equal(nearMe.listingPoint({ id: 'L4', approx_lat: 'nonsense', approx_lng: 1 }), null);
});

test('the box is about the radius, and widens away from the equator', () => {
  const box = nearMe.boundingBox(NAIROBI, 50);
  assert.ok(Math.abs((box.maxLat - box.minLat) / 2 - 0.45) < 0.01, 'about 0.45 degrees either way');
  assert.ok(box.minLat < NAIROBI.lat && box.maxLat > NAIROBI.lat);
  const far = nearMe.boundingBox({ lat: 60, lng: 10 }, 50);
  assert.ok((far.maxLng - far.minLng) > (box.maxLng - box.minLng), 'degrees of longitude are shorter up there');
});

test('nearest first, the unpinned left out and anything past the radius dropped', () => {
  const rows = [
    { id: 'far', approx_lat: -4.045, approx_lng: 39.665 },       // Mombasa, 440 km
    { id: 'near', approx_lat: -1.285, approx_lng: 36.815 },      // next door
    { id: 'unpinned', approx_lat: null, approx_lng: null },
    { id: 'middle', approx_lat: -1.345, approx_lng: 36.885 },    // a few km
  ];
  const sorted = nearMe.nearestFirst(rows, NAIROBI, 50);
  assert.deepEqual(sorted.map((entry) => entry.id), ['near', 'middle']);
  assert.ok(sorted[0].km < sorted[1].km);

  // A tie is broken by id, so a page boundary is never ambiguous.
  const tied = nearMe.nearestFirst([
    { id: 'b', approx_lat: -1.295, approx_lng: 36.825 },
    { id: 'a', approx_lat: -1.295, approx_lng: 36.825 },
  ], NAIROBI, 50);
  assert.deepEqual(tied.map((entry) => entry.id), ['a', 'b']);
});

// ---------- The viewer's own position ----------

function fakeSession(store = new Map(), blocked = false) {
  const storage = {
    getItem: (key) => (blocked ? (() => { throw new Error('blocked'); })() : (store.has(key) ? store.get(key) : null)),
    setItem: (key, value) => { if (blocked) throw new Error('blocked'); store.set(key, String(value)); },
    removeItem: (key) => { if (blocked) throw new Error('blocked'); store.delete(key); },
  };
  global.window = { sessionStorage: storage };
  return store;
}

test('the fix is kept for this tab only, per account, and goes stale', () => {
  const store = fakeSession();
  try {
    nearMe.rememberViewerPoint('user-1', NAIROBI, 1000);
    assert.deepEqual(nearMe.readViewerPoint('user-1', 1000), NAIROBI);
    assert.equal(nearMe.readViewerPoint('user-2', 1000), null, 'another account in the same tab must not inherit it');
    assert.equal(nearMe.readViewerPoint(null, 1000), null, 'nor a signed-out viewer');

    // Kept in sessionStorage: it goes when the tab does.
    assert.deepEqual([...store.keys()], ['varoom.near.user-1']);

    const stale = 1000 + nearMe.POINT_TTL_MS + 1;
    assert.equal(nearMe.readViewerPoint('user-1', stale), null, 'people move about');
    assert.equal(store.size, 0, 'and the stale fix is dropped');

    nearMe.rememberViewerPoint(null, MOMBASA, 2000);
    assert.deepEqual(nearMe.readViewerPoint(null, 2000), MOMBASA);
    nearMe.forgetViewerPoint(null);
    assert.equal(nearMe.readViewerPoint(null, 2000), null, 'Near me off forgets where they are');
  } finally {
    delete global.window;
  }
});

test('storage the browser refuses never breaks the page', () => {
  fakeSession(new Map(), true);
  try {
    assert.doesNotThrow(() => nearMe.rememberViewerPoint('user-1', NAIROBI));
    assert.equal(nearMe.readViewerPoint('user-1'), null);
    assert.doesNotThrow(() => nearMe.forgetViewerPoint('user-1'));
  } finally {
    delete global.window;
  }
});

test('the browser is asked once, and a refusal is said in plain words', async () => {
  const granted = { getCurrentPosition: (ok) => ok({ coords: { latitude: NAIROBI.lat, longitude: NAIROBI.lng } }) };
  assert.deepEqual(await nearMe.requestViewerPoint(granted), { kind: 'ok', point: NAIROBI });

  const refused = { getCurrentPosition: (_ok, fail) => fail({ code: 1 }) };
  assert.deepEqual(await nearMe.requestViewerPoint(refused), { kind: 'denied' });
  assert.match(nearMe.NEAR_PROBLEMS.denied, /Allow it in your browser/);

  const broken = { getCurrentPosition: (_ok, fail) => fail({ code: 2 }) };
  assert.deepEqual(await nearMe.requestViewerPoint(broken), { kind: 'unavailable' });
  assert.deepEqual(await nearMe.requestViewerPoint(null), { kind: 'unavailable' });
});

// ---------- A nearest-first page ----------

/** A Supabase stand-in that records each query and answers with rows. */
function fakeClient(answers) {
  const queries = [];
  return {
    queries,
    from(table) {
      const ops = [['from', table]];
      const query = {};
      ['select', 'range', 'eq', 'gt', 'or', 'ilike', 'in', 'gte', 'lte', 'order', 'not'].forEach((name) => {
        query[name] = (...args) => { ops.push([name, ...args]); return query; };
      });
      queries.push(ops);
      query.then = (resolve, reject) => Promise.resolve(answers(ops)).then(resolve, reject);
      return query;
    },
  };
}

const search = { side: 'stays', q: '', category: 'all', guests: '', path: [] };

test('a page of Near me: the box narrows it, distance orders it, only its own rows are read in full', async () => {
  const points = [
    { id: 'far', approx_lat: -1.6, approx_lng: 37.1 },
    { id: 'nearest', approx_lat: -1.285, approx_lng: 36.815 },
    { id: 'middle', approx_lat: -1.345, approx_lng: 36.885 },
  ];
  const client = fakeClient((ops) => {
    const select = ops.find(([name]) => name === 'select');
    const columns = select ? String(select[1]) : '';
    if (columns.startsWith('id,approx_lat,approx_lng')) return { data: points, error: null, count: points.length };
    return { data: [{ id: 'middle', title: 'Middle' }, { id: 'nearest', title: 'Nearest' }], error: null, count: 2 };
  });

  const page = await marketplace.fetchListingPage(client, search, 1, 2, new Date('2026-12-02T00:00:00Z'), [], NAIROBI);

  // Two requests: the points in the box, then this page's cards.
  assert.equal(client.queries.length, 2);
  const scan = client.queries[0];
  const names = (ops) => ops.map(([name]) => name);
  assert.deepEqual(names(scan).filter((name) => name === 'gte' || name === 'lte'), ['gte', 'lte', 'gte', 'lte'], 'the box, in the database');
  const bounds = scan.filter(([name]) => name === 'gte' || name === 'lte').map(([, column]) => column);
  assert.deepEqual(bounds, ['approx_lat', 'approx_lat', 'approx_lng', 'approx_lng']);
  assert.ok(names(scan).includes('range'), 'the scan is still bounded');

  // The cards are fetched by id, and come back nearest first whatever order the rows arrived in.
  const cards = client.queries[1];
  const ids = cards.find(([name]) => name === 'in');
  assert.deepEqual(ids[2], ['nearest', 'middle']);
  assert.deepEqual(page.listings.map((listing) => listing.id), ['nearest', 'middle']);
  assert.equal(page.total, 3, 'the pager counts every place in range');
});

test('the second page of Near me continues where the first stopped', async () => {
  const points = [
    { id: 'c', approx_lat: -1.45, approx_lng: 36.95 },
    { id: 'a', approx_lat: -1.287, approx_lng: 36.818 },
    { id: 'b', approx_lat: -1.33, approx_lng: 36.86 },
  ];
  const client = fakeClient((ops) => {
    const columns = String((ops.find(([name]) => name === 'select') || [])[1] || '');
    if (columns.startsWith('id,approx_lat,approx_lng')) return { data: points, error: null, count: 3 };
    return { data: [{ id: 'c' }], error: null, count: 1 };
  });
  const page = await marketplace.fetchListingPage(client, search, 2, 2, new Date('2026-12-02T00:00:00Z'), [], NAIROBI);
  assert.deepEqual(client.queries[1].find(([name]) => name === 'in')[2], ['c'], 'the third nearest');
  assert.deepEqual(page.listings.map((listing) => listing.id), ['c']);
});

test('an ordinary page is untouched: no box, one request, the usual order', async () => {
  const client = fakeClient(() => ({ data: [{ id: 'L1' }], error: null, count: 1 }));
  await marketplace.fetchListingPage(client, search, 1, 12, new Date('2026-12-02T00:00:00Z'), []);
  assert.equal(client.queries.length, 1);
  assert.equal(client.queries[0].some(([name]) => name === 'gte' || name === 'lte'), false, 'no box when Near me is off');
  // The photo order is an embedded-resource order, not one of the page's row orders.
  const order = client.queries[0]
    .filter(([name, , options]) => name === 'order' && !(options && options.referencedTable))
    .map(([, column]) => column);
  assert.deepEqual(order, ['tier_rank', 'live_since']);
});

test('the card query reads the public cell, and a near page is cached apart', () => {
  assert.match(marketplace.MARKETPLACE_SELECT, /approx_lat,approx_lng/);
  const plain = marketplace.pageKey(search, 1, 12, []);
  const near = marketplace.pageKey(search, 1, 12, [], NAIROBI);
  assert.notEqual(plain, near, 'Near me results must not be served as the ordinary page');
  // A step of a few metres is the same page.
  assert.equal(marketplace.pageKey(search, 1, 12, [], { lat: NAIROBI.lat + 0.0001, lng: NAIROBI.lng }), near);
  assert.notEqual(marketplace.pageKey(search, 1, 12, [], MOMBASA), near);
});

test('the page asks only on a tap, keeps distance order, and says when nothing is near', () => {
  const page = read('components', 'marketplace', 'MarketplacePage.tsx');
  assert.match(page, /onClick=\{toggleNear\}/);
  assert.match(page, /requestViewerPoint\(\)/, 'asked when the button is tapped, never on load');
  assert.match(page, /useEffect\(\(\) => \{ setNear\(readViewerPoint\(user\?\.id \|\| null\)\); \}, \[user\?\.id\]\);/, 'a fix this tab already has');
  assert.match(page, /near \? listings : orderListings\(listings, active, preferred\)/, 'the usual ranking would undo the distance order');
  assert.match(page, /distance=\{distanceLabel\(listingDistanceKm\(listing, near\)\)\}/);
  assert.match(page, /Nothing nearby yet/);
  assert.match(page, /forgetViewerPoint\(user\?\.id \|\| null\)/, 'turning it off forgets where they are');
  assert.match(page, /fetchListingPage\(client, search, page, pageSize, undefined, preferred, near\)/);

  const card = read('components', 'marketplace', 'MarketplaceCard.tsx');
  assert.match(card, /\{distance && <span className="card-loc-distance">\{distance\}<\/span>\}/);
  assert.match(read('components', 'listings', 'listingCardStyles.ts'), /\.card-loc-distance\{/);
});
