'use strict';

// Pinning a listing that already exists: the ⋮ menu's item, the prompt on the
// host's own card, and the dialog both open. The 23 listings made before the
// wizard had a picker have no pin at all, so this is the only way they get one.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');

test('the menu offers the pin, and says whether there is one to move', () => {
  const menu = read('components', 'listings', 'HostListingMenu.tsx');
  assert.match(menu, /\{item\(listing\.location_status === 'confirmed' \? 'Move the map pin' : 'Set exact location', \(\) => setPinning\(true\)\)\}/);
  assert.match(menu, /<ListingLocationDialog/);
  assert.match(menu, /apply\(\{ location_status: 'confirmed' \}\)/, 'the card and the feed cache learn it is pinned');
  assert.match(menu, /notify\('Exact location saved'\)/);
});

test('an unpinned listing says so on the host’s own card, and the chip pins it', () => {
  const listings = read('components', 'profile', 'HostListings.tsx');
  assert.match(listings, /notice: listing\.location_status === 'confirmed' \? undefined : \{/, 'only when it is not pinned');
  assert.match(listings, /label: 'Add location'/);
  assert.match(listings, /onClick: \(\) => setPinning\(listing\)/);
  assert.match(listings, /<ListingLocationDialog/);
  assert.match(listings, /onChange\(pinning\.id, \{ location_status: 'confirmed' \}\)/);

  // The chip is a control, so clicking it must not open the listing as well.
  const card = read('components', 'marketplace', 'MarketplaceCard.tsx');
  assert.match(card, /className="vr-listing-pin-notice card-nav"/);
  assert.match(card, /const CONTROLS = '\.card-save, \.card-go, \.card-nav, \.card-owner';/);
  assert.equal(card.match(/\.closest\(CONTROLS\)/g).length, 2, 'the card ignores clicks and keys on its own controls');
  assert.match(card, /notice\?: \{ label: string; title\?: string; onClick: \(\) => void \}/);
});

test('the host’s own cards read the pin status they show', () => {
  assert.match(read('lib', 'profile', 'hostProfile.ts'), /live_until,location_status,listing_photos/);
  assert.match(read('lib', 'hostHome', 'hostHome.ts'), /live_since,location_status,created_at/);
  const actions = read('lib', 'listings', 'hostListingActions.ts');
  assert.match(actions, /location_status\?: string \| null;/, 'MenuListing');
  assert.match(actions, /location_status\?: string;/, 'ListingPatch, so a save updates the card in place');
});

test('the dialog reads the host’s own pin from the server, and saves it there', () => {
  const dialog = read('components', 'listings', 'ListingLocationDialog.tsx');
  assert.match(dialog, /apiFetch<LocationAnswer>\(`\/api\/listings\/\$\{encodeURIComponent\(listing\.id\)\}\/location`\)/,
    'the only way exact coordinates leave the server');
  assert.match(dialog, /method: 'PATCH', body: pinPayload\(pin\)/);
  assert.match(dialog, /clearLocationCache\(\)/, 'a moved pin must not be shown from a cached answer');
  assert.match(dialog, /disabled=\{saving \|\| !pin\}/, 'nothing to save until the property is pinned');
  assert.match(dialog, /Your listing keeps the area you wrote/, 'the dialog never rewrites the host’s own words');
  assert.equal(/setFields|location-neighbourhood/.test(dialog), false, 'the dialog pins only; the area boxes are the wizard’s');
});

test('the picker carries its own styles, so it works outside the wizard', () => {
  const picker = read('components', 'listWizard', 'LocationPicker.tsx');
  assert.match(picker, /vr-location-picker-styles/);
  assert.match(picker, /usePickerStyles\(\);/);
  assert.equal(/#listing-page [.[]/.test(picker), false, 'no rule in the picker depends on being inside the wizard page');
  assert.equal(/lw-pin/.test(read('components', 'listWizard', 'listWizardStyles.ts')), false,
    'the wizard stylesheet no longer owns the picker');
});

test('clearing the location cache really makes the next read go to the server', async () => {
  const maps = loadTs(path.join(root, 'lib', 'maps', 'maps.ts'));
  const viewer = { userId: 'host-1', accessToken: 'token' };
  let calls = 0;
  const fetchFn = async () => {
    calls += 1;
    return { ok: true, status: 200, text: async () => JSON.stringify({ level: 4, location: { latitude: -1.29, longitude: 36.78 } }) };
  };

  await maps.loadLocation('/api/listings/L1/location', viewer, fetchFn);
  await maps.loadLocation('/api/listings/L1/location', viewer, fetchFn);
  assert.equal(calls, 1, 'the second read came from the cache');

  // What the dialog does after saving a moved pin.
  maps.clearLocationCache();
  await maps.loadLocation('/api/listings/L1/location', viewer, fetchFn);
  assert.equal(calls, 2, 'after the pin moved, the next read asks the server');
  maps.clearLocationCache();
});
