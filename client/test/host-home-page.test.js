const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');
const hh = loadTs(path.join(root, 'lib', 'hostHome', 'hostHome.ts'));

test('feed: the cache keys carry the side (or mine); ?view= picks Home, Saved or My Listings', () => {
  assert.equal(hh.feedKey('U1', 'stays', 'all', 'Mombasa'), 'host:U1:stays:all:mombasa');
  assert.equal(hh.feedKey('U1', 'properties', 'all', ''), 'host:U1:properties:all:');
  assert.equal(hh.feedKey('U1', 'mine', 'hotel', ''), 'host:U1:mine:hotel:');
  assert.equal(hh.scrollKey('host:U1:stays:all:'), 'varoom:listings:scroll:host:U1:stays:all:');
  assert.equal(hh.viewFromQuery('saved'), 'home', 'Saved moved to Profile → Saved');
  assert.equal(hh.viewFromQuery('my-listings'), 'my-listings');
  assert.equal(hh.viewFromQuery('anything'), 'home');
});

test('both homes draw the side’s picture tiles, with no drill-down; My Listings keeps every category', () => {
  const tiles = loadTs(path.join(root, 'lib', 'marketplace', 'categoryTiles.ts'));
  // Home follows the side. Property is whole: the Marketplace splits it into Buy and Rent, the homes do not.
  assert.deepEqual(tiles.HOME_SIDE_TILES.stays.map((tile) => tile.label), ['All', 'Airbnbs', 'Hotels', 'Event Venues']);
  assert.deepEqual(tiles.HOME_SIDE_TILES.properties.map((tile) => tile.label), ['All', 'Property', 'Offices', 'Shops']);
  // A host's own spaces: the seven, unchanged.
  assert.deepEqual(tiles.HOME_CATEGORY_TILES.map((tile) => tile.label), ['All', 'Airbnbs', 'Hotels', 'Event Venues', 'Offices', 'Shops', 'Property']);
  const every = [...tiles.HOME_CATEGORY_TILES, ...tiles.HOME_SIDE_TILES.stays, ...tiles.HOME_SIDE_TILES.properties];
  assert.deepEqual(every.filter((tile) => !tile.image), [], 'every home tile has a photo');
  // The same photo per category on the homes and the Marketplace.
  for (const tile of every) assert.equal(tile.image, tiles.CATEGORY_IMAGES[tile.value]);

  const row = read('components', 'marketplace', 'HomeCategoryRow.tsx');
  assert.match(row, /<CategoryStrip label=\{`\$\{SIDES\[side\]\.label\} categories`\} tiles=\{HOME_SIDE_TILES\[side\]\}/);
  assert.match(row, /onClick=\{\(\) => onSide\(other\)\}>\{SIDES\[other\]\.label\}<SwapIcon \/>/, 'the switch names the other side');
  assert.match(read('pages', 'host-home.tsx'), /<CategoryStrip label="Listing categories" tiles=\{HOME_CATEGORY_TILES\} active=\{category\}/, 'My Listings');
  for (const page of ['host-home.tsx', 'client-home.tsx']) {
    const source = read('pages', page);
    assert.match(source, /<HomeCategoryRow side=\{side\} active=\{category\} onPick=\{\w+\} onSide=\{\(next\) => \{ chooseSide\(next\); setCategory\('all'\); \}\} \/>/, page);
    assert.match(source, /useHomeSide\(/, page);
    // No step row and no second list of categories of its own.
    assert.doesNotMatch(source, /stepKey|CATEGORY_TABS|SegmentedTabs/, page);
  }
  // The picker's styles travel with it, so they are not the Marketplace's any more.
  assert.doesNotMatch(read('components', 'marketplace', 'marketplaceStyles.ts'), /CATEGORY_STRIP_STYLES/);
  assert.match(read('components', 'marketplace', 'CategoryStrip.tsx'), /<style dangerouslySetInnerHTML=\{\{ __html: CATEGORY_STRIP_STYLES \}\} \/>/);
  assert.doesNotMatch(read('components', 'hostHome', 'hostHomeStyles.ts'), /\.tab/, 'the old host pill tabs are gone');
});

test('search: location and @username matches merge once each, newest first', () => {
  const a = { id: 'a', created_at: '2026-11-01T00:00:00Z' };
  const b = { id: 'b', created_at: '2026-11-03T00:00:00Z' };
  const c = { id: 'c', created_at: '2026-11-02T00:00:00Z' };
  assert.deepEqual(hh.mergeSearchResults([a, b], [b, c], 12).map((listing) => listing.id), ['b', 'c', 'a']);
  assert.deepEqual(hh.mergeSearchResults([a, b], [c], 2).map((listing) => listing.id), ['b', 'c']);
  // A listing brought back after being offline is newest by when it was posted again; the host's own list stays by created.
  const back = { ...a, live_since: '2099-01-01T00:00:00Z' };
  assert.deepEqual(hh.mergeSearchResults([back, b], [c], 12).map((listing) => listing.id), ['a', 'b', 'c']);
  assert.deepEqual(hh.mergeSearchResults([back, b], [c], 12, 'created_at').map((listing) => listing.id), ['b', 'c', 'a']);
});

test('feed queries: own listings, or active and available ones; the category filter', async () => {
  const calls = [];
  const builder = () => {
    const ops = [];
    calls.push(ops);
    const chain = new Proxy({}, {
      get(_t, prop) {
        if (prop === 'then') return (resolve) => resolve({ data: [], error: null });
        return (...args) => { ops.push([prop, ...args]); return chain; };
      },
    });
    return chain;
  };
  const client = { from: () => builder() };
  await hh.feedFetcher(client, 'U1', 'stays', 'hotel', '')(12, 12);
  const ops = calls[0].filter(([op]) => op === 'eq' || op === 'in' || op === 'range');
  assert.deepEqual(ops, [['eq', 'moderation_status', 'active'], ['eq', 'availability_status', 'available'], ['eq', 'category', 'hotel'], ['range', 12, 23]]);
  // All: only the side's categories.
  calls.length = 0;
  await hh.feedFetcher(client, 'U1', 'properties', 'all', '')(0, 12);
  assert.deepEqual(calls[0].filter(([op]) => op === 'in').map(([, column, values]) => [column, values.slice().sort()]), [['category', ['office', 'property', 'shop']]]);
  // The host's own: every category.
  calls.length = 0;
  await hh.feedFetcher(client, 'U1', 'mine', 'all', '')(0, 12);
  assert.deepEqual(calls[0].filter(([op]) => op === 'eq' || op === 'in'), [['eq', 'host_id', 'U1']]);
  assert.deepEqual(await hh.feedFetcher(client, 'U1', 'stays', 'all', 'x')(12, 12), { data: [], hasMore: false }, 'a search has one page');
});

test('the host rail reads only what "Needs your attention" uses from the host listings', () => {
  assert.equal(hh.GLANCE_SELECT, 'id,title,availability_status,paid_listing_until');
});

test('time ago, news labels and update photos are unchanged', () => {
  const now = Date.parse('2026-11-03T12:00:00Z');
  assert.equal(hh.timeAgo('2026-11-03T11:59:40Z', now), 'just now');
  assert.equal(hh.timeAgo('2026-11-03T11:15:00Z', now), '45m ago');
  assert.equal(hh.timeAgo('2026-11-03T02:00:00Z', now), '10h ago');
  assert.equal(hh.timeAgo('2026-10-30T12:00:00Z', now), '4d ago');
  assert.equal(hh.newsSource({ source: { name: '  Daily  ' } }), 'Daily');
  assert.equal(hh.newsSource({}), '');
  assert.equal(hh.newsDate('nonsense'), 'Recently');
  assert.deepEqual(hh.updatePhotos({ image_urls: [], image_url: 'a.jpg' }), ['a.jpg']);
  assert.deepEqual(hh.updatePhotos({ image_urls: ['b.jpg'], image_url: 'a.jpg' }), ['b.jpg']);
});

test('card media is sized by the carousel, not measured: a lone video takes the same slide', () => {
  const card = read('components', 'hostHome', 'FeedCard.tsx');
  // A listing whose only media is a video renders through the carousel too, so
  // one video is cropped or shown whole by its shape alone (videoCropFits).
  assert.doesNotMatch(card, /if \(video && photos\.length === 0\)/);
  assert.match(card, /if \(!video && photos\.length === 0 && \(mediaState === 'unknown'/);
  assert.match(card, /<MediaCarousel[\s\S]*?photos=\{photos\}[\s\S]*?video=\{video \?/);
  // The measured stage and every resize loop that fed it are gone.
  assert.equal(fs.existsSync(path.join(root, 'lib', 'hostHome', 'mediaStage.ts')), false);
  assert.doesNotMatch(card, /sizeVideoStage|useVideoStageSizing|layoutVersion/);
  assert.doesNotMatch(read('pages', 'host-home.tsx'), /layoutVersion|ResizeObserver/);
  assert.doesNotMatch(read('components', 'hostHome', 'hostHomeStyles.ts'), /--discover-media-width|--discover-media-height|card-video\.single/);
  assert.doesNotMatch(read('components', 'media', 'videoPlayerStyles.ts'), /card-video\.single/);
});

test('page: native in the host shell; identity from AuthProvider; legacy page and scripts retired', () => {
  const page = read('pages', 'host-home.tsx');
  assert.match(page, /useAuth\(\)/);
  assert.doesNotMatch(page, /auth\.getSession|window\.location\.href/);
  assert.match(page, /getListingFeedCache\(\)/);
  assert.match(page, /viewFromQuery\(router\.query\.view\)/);
  assert.doesNotMatch(page, /from\('messages'\)|from\('conversations'\)\.select/, 'no badge-only notification queries');
  assert.match(read('components', 'hostHome', 'HostRail.tsx'), /<div className="update-body">\{update\.body\}<\/div>/, 'updates are text');
  for (const file of ['legacy-pages/host-home.html', 'public/js/host-listing-controls.js', 'public/js/property-news-api.js', 'public/js/skeleton-loader.js', 'lib/legacyPageLifecycle.js']) {
    assert.equal(fs.existsSync(path.join(root, file)), false, file);
  }
  assert.match(read('next.config.js'), /source: '\/host-home\.html',\s*destination: '\/host-home'/);
  const server = fs.readFileSync(path.join(root, '..', 'server', 'server.js'), 'utf8');
  assert.match(server, /app\.get\(\['\/host-home', '\/host-home\.html', '\/legacy-pages\/host-home\.html'\]/);
  assert.doesNotMatch(server, /'\/host-home': 'host-home\.html'/);
});

test('owner menu: a delete whose media cleanup failed still removes the listing', () => {
  assert.match(read('components', 'listings', 'HostListingMenu.tsx'), /error\.code === 'LISTING_DELETED_MEDIA_CLEANUP_FAILED'\) \{\s*publishListingDeleted\(listing\.id\);\s*onDeleted\?\.\(listing\.id\);/);
});

test('a video reads its own shape, so a stored landscape size never crops a portrait video', () => {
  const player = read('components', 'media', 'VideoPlayer.tsx');
  // The stored size is the first answer and the file's own size the last one.
  assert.match(player, /setCover\(videoCropFits\(width, height\)\)/);
  assert.match(player, /if \(video\.videoWidth > 0\) setCover\(videoCropFits\(video\.videoWidth, video\.videoHeight\)\)/);
  assert.doesNotMatch(read('components', 'hostHome', 'hostHomeStyles.ts'), /card-video[^}]*object-fit:initial/, 'feed videos are never drawn stretched');
});

test('home shell: a home route draws its shell while the role loads', () => {
  const layout = loadTs(path.join(root, 'lib', 'accountRoleLayout.ts'));
  assert.equal(layout.homeShellHint('/host-home'), 'host');
  assert.equal(layout.homeShellHint('/client-home'), 'client');
  for (const route of ['/bookings', '/profile', '/analytics', '/', '/chats']) assert.equal(layout.homeShellHint(route), null, route);
});

test('Property News Refresh: a link in the rail card that shows the spinner while it reloads', () => {
  const page = fs.readFileSync(path.join(root, 'pages', 'host-home.tsx'), 'utf8');
  const rail = fs.readFileSync(path.join(root, 'components', 'hostHome', 'HostRail.tsx'), 'utf8');
  assert.match(rail, /className="property-news-refresh"/);
  assert.match(rail, /<NewsRefreshButton onRefresh=\{onRefreshNews\} busy=\{newsRefreshing\} \/>/);
  assert.doesNotMatch(page, /property-news-mobile/, 'phones show no Property News in the feed');
  assert.match(page, /news=\{newsRefreshing \? null : news\}/, 'the list shows its loader while refreshing');
  assert.match(page, /reloadNews\.current = \(\) => loadNews\(true\);/);
});

test('scroll position: saved from the last position seen, since the scroll area is detached on unmount', () => {
  const page = fs.readFileSync(path.join(root, 'pages', 'host-home.tsx'), 'utf8');
  assert.match(page, /if \(area && area\.isConnected\) position\.current = /);
  assert.match(page, /JSON\.stringify\(readPosition\(\)\)/);
  assert.match(page, /if \(!settled && \+\+frames < 40\) restoring\.current = requestAnimationFrame\(restore\);/);
});

test("the top bar's List a new space is the brand red, in both modes, and only that button", () => {
  const css = read('components', 'hostHome', 'hostHomeStyles.ts');
  assert.match(css, /--red:#C41E3A; --red-deep:#8F1229;/, 'the brand red the button reads');
  assert.match(css, /\.host-home-page \.topbar-list-btn\{[^}]*?background:var\(--red\) !important;\s*color:#FFFFFF !important;/);
  assert.match(css, /\.host-home-page \.topbar-list-btn:hover\{ background:var\(--red-deep\) !important;/);
  // The shared ink group (light and dark) used to repaint it; it must not name it any more.
  assert.doesNotMatch(css, /,\s*(?:html\[data-theme="dark"\] )?\.host-home-page \.topbar-list-btn(?::hover)?\s*[,{]/, 'no override group repaints it');
  assert.doesNotMatch(css, /\.topbar-list-btn[^{]*\{[^}]*control-strong/, 'nothing paints it ink');
  assert.match(read('pages', 'host-home.tsx'), /className="list-btn-primary topbar-list-btn" aria-label="List a new space"/);
  // The other buttons keep their own colours.
  assert.match(css, /\.host-home-page \.list-btn-primary,[\s\S]*?background:var\(--control-strong\) !important;/);
});
