const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

const root = path.join(__dirname, '..');
const mkt = loadTs(path.join(root, 'lib', 'marketplace', 'marketplace.ts'));
const map = loadTs(path.join(root, 'lib', 'marketplace', 'mapPins.ts'));
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');

const details = (amount, unit = 'month') => [{ price_amount: amount, price_unit: unit }];
const row = (id, lat, lng, amount) => ({
  id, approx_lat: lat, approx_lng: lng, category: 'property', listing_purpose: 'rent', listing_booking_details: details(amount),
});

test('a marker stands for a cell, so places sharing one are one marker', () => {
  // The public point is already snapped to a ~1.1 km cell, so two places in
  // the same cell carry the identical point and must not stack two markers.
  const pins = map.groupPins([
    row('a', -1.2921, 36.8219, 45000),
    row('b', -1.2921, 36.8219, 60000),
    row('c', -1.3100, 36.8000, 18000),
  ]);
  assert.equal(pins.length, 2);
  assert.deepEqual(pins[0].ids, ['a', 'b']);
  // Several places say how many, one says what it costs.
  assert.equal(pins[0].label, '2 spaces');
  assert.equal(pins[1].label, 'KSh 18K');
  // The marker a card belongs to, so choosing one lights up the other.
  assert.equal(map.pinOfListing(pins, 'b').key, pins[0].key);
  assert.equal(map.pinOfListing(pins, 'nobody'), null);
  assert.equal(map.pinOfListing(pins, null), null);
});

test('a marker never claims a precision the cell has not got', () => {
  assert.equal(map.shortPrice(850), 'KSh 850');
  assert.equal(map.shortPrice(12500), 'KSh 12.5K');
  assert.equal(map.shortPrice(45000), 'KSh 45K');
  assert.equal(map.shortPrice(320000), 'KSh 320K');
  assert.equal(map.shortPrice(1250000), 'KSh 1.3M');
  // Nothing to show is not shown as a price.
  assert.equal(map.shortPrice(0), '');
  assert.equal(map.shortPrice(Number.NaN), '');
  // A place with no price still earns a marker.
  const unpriced = map.groupPins([{ id: 'x', approx_lat: 1, approx_lng: 2, listing_booking_details: null }]);
  assert.equal(unpriced[0].label, 'View');
});

test('a place nobody has pinned is not on the map at all', () => {
  const pins = map.groupPins([
    row('a', -1.29, 36.82, 45000),
    { id: 'b', approx_lat: null, approx_lng: null, listing_booking_details: details(1000) },
    { id: 'c', approx_lat: 'nonsense', approx_lng: 36.8, listing_booking_details: details(1000) },
  ]);
  assert.deepEqual(pins.map((pin) => pin.ids[0]), ['a']);
});

test('the map opens where the places are, or on the viewer when Near me is on', () => {
  const pins = map.groupPins([row('a', -1.0, 36.0, 1000), row('b', -2.0, 37.0, 2000)]);
  assert.deepEqual(map.pinBounds(pins), { south: -2, west: 36, north: -1, east: 37 });
  assert.deepEqual(map.openingCenter(pins, null), { lat: -1.5, lng: 36.5 });
  // Near me wins: the viewer asked to be the centre of it.
  assert.deepEqual(map.openingCenter(pins, { lat: 10, lng: 20 }), { lat: 10, lng: 20 });
  // Nothing to centre on is null, not a guess.
  assert.equal(map.pinBounds([]), null);
  assert.equal(map.openingCenter([], null), null);
});

test('the pins read asks for a point and a price, and nothing a card would need', () => {
  assert.match(mkt.PIN_SELECT, /^id,approx_lat,approx_lng,/);
  assert.match(mkt.PIN_SELECT, /listing_booking_details\(price_amount,/);
  // No photo, host, title or description: the map draws none of them.
  ['listing_photos', 'host:profiles', 'title', 'description'].forEach((column) => {
    assert.ok(!mkt.PIN_SELECT.includes(column), `the map does not read ${column}`);
  });
  assert.equal(mkt.PIN_SCAN_LIMIT, 1000);
});

test('one query builder serves the page, the near scan and the map', () => {
  const source = read('lib', 'marketplace', 'marketplace.ts');
  // The filters live in one place, so they cannot be applied to one read and
  // forgotten in another.
  assert.match(source, /function listingRowsFrom\(/);
  assert.equal(source.match(/eq\('moderation_status', 'active'\)/g).length, 1);
  assert.match(source, /const \{ rowsFrom, filtersDetails, term \} = listingRowsFrom\(/);
  assert.match(source, /const \{ rowsFrom \} = listingRowsFrom\(/);
  // A details filter joins the embed whichever of its columns was asked for:
  // matching 'listing_booking_details(*)' alone left the lighter reads
  // (the near scan, the pins) keeping listings their step rules out.
  assert.match(source, /const withInner = \(columns: string\) => columns\.replace\('listing_booking_details\(', 'listing_booking_details!inner\('\)/);
  assert.ok(!source.includes("replace('listing_booking_details(*)'"), 'no read matches only the (*) form');
});

test('the map is offered only when there is something to draw, and remembered in the address', () => {
  const page = read('components', 'marketplace', 'MarketplacePage.tsx');
  // Until a host pins a place, the Marketplace offers no map and says nothing about one.
  assert.match(page, /const canMap = useMemo\(\(\) => ordered\.some\(\(listing\) => listingPoint\(listing\) !== null\)/);
  assert.match(page, /\{canMap && \(\s*<button type="button" className="mkt-cat mkt-cat-map"/);
  // ?map=1, so a refresh, Back and a shared link all keep the view.
  assert.match(page, /const mapOpen = router\.isReady && router\.query\.map === '1'/);
  // The viewer's own position is never put in the address.
  assert.ok(!/query\.(lat|lng)/.test(page), 'the viewer’s position stays out of the address');
  // The points are read only while a map is showing: the map, or the custom filter's small one.
  assert.match(page, /const wantPins = mapOpen \|\| featuredVisible;/);
  assert.match(page, /if \(!wantPins \|\| !search \|\| !accountKnown\) return undefined;/);
});

test('the picker is in one place at a time, and the card is the same card', () => {
  const page = read('components', 'marketplace', 'MarketplacePage.tsx');
  // One CategoryStrip, rendered either in the header or on the map.
  assert.match(page, /\{!mapOpen && \(\s*<div className="category-strip">\s*\{categoryRow\(false\)\}/);
  assert.match(page, /<div className="mkt-map-cats">[\s\S]*?\{categoryRow\(true\)\}/);
  assert.equal(page.match(/categoryRow\((true|false)\)/g).length, 2);

  // Half the tile, by a prop on the same component — not a second strip.
  const strip = read('components', 'marketplace', 'CategoryStrip.tsx');
  assert.match(strip, /compact\?: boolean;/);
  assert.match(strip, /\.mkt-cats\.is-compact \.mkt-cat\{ height:27px; min-width:88px;/);
  // A tile still has to be hittable on a touch screen, so only its width halves there.
  assert.match(strip, /@media \(max-width:860px\)\{\s*\.mkt-cats\.is-compact \.mkt-cat\{ height:35px;/);
  // The strip's styles are unscoped, because both homes draw the row too: a
  // compact rule scoped to the Marketplace would fail silently elsewhere.
  assert.ok(!/\.marketplace-page/.test(strip), 'the strip stays unscoped');

  // The rail shows MarketplaceCard, narrower. No second card exists.
  assert.ok(!fs.existsSync(path.join(root, 'components', 'marketplace', 'MapCard.tsx')));
  assert.match(page, /target: mapOpen \? MAP_CARD_TARGET : undefined/);
  assert.match(read('components', 'marketplace', 'marketplaceStyles.ts'), /--mkt-card-target:\$\{MAP_CARD_TARGET\}px/);
  // Two spaces to a row beside the map, as in the list: the column floor is
  // the shared one, never lowered to let a single wide card fill the rail.
  assert.ok(!/minColumns: mapOpen/.test(page), 'the rail keeps the standard two-column floor');
  const grid = loadTs(path.join(root, 'components', 'marketplace', 'useCardGrid.ts'));
  assert.equal(grid.MIN_COLUMNS, 2);
  assert.equal(grid.gridColumns(560, 16, grid.MAP_CARD_TARGET), 2);
  assert.equal(grid.gridColumns(420, 16, grid.MAP_CARD_TARGET), 2);
});

test('the map is the way in, the breadcrumb the way out, and the page keeps one search', () => {
  const page = read('components', 'marketplace', 'MarketplacePage.tsx');
  // The map is the last tile of the category row, not a separate switch.
  assert.ok(!/mkt-view-key/.test(page), 'the List / Map pill is gone');
  assert.match(page, /src="\/assets\/categories\/map\.svg"/);
  assert.ok(fs.existsSync(path.join(root, 'public', 'assets', 'categories', 'map.svg')), 'the Map tile has a picture like every other tile');
  assert.match(page, /onClick=\{openMap\}/);
  // Out again by the title's breadcrumb, which ends in › Map while the map is
  // open: the step it shows closes the map, an earlier one goes to its list.
  assert.match(page, /const titleHere = mapOpen \? 'Map' :/);
  assert.match(page, /const titleBack = \(index: number\) => \{ if \(mapOpen && index === titleLinks\.length - 1\) closeMap\(\); else backTo\(index\); \};/);
  assert.match(page, /const view = mapOpen \? \{ map: false \} : \{\};/);
  assert.match(page, /if \(map \?\? router\.query\.map === '1'\) query\.map = '1';/);
  // One search box, moved onto the map rather than copied there.
  assert.match(page, /\{!mapOpen && \(\s*<SearchBox id="q-dest"/);
  assert.match(page, /<SearchBox id="q-map" className="is-on-map"/);
  assert.match(page, /className="mkt-map-find"/);
  assert.equal(page.match(/value=\{draft\}/g).length, 2, 'both are the same draft, not two searches');
});

test('the map runs to the edges, with nothing laid behind the tiles', () => {
  const styles = read('components', 'marketplace', 'marketplaceStyles.ts');
  // No panel, blur or shadow behind the row: the tiles carry their own scrim.
  assert.match(styles, /\.marketplace-page \.mkt-map-cats\{ position:absolute; left:14px; right:14px; top:14px; z-index:2; display:flex;/);
  assert.ok(!/mkt-map-cats\{[^}]*backdrop-filter/.test(styles), 'no panel behind the tiles');
  // The map is the page here, not a panel laid on one: no padding around it.
  assert.match(styles, /\.marketplace-page\.map-open \.mkt-body\{ display:flex; gap:0; padding:0; overflow:hidden; \}/);
  // Only its corners are taken off, 8-12px.
  const radius = styles.match(/map-open \.mkt-map-col\{[\s\S]*?border-radius:(\d+)px/);
  assert.ok(radius, 'the map has rounded corners');
  assert.ok(Number(radius[1]) >= 8 && Number(radius[1]) <= 12, `the radius is 8-12px, not ${radius[1]}px`);
  assert.match(styles, /map-open \.mkt-map-col\{[\s\S]*?overflow:hidden/, 'the corners clip the map inside them');
});

test('choosing a category on the map filters the map, it does not leave it', () => {
  const page = read('components', 'marketplace', 'MarketplacePage.tsx');
  // runSearch rebuilds the address from the search alone, so the map has to be
  // carried over. Every tile, step, trail crumb, search and clear goes through
  // it, so without this each of them dropped back to the list.
  const run = page.slice(page.indexOf('const runSearch'), page.indexOf('// Back and Forward'));
  assert.match(run, /if \(map \?\? router\.query\.map === '1'\) query\.map = '1';/);
  // The picker on the map is the same one, so this is what keeps its steps there.
  assert.match(page, /const chooseTile = \(value: string\) => \{/);
  assert.match(page, /if \(tile\) moveTo\(tile\.category, \[\.\.\.tile\.path\], 0\);/);
  assert.match(page, /const moveTo = \(category: string, nextPath: string\[\], from: number, view: \{ map\?: boolean \} = \{\}\) => runSearch\(\{[\s\S]*?\}, \{ step: true, \.\.\.view \}\);/);
  // Only the breadcrumb leaves the map (backTo, from the map); the tiles and steps never pass a view.
  assert.equal(page.match(/, view\);/g).length, 2);
  // The breadcrumb stays the one way out.
  assert.match(page, /if \(mapOpen && index === titleLinks\.length - 1\) closeMap\(\);/);
});

test('the map element Google is handed stays a leaf', () => {
  // new google.maps.Map(el) empties the element it is given; React's next
  // commit then fails on children it believes are still there, which tore
  // down /list on load once (PR #833). Markers are portalled to the overlay
  // pane instead, which is Google's own element, not one React rendered into.
  const component = read('components', 'marketplace', 'MarketplaceMap.tsx');
  assert.match(component, /<div className=\{`mkt-map-live\$\{live === 'live' \? ' is-live' : ''\}`\} ref=\{canvasRef\} \/>/);
  assert.match(component, /createPortal\(/);
  // Panning writes positions onto the nodes, so it costs no React render.
  assert.match(component, /node\.style\.transform = /);
  assert.ok(!/setState.*bounds_changed|useState.*projection/.test(component), 'no render per map move');
  // Without a key the drawn map stays, and the places beside it are unaffected.
  assert.match(component, /setLive\('unavailable'\)/);
  assert.match(component, /MapIllustration/);
});

test('Near me keeps every bit of what it does, in its new home', () => {
  const page = read('components', 'marketplace', 'MarketplacePage.tsx');
  // The same toggle, now the map's locate button.
  assert.match(page, /className=\{`mkt-locate\$\{near \? ' is-on' : ''\}`\}/);
  assert.match(page, /onClick=\{toggleNear\}/);
  // Nothing in nearMe.ts had to change for the move.
  const near = read('lib', 'marketplace', 'nearMe.ts');
  assert.match(near, /export const NEAR_RADIUS_KM = 50;/);
  assert.match(near, /window\.sessionStorage/);
  // The map's locate button stands in for the row wherever the map is open;
  // off the map the row is untouched at every width, so nothing is lost.
  const styles = read('components', 'marketplace', 'marketplaceStyles.ts');
  assert.match(styles, /@media \(min-width:1100px\)\{/);
  assert.match(styles, /\.marketplace-page\.can-map \.mkt-near\{ display:none; \}/);
  assert.match(styles, /\.marketplace-page\.map-open \.mkt-near\{ display:none; \}/, 'and on the phone map too');
  assert.match(page, /className=\{`mkt-near-btn\$\{near \? ' is-on' : ''\}`\}/, 'the row itself is still there');
});

test('under 1100px the map is the page, with the places as a strip of the same card', () => {
  const styles = read('components', 'marketplace', 'marketplaceStyles.ts');
  // The Map tile is offered at every width, so every width must have a map to
  // open: under 1100px the column was display:none, which gave a phone a page
  // with no map, no search and no categories at all.
  const narrow = styles.split('@media (max-width:1099px){')[1];
  assert.ok(narrow, 'a layout for the widths with no room for a rail');
  assert.match(narrow, /\.marketplace-page\.map-open \.mkt-map-col\{\s*display:block; position:absolute; inset:0;/);
  // The body has to have a height of its own, or an inset:0 map has none.
  assert.match(narrow, /\.marketplace-page\.map-open\{[^}]*height:calc\(100dvh - var\(--shell-top, 0px\)\); overflow:hidden;/);
  assert.match(narrow, /\.marketplace-page\.map-open \.mkt-body\{ position:relative; display:block; flex:1 1 auto; min-height:0;/);
  // The cards ride on the map, swiped sideways, snapping one at a time.
  assert.match(narrow, /\.marketplace-page\.map-open \.results-col\{\s*position:absolute; left:0; right:0; bottom:0;/);
  assert.match(narrow, /\.marketplace-page\.map-open \.grid\{\s*display:flex;[^}]*overflow-x:auto;[^}]*scroll-snap-type:x mandatory;/);
  assert.match(narrow, /\.marketplace-page\.map-open \.grid > \.card\{ flex:0 0 var\(--mkt-strip\); scroll-snap-align:center; \}/);
  // It is the same card, at the same card's shape: no second card anywhere.
  assert.ok(!/\.map-open \.grid > \.card\{[^}]*aspect-ratio/.test(narrow), 'the card keeps its own shape');
  // The summary and the pager belong to the list, not to the strip.
  for (const part of ['mkt-summary', 'pagination']) {
    assert.match(narrow, new RegExp(`\.results-col \.${part},?`), `${part} stays off the strip`);
  }
  // The locate button sits clear of the strip instead of under it (a card is
  // about 1.12 times as tall as it is wide: a 4:3 photo and its details).
  assert.match(narrow, /\.mkt-map-near\{ bottom:calc\(var\(--mkt-strip\) \* 1\.12 \+ 22px\); \}/);
  // An empty or failed search still reads: one panel the width of a card.
  assert.match(narrow, /\.map-open \.grid > \.empty-state\{ flex:0 0 calc\(100% - 24px\)/);
});

test('the title breadcrumb is named apart from the listing page’s trail', () => {
  // TrailNav's root (the listing page) is .mkt-crumbs: a breadcrumb called
  // .mkt-crumb is one letter from it, and a rule meant for one silently matches neither.
  const styles = read('components', 'marketplace', 'marketplaceStyles.ts');
  const page = read('components', 'marketplace', 'MarketplacePage.tsx');
  assert.match(page, /<h1 className="mkt-title-trail">/);
  assert.match(styles, /\.marketplace-page \.mkt-title-trail\{[^}]*flex-wrap:wrap;/);
  assert.ok(!/mkt-crumb|mkt-mapcrumb/.test(styles), 'no rule left for a breadcrumb the Marketplace no longer draws');
  assert.match(read('components', 'marketplace', 'TrailNav.tsx'), /className="mkt-crumbs"/, 'the trail keeps its name');
});

test('a marker shows its place even when that place is not on the page being shown', () => {
  const page = read('components', 'marketplace', 'MarketplacePage.tsx');
  // The map draws every place in the search (up to the scan limit) while the
  // cards are paged, so most markers stand for a place off the current page.
  // Reading them only for markers holding two or more left those markers
  // doing nothing at all when tapped.
  const onPage = new Set(['a', 'b', 'c']);
  // A marker holding one place the page already shows: nothing to read, it is
  // picked out among the cards where it stands.
  assert.equal(map.spotToRead({ key: 'k', ids: ['b'] }, onPage), '');
  // The same marker when the viewer is on another page: read it, or tapping
  // the marker does nothing whatsoever.
  assert.equal(map.spotToRead({ key: 'k', ids: ['z'] }, onPage), 'z');
  // A cell holding several is never a page, wherever those places sit.
  assert.equal(map.spotToRead({ key: 'k', ids: ['a', 'b'] }, onPage), 'a,b');
  assert.equal(map.spotToRead({ key: 'k', ids: ['a', 'z'] }, onPage), 'a,z');
  assert.equal(map.spotToRead(null, onPage), '');
  assert.equal(map.spotToRead({ key: 'k', ids: [] }, onPage), '', 'an empty marker reads nothing');
  assert.match(page, /const pageIds = useMemo\(\(\) => new Set\(listings\.map\(\(listing\) => listing\.id\)\), \[listings\]\);/);
  assert.match(page, /const spotRead = spotToRead\(spot, pageIds\);/);
  assert.ok(!/spot\.ids\.length < 2/.test(page), 'no marker is left without its card');
  // Keyed by exactly what it reads, so a new page does not re-read the same marker.
  assert.match(page, /\}, \[spotRead\]\);/);
  assert.match(page, /const spotTakesRail = Boolean\(spotRead\);/);
  assert.match(page, /const railCards = spotTakesRail \? spotCards : ordered;/);
  // A place already on the page is still picked out in place, not fetched again.
  assert.match(page, /const chosenId = spot && !spotTakesRail \? spot\.ids\[0\] : null;/);
  // Its line, and the pager standing aside, follow the same one rule.
  assert.match(page, /\{spot && spotTakesRail && \(/);
  assert.match(page, /'One place at this marker'/);
  assert.match(page, /loadState === 'idle' && pageSize && !spotTakesRail &&/);
});

test('the drawing that stands in for a live map carries its own look here too', () => {
  const component = read('components', 'marketplace', 'MarketplaceMap.tsx');
  const styles = read('components', 'marketplace', 'marketplaceStyles.ts');
  // MapIllustration's styles travel with the map card and the /map page, and
  // neither of those is on the Marketplace: without them the fallback drew no
  // colours, did not fill its box, and left its notice adrift down the page.
  assert.match(component, /import \{ LOCATION_PANEL_STYLES \} from '\.\.\/maps\/locationStyles';/);
  assert.match(component, /<div className="vr-loc">\s*<MapIllustration exact=\{false\} showMarker=\{false\} notice=\{notice\} \/>/);
  // The wrapper stops at the drawing, so none of it reaches Google's own map DOM.
  assert.ok(!/className="mkt-map vr-loc"|className="vr-loc mkt-map"/.test(component), 'the live map is not inside .vr-loc');
  // Everything in those styles is scoped to .vr-loc, so the page is untouched.
  const panel = read('components', 'maps', 'locationStyles.ts');
  const body = panel
    .slice(panel.indexOf('LOCATION_PANEL_STYLES'), panel.indexOf('LOCATION_CARD_STYLES'))
    .replace(/\/\*[\s\S]*?\*\//g, '');
  // Line by line: every rule in this file is written on one line, so the
  // selector is whatever stands before its first brace.
  const selectors = body.split(/\r?\n/)
    .filter((line) => line.includes('{'))
    .map((line) => line.slice(0, line.indexOf('{')).trim())
    .filter((selector) => selector && !selector.startsWith('@') && !selector.includes('`'));
  assert.ok(selectors.length > 20, `only ${selectors.length} selectors read: the check is not seeing the file`);
  for (const selector of selectors) {
    assert.ok(/\.vr-loc/.test(selector), `${selector} is not scoped to .vr-loc`);
  }
  // The drawing's zoom stack stood on Near me's corner, with nothing to zoom to.
  assert.match(styles, /\.marketplace-page \.vr-loc-zoom\{ display:none; \}/);
  // On the phone map its notice would otherwise sit behind the card strip.
  assert.match(styles, /\.marketplace-page\.map-open \.vr-loc-notice\{ bottom:calc\(var\(--mkt-strip\) \* 1\.12 \+ 22px\); \}/);
});
