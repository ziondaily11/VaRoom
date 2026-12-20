// The Discover feeds' performance system (lib/discover): keyset pages from the
// shared listing-feed cache, the rendering window's decisions, progressive
// media, the scroll anchor search, and the phone viewer's retained videos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');
const cursor = loadTs(path.join(root, 'lib', 'discover', 'feedCursor.ts'));
const media = loadTs(path.join(root, 'lib', 'discover', 'feedMedia.ts'));
const feedWindow = loadTs(path.join(root, 'lib', 'discover', 'feedWindow.ts'));

// ---------- Keyset pages ----------

test('the cursor continues after the last listing shown, newest posted first, with quoted values', () => {
  const row = { id: 'b7a0-uuid', created_at: '2026-01-01T00:00:00+00:00', live_since: '2026-11-01T10:00:00.123+00:00' };
  assert.equal(cursor.feedCursorFilter(row), 'live_since.lt."2026-11-01T10:00:00.123+00:00",and(live_since.eq."2026-11-01T10:00:00.123+00:00",id.lt."b7a0-uuid")');
  assert.equal(cursor.feedCursorFilter(row, 'created_at'), 'created_at.lt."2026-01-01T00:00:00+00:00",and(created_at.eq."2026-01-01T00:00:00+00:00",id.lt."b7a0-uuid")', "a host's own listings: by created");
  assert.equal(cursor.feedCursorFilter(null), null);
  assert.equal(cursor.feedCursorFilter({ id: 'x', created_at: '2026-01-01' }), null, 'no live_since (a page cached before it was read): offset instead');
  assert.doesNotMatch(cursor.feedCursorFilter({ id: 'a"b', live_since: 't"' }), /a"b|t""/, 'quotes cannot break out of a value');
  assert.equal(cursor.postedAt(row), row.live_since, 'posted when it last came online');
  assert.equal(cursor.postedAt({ created_at: '2026-01-01', live_since: null }), '2026-01-01');
});

function recordingQuery() {
  const ops = [];
  const query = new Proxy({}, { get: (_t, prop) => (...args) => { ops.push([prop, ...args]); return query; } });
  return { query, ops };
}

test('a page after the first uses the cursor when the previous row is known, the offset otherwise', () => {
  const after = { id: 'L12', live_since: '2026-11-01T10:00:00+00:00' };
  let q = recordingQuery();
  cursor.pageAfter(q.query, 12, 12, after);
  assert.deepEqual(q.ops.map(([op]) => op), ['or', 'limit']);
  assert.deepEqual(q.ops[1], ['limit', 12]);
  q = recordingQuery();
  cursor.pageAfter(q.query, 0, 12, after);
  assert.deepEqual(q.ops, [['range', 0, 11]], 'the first page is always the newest');
  q = recordingQuery();
  cursor.pageAfter(q.query, 24, 12, null);
  assert.deepEqual(q.ops, [['range', 24, 35]], 'older cache entries still page by offset');
});

test('Host home asks for rows after the last loaded listing', async () => {
  const hh = loadTs(path.join(root, 'lib', 'hostHome', 'hostHome.ts'));
  const ops = [];
  const chain = new Proxy({}, {
    get(_t, prop) {
      if (prop === 'then') return (resolve) => resolve({ data: [], error: null });
      return (...args) => { ops.push([prop, ...args]); return chain; };
    },
  });
  const after = { id: 'L12', created_at: '2026-01-01T00:00:00+00:00', live_since: '2026-11-01T10:00:00+00:00' };
  await hh.feedFetcher({ from: () => chain }, 'U1', 'stays', 'all', '')(12, 12, after);
  assert.ok(ops.some(([op, filter]) => op === 'or' && /^live_since\.lt\./.test(filter)));
  // An order on an embedded resource (the listing's photos) is not a row order.
  const rowOrdersOf = (list) => list.filter(([op, , options]) => op === 'order' && !(options && options.referencedTable));
  assert.deepEqual(rowOrdersOf(ops).map(([, column, options]) => [column, options.nullsFirst]), [['live_since', false], ['id', undefined]],
    'Discover: newest posted first, so a listing back after being offline is at the top');
  assert.ok(ops.some(([op, column, options]) => op === 'order' && column === 'created_at'
    && options && options.referencedTable === 'listing_photos'),
    "the photos come back in the order the host arranged them in the picker, so [0] is the host's cover");
  assert.ok(ops.some(([op, count]) => op === 'limit' && count === 12));
  assert.ok(!ops.some(([op]) => op === 'range'));

  ops.length = 0;
  await hh.feedFetcher({ from: () => chain }, 'U1', 'mine', 'all', '')(12, 12, after);
  assert.ok(ops.some(([op, filter]) => op === 'or' && /^created_at\.lt\./.test(filter)));
  assert.equal(rowOrdersOf(ops)[0][1], 'created_at', "the host's own listings: newest created first");

  ops.length = 0;
  await hh.feedFetcher({ from: () => chain }, 'U1', 'stays', 'all', 'kilimani')(0, 12, null);
  assert.ok(rowOrdersOf(ops).every(([, column]) => column === 'live_since' || column === 'id'), 'search: newest posted first too');
});

test('the feed cache hands each page fetcher the last listing of the page before (as the server sent it)', async () => {
  const { createListingFeedCache } = loadTs(path.join(root, 'lib', 'listingFeedCache.ts'), { globals: { window: undefined } });
  const cache = createListingFeedCache({ getStorage: () => null, random: () => 0 });
  const rows = Array.from({ length: 30 }, (_, index) => ({ id: `L${index}`, created_at: `2026-10-${String(30 - index).padStart(2, '0')}` }));
  const seen = [];
  const fetcher = async (offset, limit, after) => {
    seen.push([offset, after && after.id]);
    const start = after ? rows.findIndex((row) => row.id === after.id) + 1 : offset;
    return { data: rows.slice(start, start + limit) };
  };
  await cache.fetchPage('k', 0, fetcher);
  await cache.prefetchNext('k', fetcher);
  const last = await cache.prefetchNext('k', fetcher);
  assert.deepEqual(seen, [[0, null], [12, 'L11'], [24, 'L23']]);
  assert.equal(last.items.length, 30);
  assert.equal(new Set(last.items.map((row) => row.id)).size, 30, 'no listing twice');
  assert.equal(last.hasMore, false);
});

test('both feeds page through the cursor', () => {
  const clientHome = read('pages', 'client-home.tsx');
  assert.match(clientHome, /pageAfter\(listingQuery\(\)\.order\('live_since', \{ ascending: false, nullsFirst: false \}\)\.order\('id', \{ ascending: false \}\), offset, limit, after\)/);
  assert.equal((clientHome.match(/order\('live_since', \{ ascending: false, nullsFirst: false \}\)\s*\.order\('id', \{ ascending: false \}\)/g) || []).length, 3,
    'Discover, its search and @username matches: newest posted first');
  assert.match(clientHome, /\{timeAgo\(postedAt\(listing\)\)\}/);
  assert.match(read('components', 'hostHome', 'FeedCard.tsx'), /<div className="card-time">\{timeAgo\(postedAt\(listing\)\)\}<\/div>/, 'Host Home shows the same posted time');
  assert.match(read('lib', 'hostHome', 'hostHome.ts'), /pageAfter\(newest\(withFilters\(listings\(\)\)\), offset, limit, after, order\)/);
});

// ---------- The rendering window ----------

test('cards are mounted near the screen; before the observer reports, only the first few', () => {
  assert.equal(feedWindow.isWindowMounted(undefined, 0, 3), true);
  assert.equal(feedWindow.isWindowMounted(undefined, 3, 3), false);
  assert.equal(feedWindow.isWindowMounted(true, 50, 3), true);
  assert.equal(feedWindow.isWindowMounted(false, 0, 3), false);
});

test('unmounted cards keep their measured height at the same width, else an estimate', () => {
  feedWindow.resetMeasuredHeights();
  feedWindow.rememberHeight('L1', 600.4, 712.6);
  assert.equal(feedWindow.placeholderHeight('L1', 600, 640), 713);
  assert.equal(feedWindow.placeholderHeight('L1', 0, 640), 713, 'width not measured yet: the known height');
  assert.equal(feedWindow.placeholderHeight('L1', 380, 640), 640, 'another width: the estimate');
  assert.equal(feedWindow.placeholderHeight('unknown', 600, 655), 655);
  feedWindow.rememberHeight('L2', 600, 0);
  assert.equal(feedWindow.placeholderHeight('L2', 600, 640), 640, 'zero heights are not kept');
});

test('cards stay mounted about one and a half screens beyond the visible area', () => {
  assert.equal(feedWindow.windowMargin(null, 800), 1200);
  assert.equal(feedWindow.windowMargin({ clientHeight: 900 }, 300), 1350, 'the feed column on wide screens');
  assert.equal(feedWindow.windowMargin(null, 400), 800, 'at least 800px');
});

test('both feeds render every listing through the window and drop their per-card observers', () => {
  const client = read('pages', 'client-home.tsx');
  const host = read('pages', 'host-home.tsx');
  for (const source of [client, host]) {
    assert.match(source, /useFeedScrollRoot\(/);
    assert.match(source, /useFeedWindow\(\{ root: scrollRoot, onNear: onCardNear \}\)/);
    assert.match(source, /feedWindow\.itemProps\(listing\.id, index\)/);
    assert.match(source, /useLoadMore\(\{/);
    assert.doesNotMatch(source, /new IntersectionObserver/);
    assert.doesNotMatch(source, /getBoundingClientRect\(\)\.top (<|<=) window\.innerHeight/, 'no layout read per scroll event');
  }
  assert.match(host, /canLoad: \(\) => lastScroll\.current >= 0 && lastScroll\.current > lastLoadScroll\.current/, 'Host home still waits for the reader to scroll');
});

test('one observer per feed, recreated only with the scroll root, and disconnected on unmount', () => {
  const source = read('lib', 'discover', 'feedWindow.ts');
  assert.equal((source.match(/new IntersectionObserver\(/g) || []).length, 2, 'the cards and the sentinel');
  assert.match(source, /\}, \[root, supported, schedule\]\);/);
  assert.match(source, /return \(\) => \{ observer\.disconnect\(\); intersection\.current = null; \};/);
  assert.match(source, /return \(\) => \{ observer\.disconnect\(\); near\.current = false; \};/);
  assert.match(source, /requestAnimationFrame\(/, 'window changes apply once per frame');
});

test('Client Home asks for like summaries once per listing, not for the whole feed on every page', () => {
  const source = read('pages', 'client-home.tsx');
  assert.match(source, /filter\(\(id\) => !requestedLikeIds\.current\.has\(id\)\)/);
  assert.match(source, /requestedLikeIds\.current\.clear\(\);/, 'reset with the account');
});

// ---------- Progressive media ----------

test('feed photos offer the 480/800/1200 copies; other hosts get none', () => {
  assert.equal(
    media.feedPhotoSrcSet('/api/photos/listing-photos/a/b.jpg?w=1200'),
    '/api/photos/listing-photos/a/b.jpg?w=480 480w, /api/photos/listing-photos/a/b.jpg?w=800 800w, /api/photos/listing-photos/a/b.jpg?w=1200 1200w',
  );
  assert.equal(media.feedPhotoSrcSet('https://x.supabase.co/storage/v1/object/public/a.jpg'), undefined);
  assert.equal(media.previewPhotoUrl('/api/photos/listing-photos/a.jpg?w=1200'), '/api/photos/listing-photos/a.jpg?w=192');
  assert.equal(media.previewPhotoUrl('https://elsewhere/a.jpg'), 'https://elsewhere/a.jpg');
});

test('a carousel loads the shown photo and its neighbours; the first card is fetched first', () => {
  assert.deepEqual([0, 1, 2, 3].map((index) => media.isSlideNear(index, 1)), [true, true, true, false]);
  assert.deepEqual(media.feedImageHints(true), { loading: 'eager', decoding: 'async', fetchPriority: 'high' });
  assert.deepEqual(media.feedImageHints(false), { loading: 'lazy', decoding: 'async' });
});

test('Client Home paints no backdrop at all: the photo is cropped to the stage', () => {
  const source = read('pages', 'client-home.tsx');
  const styles = read('pages', 'ClientHome.module.css');
  const host = read('components', 'hostHome', 'hostHomeStyles.ts');
  // A blurred copy of every slide was the most expensive layer in the feed.
  assert.doesNotMatch(source, /backgroundImage|mediaAmbient/);
  for (const sheet of [styles, host]) assert.doesNotMatch(sheet, /blur\(24px\)/);
  // Nothing is measured per photo any more, so nothing has to be re-measured.
  assert.doesNotMatch(source, /calculateMediaFrames|naturalSizes/);
  // Both feeds share one carousel, so there is one answer to what a slide loads:
  // the <img> stays, and only a near slide is given a source.
  const carousel = read('components', 'media', 'MediaCarousel.tsx');
  assert.match(carousel, /src=\{near && !isFailed \? photo\.url : undefined\}/);
});

test('Host home slides keep their <img> for sizing but only near ones have a source', () => {
  const card = read('components', 'hostHome', 'FeedCard.tsx');
  const carousel = read('components', 'media', 'MediaCarousel.tsx');
  assert.match(carousel, /src=\{near && !isFailed \? photo\.url : undefined\}/);
  assert.match(carousel, /element\.complete && element\.getAttribute\('src'\)/, 'an <img> without a source is not counted as loaded');
  assert.match(card, /retainKey=\{listing\.id\}/);
  assert.doesNotMatch(card, /import VideoPlayer from/, 'the player loads on demand');
});

// ---------- Scroll anchor ----------

test('the saved scroll anchor is found by binary search, with the same result as a scan', () => {
  const { captureScrollPosition } = loadTs(path.join(root, 'lib', 'clientHomeScroll.ts'));
  let measured = 0;
  const cards = Array.from({ length: 2000 }, (_, index) => ({
    dataset: { media: `L${index}` },
    getBoundingClientRect() { measured += 1; const top = index * 500 - 600000; return { top, bottom: top + 500 }; },
  }));
  const feed = { scrollTop: 600000, clientHeight: 700, getBoundingClientRect: () => ({ top: 100, bottom: 800 }), querySelectorAll: () => cards };
  const position = captureScrollPosition({ matchMedia: () => ({ matches: false }), innerHeight: 900, scrollY: 0 }, feed);
  assert.equal(position.anchorId, 'L1200');
  assert.equal(position.anchorOffset, -100);
  assert.ok(measured < 40, `measured ${measured} cards`);
  const none = captureScrollPosition({ matchMedia: () => ({ matches: false }), innerHeight: 900, scrollY: 0 }, { ...feed, querySelectorAll: () => [] });
  assert.equal(none.anchorId, null);
});

// ---------- Phone viewer ----------

test('an unmounted feed video stays in the phone viewer, in feed order, until the feed changes', async () => {
  const playback = loadTs(path.join(root, 'lib', 'media', 'videoPlayback.ts'), { globals: { window: { setTimeout: (fn) => fn() } } });
  playback.resetPlayers();
  const element = () => ({ isConnected: true, getClientRects: () => [{}], compareDocumentPosition: () => 4 });
  const first = playback.registerPlayer({ element: element(), video: null, src: 'a', poster: null, details: null, inViewer: false, retainKey: 'L1', order: 0 });
  const second = playback.registerPlayer({ element: element(), video: null, src: 'b', poster: null, details: null, inViewer: false, retainKey: 'L2', order: 1 });
  playback.retainPlayer(first.id);
  assert.deepEqual(playback.viewerEntries().map((entry) => entry.src), ['a', 'b']);
  const again = playback.registerPlayer({ element: element(), video: null, src: 'a2', poster: null, details: null, inViewer: false, retainKey: 'L1', order: 0 });
  assert.deepEqual(playback.viewerEntries().map((entry) => entry.src), ['a2', 'b'], 'a returning card replaces its kept entry');
  playback.retainPlayer(again.id);
  playback.retainPlayer(second.id);
  playback.releaseRetainedPlayers();
  assert.deepEqual(playback.viewerEntries(), []);
  const plain = playback.registerPlayer({ element: element(), video: null, src: 'p', poster: null, details: null, inViewer: false });
  playback.retainPlayer(plain.id);
  assert.deepEqual(playback.viewerEntries(), [], 'players outside a windowed feed unregister as before');
});

// ---------- Popular destinations ----------

test('Popular destinations is gone from Client Home, and asks the server for nothing', () => {
  const page = read('pages', 'client-home.tsx');
  assert.doesNotMatch(page, /destination/i, 'no destinations row, state, card or request is left');
  assert.doesNotMatch(page, /\.ilike\('location_text', `%\$\{city\}%`\)/);
  assert.equal(fs.existsSync(path.join(root, 'lib', 'clientHome', 'destinations.ts')), false);
  assert.equal(fs.existsSync(path.join(root, 'public', 'assets', 'destinations')), false);
});

// ---------- The video crop rule ----------

test('a video is cropped to the stage only when the crop costs a third or less', () => {
  // Every shape a phone records fills the 4:5 stage like a photo.
  assert.equal(media.videoCropFits(1080, 1920), true, '9:16 loses 30% of its height');
  assert.equal(media.videoCropFits(720, 1280), true);
  assert.equal(media.videoCropFits(1080, 1440), true, '3:4');
  assert.equal(media.videoCropFits(1080, 1080), true, 'square');
  assert.equal(media.videoCropFits(1200, 1000), true, '1.2, the widest that still fits');
  // Wider than that, cover would throw away too much to be worth it.
  assert.equal(media.videoCropFits(1440, 1080), false, '4:3 would lose 40% of its width');
  assert.equal(media.videoCropFits(1920, 1080), false, '16:9 would lose 55%');
  assert.equal(media.videoCropFits(1080, 2400), false, 'a video taller than 1:2 loses too much height');
  // An unknown shape is shown whole rather than cropped on a guess: a stored
  // size can be the unrotated encoding of a portrait video.
  assert.equal(media.videoCropFits(null, null), false);
  assert.equal(media.videoCropFits(0, 0), false);
  assert.equal(media.videoCropFits(1080, undefined), false);
});

test('the player decides the fit from the file itself when it can', () => {
  const player = read('components', 'media', 'VideoPlayer.tsx');
  // The stored size is the first answer; the file's own size is the last.
  assert.match(player, /const \[cover, setCover\] = useState\(\(\) => videoCropFits\(width, height\)\);/);
  assert.match(player, /if \(video\.videoWidth > 0\) setCover\(videoCropFits\(video\.videoWidth, video\.videoHeight\)\);/);
  // Shown whole, it stands on a wash of its own first frame, from the 192px copy.
  assert.match(player, /const ambient = !cover && !inViewer && poster \? previewPhotoUrl\(poster\) : '';/);
  assert.match(player, /className="varoom-video-ambient"/);
});

test('the carousel track is promoted only while a finger is on it', () => {
  const carousel = read('components', 'media', 'MediaCarousel.tsx');
  const styles = read('components', 'media', 'mediaCarouselStyles.ts');
  // As a standing rule this held one compositing layer per card in the feed.
  assert.doesNotMatch(styles, /will-change/);
  assert.match(carousel, /drag !== null \? \{ transition: 'none', willChange: 'transform' \}/);
});
