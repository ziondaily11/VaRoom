const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { loadTs } = require('./helpers/loadTs');

const clientRoot = path.resolve(__dirname, '..');
const spaces = loadTs(path.join(clientRoot, 'lib', 'landing', 'featuredSpaces.ts'));

const row = (overrides = {}) => ({
  id: 'l1',
  title: 'Garden Cottage',
  description: '  Quiet   cottage\nnear the park ',
  category: 'airbnb',
  listing_photos: [{ storage_path: 'photos/production/listing-photos/a.jpg' }],
  listing_booking_details: [{ price_amount: 4500, price_unit: 'night' }],
  ...overrides,
});

test('the five niches, offices and shops together, airbnbs in the middle', () => {
  assert.deepEqual(spaces.SPACE_NICHES.map((n) => n.id), ['property', 'office', 'airbnb', 'venue', 'hotel']);
  assert.deepEqual(spaces.SPACE_NICHES.find((n) => n.id === 'office').categories, ['office', 'shop']);
});

test('prices: per unit, sale prices, readable units, none', () => {
  assert.deepEqual(spaces.priceParts([{ price_amount: 4500, price_unit: 'night' }], 'airbnb'), { price: 'KSh 4,500', priceUnit: '/ night' });
  assert.deepEqual(spaces.priceParts({ price_amount: 350, price_unit: 'sq_ft' }, 'office'), { price: 'KSh 350', priceUnit: '/ sq ft' });
  assert.deepEqual(
    spaces.priceParts({ listing_purpose: 'sale', sale_price_amount: 12000000, sale_price_mode: 'starting' }, 'property'),
    { price: 'From KSh 12,000,000', priceUnit: '' },
  );
  assert.deepEqual(spaces.priceParts({ price_amount: null }, 'venue'), { price: null, priceUnit: '' });
  assert.deepEqual(spaces.priceParts({ price_amount: 0, price_unit: 'day' }, 'venue'), { price: null, priceUnit: '' });
  assert.deepEqual(spaces.priceParts(null, 'hotel'), { price: null, priceUnit: '' });
});

test('a card shows the title, the host summary, the price and opens the listing', () => {
  const niche = spaces.SPACE_NICHES.find((n) => n.id === 'airbnb');
  const card = spaces.toFeaturedSpace(niche, row());
  assert.equal(card.label, 'Airbnbs');
  assert.equal(card.href, '/booking?listing=l1');
  assert.equal(card.listing.title, 'Garden Cottage');
  assert.equal(card.listing.summary, 'Quiet cottage near the park');
  assert.equal(card.listing.price, 'KSh 4,500');
  assert.equal(card.listing.photoUrl, '/api/photos/listing-photos/photos/production/listing-photos/a.jpg?w=800');
});

test('a niche with no listing links to its category, on its own side', () => {
  const niche = spaces.SPACE_NICHES.find((n) => n.id === 'office');
  assert.deepEqual(spaces.toFeaturedSpace(niche, null), { slot: 'office', niche: 'office', label: 'Offices & Shops', listing: null, href: '/properties?category=office' });
  assert.equal(spaces.toFeaturedSpace(spaces.SPACE_NICHES.find((n) => n.id === 'airbnb'), null).href, '/stays?category=airbnb');
});

test('picks the newest titled listing whose photo loads', async () => {
  const photoUrlOf = (r) => (r.listing_photos[0] ? `https://storage.example/${r.id}.jpg` : null);
  const rows = [
    row({ id: 'junk', title: 'test' }),
    row({ id: 'nophoto', listing_photos: [] }),
    row({ id: 'broken' }),
    row({ id: 'good' }),
  ];
  const picked = await spaces.pickListing(rows, photoUrlOf, async (url) => !url.includes('broken'));
  assert.equal(picked.row.id, 'good');
  assert.equal(picked.photoUrl, 'https://storage.example/good.jpg');

  // No listing with a working photo: none is picked (never one without a photo).
  assert.equal(await spaces.pickListing([row({ id: 'a' }), row({ id: 'b', listing_photos: [] })], photoUrlOf, async () => false), null);

  assert.equal(await spaces.pickListing([], photoUrlOf), null);
});

const nicheOf = (id) => spaces.SPACE_NICHES.find((n) => n.id === id);
const listingsOf = (id, count, total = count) => ({
  niche: nicheOf(id),
  rows: Array.from({ length: count }, (_, i) => row({
    id: `${id}-${i + 1}`,
    category: nicheOf(id).categories[0],
    listing_photos: [{ storage_path: `photos/production/listing-photos/${id}-${i + 1}.jpg` }],
  })),
  total,
});
// Every photo loads unless a test says otherwise (no network in tests).
const allLoad = async () => true;
const cardsSummary = (cards) => cards.map((c) => [c.slot, c.niche, c.listing ? c.listing.id : null]);

test('an empty niche shows a second listing from the niche with the most listings', async () => {
  const cards = await spaces.buildFeaturedSpaces([
    listingsOf('property', 2, 2),
    listingsOf('office', 1, 1),
    listingsOf('airbnb', 3, 40),
    listingsOf('venue', 0, 0),
    listingsOf('hotel', 2, 9),
  ], null, allLoad);
  assert.deepEqual(cardsSummary(cards), [
    ['property', 'property', 'property-1'],
    ['office', 'office', 'office-1'],
    ['airbnb', 'airbnb', 'airbnb-1'],
    ['venue', 'airbnb', 'airbnb-2'],
    ['hotel', 'hotel', 'hotel-1'],
  ]);
  // The borrowed card keeps its own category and opens its own listing.
  assert.equal(cards[3].label, 'Airbnbs');
  assert.equal(cards[3].href, '/booking?listing=airbnb-2');
});

test('a niche whose listings have no working photo borrows too', async () => {
  const cards = await spaces.buildFeaturedSpaces([
    listingsOf('property', 2, 2),
    listingsOf('office', 1, 1),
    listingsOf('airbnb', 3, 40),
    listingsOf('venue', 1, 1),
    listingsOf('hotel', 1, 9),
  ], null, async (url) => !url.includes('venue'));
  assert.deepEqual(cardsSummary(cards)[3], ['venue', 'airbnb', 'airbnb-2']);
  assert.ok(cards.every((c) => c.listing && c.listing.photoUrl));
});

test('several empty niches borrow without repeating a listing, largest niche first', async () => {
  const cards = await spaces.buildFeaturedSpaces([
    listingsOf('property', 0, 0),
    listingsOf('office', 0, 0),
    listingsOf('airbnb', 2, 12),
    listingsOf('venue', 0, 0),
    listingsOf('hotel', 2, 5),
  ], null, allLoad);
  assert.deepEqual(cardsSummary(cards), [
    ['property', 'airbnb', 'airbnb-2'],
    ['office', 'hotel', 'hotel-2'],
    ['airbnb', 'airbnb', 'airbnb-1'],
    ['hotel', 'hotel', 'hotel-1'],
  ]);
  // Nothing left to borrow for the venue slot: it is left out, never shown without a photo.
  const ids = cards.map((c) => c.listing.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('each card gets more listings of its niche to rotate through, dealt fairly', async () => {
  const checked = [];
  const cards = await spaces.buildFeaturedSpaces([
    listingsOf('property', 2, 2),
    listingsOf('office', 1, 1),
    listingsOf('airbnb', 7, 40),
    listingsOf('venue', 0, 0),
    listingsOf('hotel', 3, 9),
  ], null, async (url) => { checked.push(url); return !url.includes('airbnb-5'); });
  const alternates = cards.map((c) => [c.slot, (c.alternates || []).map((slide) => slide.listing.id)]);
  assert.deepEqual(alternates, [
    ['property', ['property-2']],
    ['office', []],
    // airbnb-5's photo is broken, so it is skipped.
    ['airbnb', ['airbnb-3', 'airbnb-6']],
    // The borrowed card rotates through more of the niche it borrowed from.
    ['venue', ['airbnb-4', 'airbnb-7']],
    ['hotel', ['hotel-2', 'hotel-3']],
  ]);
  // No listing appears twice anywhere in the row.
  const ids = cards.flatMap((c) => [c.listing.id, ...(c.alternates || []).map((slide) => slide.listing.id)]);
  assert.equal(new Set(ids).size, ids.length);
  // Every slide has a photo and opens its own listing.
  const slide = cards[4].alternates[0];
  assert.equal(slide.href, '/booking?listing=hotel-2');
  assert.match(slide.listing.photoUrl, /hotel-2\.jpg/);
  // Each photo is checked once, however often it is considered.
  assert.equal(new Set(checked).size, checked.length);
  assert.ok(cards.every((c) => (c.alternates || []).length <= spaces.SLIDES_PER_CARD - 1));
});

test('build-time photo check: only a definite failure rules a photo out', async () => {
  const seen = [];
  const fetcher = (status) => async (url) => { seen.push(url); return { ok: status < 400 }; };
  assert.equal(await spaces.photoLoadsAtBuild('https://storage.example/a.jpg', fetcher(400)), false);
  assert.equal(await spaces.photoLoadsAtBuild('https://storage.example/a.jpg', fetcher(200)), true);
  // /api/photos URLs are checked against the API the site rewrites /api to.
  assert.equal(await spaces.photoLoadsAtBuild('/api/photos/listing-photos/x.jpg?w=800', fetcher(404)), false);
  assert.equal(seen.at(-1), 'https://server-4jlx.onrender.com/api/photos/listing-photos/x.jpg?w=800');
  // A one-byte download, not HEAD (signed R2 addresses answer HEAD with 403).
  let init = null;
  await spaces.photoLoadsAtBuild('/api/photos/a.jpg', async (_url, options) => { init = options; return { ok: true }; });
  assert.equal(init.method, undefined);
  assert.equal(init.headers.Range, 'bytes=0-0');
  // An answer that is not an image (an error page) rules the photo out.
  const answer = (type) => async () => ({ ok: true, headers: { get: () => type } });
  assert.equal(await spaces.photoLoadsAtBuild('/api/photos/a.jpg', answer('application/json')), false);
  assert.equal(await spaces.photoLoadsAtBuild('/api/photos/a.jpg', answer('image/webp')), true);
  // A timeout or network error (the API waking up) keeps the photo.
  assert.equal(await spaces.photoLoadsAtBuild('/api/photos/listing-photos/x.jpg', async () => { throw new Error('timeout'); }), true);
});

test('a niche whose query fails borrows like an empty one', async () => {
  const totals = { property: 6, office: 1, airbnb: 2, hotel: 1 };
  const query = () => {
    const chain = {
      select: () => chain, in: (_c, values) => { chain.values = values; return chain; }, eq: () => chain, gt: () => chain, or: () => chain, order: () => chain,
      range: async () => {
        const id = chain.values[0];
        if (id === 'venue') return { data: null, error: { message: 'boom' }, count: null };
        const rows = Array.from({ length: Math.min(totals[id], 2) }, (_, i) => row({ id: `${id}-${i + 1}`, category: id }));
        return { data: rows, error: null, count: totals[id] };
      },
    };
    return chain;
  };
  const warn = console.warn;
  console.warn = () => {};
  try {
    const result = await spaces.fetchFeaturedSpaces({ from: query, storage: { from: () => ({ getPublicUrl: () => ({ data: { publicUrl: '' } }) }) } }, allLoad);
    assert.deepEqual(cardsSummary(result), [
      ['property', 'property', 'property-1'],
      ['office', 'office', 'office-1'],
      ['airbnb', 'airbnb', 'airbnb-1'],
      ['venue', 'property', 'property-2'],
      ['hotel', 'hotel', 'hotel-1'],
    ]);
  } finally {
    console.warn = warn;
  }
});

function renderSection(spaceList) {
  const Link = ({ href, children, ...props }) => React.createElement('a', { href, ...props }, children);
  const styles = new Proxy({}, { get: (_t, key) => String(key) });
  const { SpacesSection } = loadTs(path.join(clientRoot, 'components', 'landing', 'SpacesSection.tsx'), {
    mocks: { 'next/link': { __esModule: true, default: Link }, './SpacesSection.module.css': { __esModule: true, default: styles } },
  });
  return renderToStaticMarkup(React.createElement(SpacesSection, { spaces: spaceList }));
}

test('the section: centred heading, middle card first in focus, cards fanned around it', () => {
  const list = spaces.SPACE_NICHES.map((niche) => spaces.toFeaturedSpace(niche, row({ id: niche.id, category: niche.categories[0] })));
  const html = renderSection(list);
  assert.match(html, /<h2[^>]*id="spaces-heading"/);
  assert.match(html, /Discover <em>Spaces for<\/em>/);
  const order = [...html.matchAll(/data-offset="(-?\d)"/g)].map((m) => Number(m[1]));
  assert.deepEqual(order, [-2, -1, 0, 1, 2]);
  // Title, category, summary and price on the card; Explore opens the listing.
  assert.match(html, /Garden Cottage[\s\S]*Airbnbs[\s\S]*Quiet cottage near the park[\s\S]*KSh 4,500/);
  assert.match(html, /href="\/booking\?listing=airbnb"/);
  // Explore is followed by an arrow, hidden from screen readers.
  assert.match(html, /href="\/booking\?listing=airbnb"[^>]*><span>Explore<\/span><svg[^>]*aria-hidden="true"/);
  // Rendered visible on the server: the entrance only hides cards once script runs.
  assert.doesNotMatch(html, /entranceWaiting|entrancePlaying/);
  assert.match(html, /href="\/marketplace"[^>]*>View more spaces/);
});

test('no eyebrow above the headline', () => {
  const list = spaces.SPACE_NICHES.map((niche) => spaces.toFeaturedSpace(niche, row({ id: niche.id, category: niche.categories[0] })));
  assert.doesNotMatch(renderSection(list), /The spaces/i);
});

test('only cards with a photo are rendered; a missing price says so', () => {
  const list = spaces.SPACE_NICHES.map((niche) => spaces.toFeaturedSpace(niche, niche.id === 'venue'
    ? null
    : row({ id: niche.id, category: niche.categories[0], ...(niche.id === 'hotel' ? { listing_photos: [] } : {}), listing_booking_details: [{ price_amount: null }] })));
  const html = renderSection(list);
  assert.equal((html.match(/<article/g) || []).length, 3);
  assert.equal((html.match(/<img/g) || []).length, 3);
  assert.doesNotMatch(html, /Event Venues|Hotels/);
  assert.match(html, /Price on request/);
});

test('a rotating card renders its first listing; a card whose first has no photo shows its next', () => {
  const niche = spaces.SPACE_NICHES.find((n) => n.id === 'hotel');
  const slideFor = (id) => ({ listing: { id, title: `Hotel ${id}`, summary: '', photoUrl: `https://storage.example/${id}.jpg`, price: null, priceUnit: '' }, href: `/booking?listing=${id}` });
  const card = { ...spaces.toFeaturedSpace(niche, row({ id: 'h1', title: 'First Hotel', category: 'hotel' })), alternates: [slideFor('h2'), slideFor('h3')] };
  const html = renderSection([card]);
  assert.match(html, /First Hotel/);
  assert.doesNotMatch(html, /Hotel h2|Hotel h3/);
  assert.equal((html.match(/<img/g) || []).length, 1);

  const noPhoto = { ...spaces.toFeaturedSpace(niche, row({ id: 'h1', category: 'hotel', listing_photos: [] })), alternates: [slideFor('h2')] };
  const next = renderSection([noPhoto]);
  assert.match(next, /Hotel h2/);
  assert.match(next, /href="\/booking\?listing=h2"/);
});

test('an empty list renders nothing', () => {
  assert.equal(renderSection([]), '');
});

const { createSpacePool } = loadTs(path.join(clientRoot, 'lib', 'landing', 'spacePool.ts'));
const slide = (id) => ({ listing: { id, title: id, summary: '', photoUrl: `https://x/${id}.jpg`, price: null, priceUnit: '' }, href: `/booking?listing=${id}` });

test('the pool hands out each listing once, fetches only when asked, and shares one fetch', async () => {
  const calls = [];
  const pages = { 0: { slides: [slide('a'), slide('b'), slide('shown')], hasMore: true }, 1: { slides: [slide('c'), slide('d')], hasMore: false } };
  const pool = createSpacePool(async (niche, page) => { calls.push([niche, page]); return pages[page]; }, ['shown']);
  assert.deepEqual(calls, [], 'nothing is fetched until a card asks');
  const [first, second] = await Promise.all([pool.take('property', 2), pool.take('property', 2)]);
  assert.deepEqual([...first, ...second].map((s) => s.listing.id), ['a', 'b', 'c', 'd'], 'no listing twice, the one already on the page skipped');
  assert.deepEqual(calls, [['property', 0], ['property', 1]], 'one fetch per page, however many ask');
  assert.equal(pool.exhausted('property'), true);
  assert.equal(pool.exhausted('hotel'), false, 'another niche is untouched');
  assert.deepEqual(await pool.take('property', 2), []);
});

test('a failed fetch gives nothing now and is not retried for 30 seconds', async () => {
  let now = 1000;
  let calls = 0;
  const pool = createSpacePool(async () => { calls += 1; throw new Error('down'); }, [], () => now);
  assert.deepEqual(await pool.take('venue', 4), []);
  assert.deepEqual(await pool.take('venue', 4), []);
  assert.equal(calls, 1, 'no hammering');
  assert.equal(pool.exhausted('venue'), false, 'not out of listings, only unreachable');
  now += 31000;
  await pool.take('venue', 4);
  assert.equal(calls, 2);
});

test('a page of the endpoint has the same rules as the cards, never an unchecked failure', async () => {
  const rows = [row({ id: 'p1', category: 'property' }), row({ id: 'p2', category: 'property', listing_photos: [] }), row({ id: 'p3', category: 'property' })];
  let range;
  const query = (answer) => {
    const chain = { select: () => chain, in: () => chain, eq: () => chain, gt: () => chain, or: () => chain, order: () => chain, range: async (a, b) => { range = [a, b]; return answer; } };
    return { from: () => chain, storage: { from: () => ({ getPublicUrl: () => ({ data: { publicUrl: '' } }) }) } };
  };
  const niche = spaces.SPACE_NICHES[0];
  const page = await spaces.fetchSpacePage(query({ data: rows, error: null, count: 30 }), niche, 2);
  assert.deepEqual(range, [16, 23], 'page 2 of 8');
  assert.deepEqual(page.slides.map((s) => s.listing.id), ['p1', 'p3'], 'a listing without a photo is left out');
  assert.equal(page.hasMore, true);
  assert.equal((await spaces.fetchSpacePage(query({ data: rows, error: null, count: 19 }), niche, 2)).hasMore, false);
  const end = await spaces.fetchSpacePage(query({ data: null, error: { code: 'PGRST103', message: 'Requested range not satisfiable' }, count: null }), niche, 9);
  assert.deepEqual(end, { slides: [], hasMore: false }, 'past the last listing is the end, not a failure');
  const warn = console.warn;
  console.warn = () => {};
  try {
    await assert.rejects(spaces.fetchSpacePage(query({ data: null, error: { message: 'boom' }, count: null }), niche, 0), /unavailable/);
  } finally { console.warn = warn; }
});

test('the endpoint is cached by the CDN and refuses bad input', () => {
  const api = require('node:fs').readFileSync(path.join(clientRoot, 'pages', 'api', 'landing', 'spaces.ts'), 'utf8');
  assert.match(api, /public, s-maxage=300, stale-while-revalidate=3600/);
  assert.match(api, /spaceNicheById\(req\.query\.niche\)/);
  assert.match(api, /status\(422\)/);
  assert.match(api, /setHeader\('Cache-Control', 'no-store'\);\s*res\.status\(503\)/, 'a failure is never cached');
});

test('cards advance when they wrap, refill early, and are taller on phones', () => {
  const fs = require('node:fs');
  const tsx = fs.readFileSync(path.join(clientRoot, 'components', 'landing', 'SpacesSection.tsx'), 'utf8');
  assert.match(tsx, /Math\.abs\(offsetOf\(i, to, total\) - offsetOf\(i, from, total\)\) > 1\) advance\(card\.slot\)/);
  assert.match(tsx, /moveTo\(space\.slot\)/, 'pressing a side card wraps cards too');
  assert.match(tsx, /card\.slides\.length - 1 - at <= LOW_WATER\) refill\(card\)/);
  assert.match(tsx, /controller\.abort\(\)/, 'stops with the page');
  assert.match(fs.readFileSync(path.join(clientRoot, 'components', 'landing', 'SpacesSection.module.css'), 'utf8'), /@media \(max-width: 560px\) \{\s*\.stage \{ --card-w: min\(72vw, 280px\); --card-h: 440px;/);
});
