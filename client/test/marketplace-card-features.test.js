const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

// The listing card: a heart (Save) on its photo, and under it the title,
// location and an arrow to the listing, a rule, then the price with up to
// five features beside it (beds, baths, main amenities).

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');
const mkt = loadTs(path.join(root, 'lib', 'marketplace', 'marketplace.ts'));
const features = (category, details) => JSON.parse(JSON.stringify(mkt.cardFeatures({ category, listing_booking_details: [details] })));

test('five at most: beds and baths first, then the main amenities in the filter’s order', () => {
  assert.deepEqual(features('airbnb', { bedrooms: 2, bathrooms: 1, amenities: ['tv', 'mountain', 'kitchen', 'wifi', 'pool', 'parking'] }), [
    { key: 'beds', count: '2', label: '2 bedrooms' },
    { key: 'baths', count: '1', label: '1 bathroom' },
    { key: 'wifi', label: 'Wi-Fi' },
    { key: 'parking', label: 'Parking' },
    { key: 'kitchen', label: 'Kitchen' },
  ], 'Wi-Fi, Parking and Kitchen lead the Airbnb list; a view the filter does not offer is not a main amenity');
  assert.deepEqual(features('property', { size_or_type: '1 bedroom', bathrooms: 2, amenities: ['pool'] }).map((f) => f.label), ['1 bedroom', '2 bathrooms', 'Pool']);
  assert.deepEqual(features('property', { size_or_type: 'Studio', amenities: [] }), [{ key: 'beds', count: 'Studio', label: 'Studio' }]);
  assert.deepEqual(features('office', { amenities: ['cctv', 'fibre', 'unknown'] }).map((f) => f.key), ['fibre', 'cctv'], 'offices have no rooms; their own list');
  assert.deepEqual(features('shop', { amenities: ['guards'] }).map((f) => f.label), ['Guards'], 'shops share the office list');
  assert.deepEqual(features('hotel', { amenities: ['hotel_swimming_pool', 'hotel_high_speed_wifi'] }).map((f) => f.label), ['Wi-Fi', 'Pool']);
  assert.deepEqual(features('venue', { amenities: null }), []);
  assert.deepEqual(JSON.parse(JSON.stringify(mkt.cardFeatures({ category: 'airbnb', listing_booking_details: null }))), []);
});

test('the card: a rule under the location, the price row across the whole panel', () => {
  const card = read('components', 'marketplace', 'MarketplaceCard.tsx');
  assert.doesNotMatch(card, /card-rooms|propertyRooms/, 'the old row under the location is gone');
  // The price row comes after the arrow (or the owner's status), so it spans the panel under both.
  assert.match(card, /\)\}\s*<div className="card-foot">\s*<div className="card-price-row">/);
  assert.match(card, /<span key=\{feature\.key\} className="card-feature" role="img" aria-label=\{feature\.label\} title=\{feature\.label\}>/);
  assert.match(card, /feature\.key === 'beds' \? ICON_BED : feature\.key === 'baths' \? ICON_BATH : amenityIcon\(feature\.key\)/);

  const styles = read('components', 'listings', 'listingCardStyles.ts');
  // The details sit under a 4:3 photo, never over it.
  assert.match(styles, /\.card\{[^}]*display:flex; flex-direction:column;/);
  assert.doesNotMatch(styles, /aspect-ratio:1 \/ 0\.95/, 'the card is as tall as its photo and details');
  assert.match(styles, /\.card-media\{\s*position:relative; flex:none; aspect-ratio:4 \/ 3;/);
  assert.match(styles, /\.card-media\{[^}]*border-radius:0 0 var\(--mkt-card-radius\) var\(--mkt-card-radius\);/, 'the photo curves where it meets the details');
  assert.match(styles, /\.card-body\{\s*flex:1 1 auto; display:flex; flex-wrap:wrap; align-items:flex-start; align-content:flex-start;/);
  assert.doesNotMatch(styles, /\.card-body\{[^}]*position:absolute/);
  assert.match(styles, /\.grid\{[^}]*align-items:stretch;/, 'cards in a row share its height');
  assert.match(styles, /\.card-nav\{[^}]*top:37\.5cqw;/, 'the arrows sit in the middle of the photo');
  assert.match(styles, /\.card-text\{ flex:1 1 0;/, 'the arrow stays beside the title, however long it is');
  assert.match(styles, /\.card-foot\{ flex:1 1 100%; min-width:0; padding-top:2\.6cqw; border-top:1px solid var\(--mkt-panel-rule\); \}/);
  // One line: what does not fit wraps onto a hidden second line, so it drops out whole.
  assert.match(styles, /\.card-features\{[^}]*flex-wrap:wrap; justify-content:flex-end;[^}]*height:clamp\(11px, 4\.6cqw, 15px\); overflow:hidden;/);
  assert.doesNotMatch(styles, /\.card-rooms|\.card-room\b/);
});

test('the card: a heart saves it, the arrow opens it, and the carousel has no counter', () => {
  const card = read('components', 'marketplace', 'MarketplaceCard.tsx');
  const styles = read('components', 'listings', 'listingCardStyles.ts');
  // The heart is Save: on the photo, filled once saved; the owner's ⋮ menu takes its corner.
  assert.match(card, /\{owner \? <div className="card-owner">\{owner\.menu\}<\/div> : \(\s*<button\s+type="button"\s+className=\{`card-save\$\{saved \? ' saved' : ''\}`\}/);
  assert.match(card, /dangerouslySetInnerHTML=\{svg\(saved \? ICON_HEART_FILLED : ICON_HEART_OUTLINE\)\}/);
  assert.match(styles, /\.card-save\{\s*position:absolute; z-index:3; top:4cqw; right:4cqw;/);
  assert.match(styles, /\.card-save\.saved\{ color:#E5384F; \}/);
  // The arrow does what a click on the card does, or opens the listing where the card does something else.
  assert.match(card, /className="card-go"[\s\S]*?onClick=\{\(event\) => \{ event\.stopPropagation\(\); onGo\(href\); \}\}/);
  assert.match(card, /onSave, onGo = onOpen, owner,/);
  assert.match(read('components', 'marketplace', 'MarketplacePage.tsx'), /onOpen=\{showFeatured \? \(\) => feature\(listing\) : openListing\} onGo=\{openListing\}/);
  assert.match(styles, /\.card-go\{\s*flex:none; display:grid;/);
  // The carousel stays (swipe and the arrows), without the counter.
  assert.doesNotMatch(card + styles, /card-count|BOOKMARK/);
  assert.match(card, /className="card-nav card-nav--next"/);
  assert.match(card, /onScroll=\{onSlidesScroll\}/);
});

test('five cards to a row on laptops and desktops, fewer where five would be too narrow', () => {
  const grid = loadTs(path.join(root, 'components', 'marketplace', 'useCardGrid.ts'), { mocks: { react: { useEffect() {}, useLayoutEffect() {} } } });
  const { query, target, maxColumns } = grid.DESKTOP_GRID;
  assert.equal(query, '(min-width: 861px)', 'from just above PHONE_QUERY');
  assert.equal(mkt.PHONE_QUERY, '(max-width: 860px)');
  const columns = (width) => Math.min(maxColumns, grid.gridColumns(width, 16, target));
  assert.deepEqual([1210, 1500, 1900].map(columns), [5, 5, 5]);
  assert.deepEqual([1000, 800].map(columns), [4, 3]);
  assert.equal(mkt.pageSizeFor(5, false), 15, 'three full rows');
  const page = read('components', 'marketplace', 'MarketplacePage.tsx');
  assert.match(page, /wide: mapOpen \|\| filtersOpen \? undefined : DESKTOP_GRID \}\);/, 'the map rail and the custom filter keep their own columns');
  assert.match(read('components', 'marketplace', 'useCardGrid.ts'), /const big = wide && matches\(wide\.query\) \? wide : null;/);
  // The first paint, before the grid's observer runs, already has five.
  assert.match(read('components', 'marketplace', 'marketplaceStyles.ts'), /\.marketplace-page:not\(\.map-open\):not\(\.filters-open\) \.grid:not\(\[data-cols\]\)\{/);
});
