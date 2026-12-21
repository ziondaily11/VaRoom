const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

// The listing card's details, under its photo: title, location and save, a
// rule, then the price with up to five features beside it (beds, baths, main
// amenities).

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
  // The price row comes after Save (or the owner's status), so it spans the panel under both.
  assert.match(card, /\)\}\s*<div className="card-foot">\s*<div className="card-price-row">/);
  assert.match(card, /<span key=\{feature\.key\} className="card-feature" role="img" aria-label=\{feature\.label\} title=\{feature\.label\}>/);
  assert.match(card, /feature\.key === 'beds' \? ICON_BED : feature\.key === 'baths' \? ICON_BATH : amenityIcon\(feature\.key\)/);

  const styles = read('components', 'listings', 'listingCardStyles.ts');
  // The details sit under a 4:3 photo, never over it.
  assert.match(styles, /\.card\{[^}]*display:flex; flex-direction:column;/);
  assert.doesNotMatch(styles, /aspect-ratio:1 \/ 0\.95/, 'the card is as tall as its photo and details');
  assert.match(styles, /\.card-media\{ position:relative; flex:none; aspect-ratio:4 \/ 3;/);
  assert.match(styles, /\.card-body\{\s*flex:1 1 auto; display:flex; flex-wrap:wrap; align-items:flex-start; align-content:flex-start;/);
  assert.doesNotMatch(styles, /\.card-body\{[^}]*position:absolute/);
  assert.match(styles, /\.grid\{[^}]*align-items:stretch;/, 'cards in a row share its height');
  assert.match(styles, /\.card-nav\{[^}]*top:37\.5cqw;/, 'the arrows sit in the middle of the photo');
  assert.match(styles, /\.card-text\{ flex:1 1 0;/, 'Save stays beside the title, however long it is');
  assert.match(styles, /\.card-foot\{ flex:1 1 100%; min-width:0; padding-top:2\.6cqw; border-top:1px solid var\(--mkt-panel-rule\); \}/);
  // One line: what does not fit wraps onto a hidden second line, so it drops out whole.
  assert.match(styles, /\.card-features\{[^}]*flex-wrap:wrap; justify-content:flex-end;[^}]*height:clamp\(11px, 4\.6cqw, 15px\); overflow:hidden;/);
  assert.doesNotMatch(styles, /\.card-rooms|\.card-room\b/);
});
