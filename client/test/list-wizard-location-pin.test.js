'use strict';

// Step 2 of the listing wizard: the host pins the property on the map. What is
// tested here is everything that does not need Google's SDK — the pin in the
// form, the address parts of a place, what publishing sends, what edit mode
// restores, and the picker's own markup.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { loadTs } = require('./helpers/loadTs');

const root = path.join(__dirname, '..');
const picker = loadTs(path.join(root, 'lib', 'maps', 'placePicker.ts'));
const publish = loadTs(path.join(root, 'lib', 'listWizard', 'publish.ts'));
const copy = loadTs(path.join(root, 'lib', 'listWizard', 'copy.ts'));
const formState = loadTs(path.join(root, 'lib', 'listWizard', 'formState.ts'));

/** Loads a .tsx component (and its relative imports) for server rendering. */
function loadTsx(entry) {
  const cache = new Map();
  const load = (file) => {
    if (cache.has(file)) return cache.get(file).exports;
    const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      fileName: file,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.React, esModuleInterop: true },
    }).outputText;
    const module = { exports: {} };
    cache.set(file, module);
    const localRequire = (specifier) => {
      if (!specifier.startsWith('.')) return require(specifier);
      const resolved = path.resolve(path.dirname(file), specifier);
      const found = ['.ts', '.tsx', ''].map((extension) => resolved + extension)
        .find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
      return load(found);
    };
    new Function('module', 'exports', 'require', output)(module, module.exports, localRequire);
    return module.exports;
  };
  return load(path.join(root, entry));
}

const KILIMANI = { lat: -1.2921, lng: 36.7833 };
const pinnedFields = {
  'location-lat': String(KILIMANI.lat),
  'location-lng': String(KILIMANI.lng),
  'location-place-id': 'ChIJ_kilimani',
  'location-address': '12 Rose Avenue, Kilimani, Nairobi',
};

test('the pin is an ordinary form field, so a draft keeps it', () => {
  const pin = picker.pinFromFields(pinnedFields);
  assert.deepEqual(pin, { lat: KILIMANI.lat, lng: KILIMANI.lng, placeId: 'ChIJ_kilimani', address: '12 Rose Avenue, Kilimani, Nairobi' });
  assert.deepEqual(picker.pinFields(pin), pinnedFields);
  // What a draft snapshot keeps and restores: plain strings under the field ids.
  Object.values(picker.PIN_FIELD_IDS).forEach((id) => assert.equal(typeof pinnedFields[id], 'string'));
});

test('half a pin, or nonsense in the boxes, is no pin at all', () => {
  assert.equal(picker.pinFromFields({}), null);
  assert.equal(picker.pinFromFields({ 'location-lat': String(KILIMANI.lat) }), null);
  assert.equal(picker.pinFromFields({ 'location-lat': '', 'location-lng': '' }), null);
  assert.equal(picker.pinFromFields({ 'location-lat': 'somewhere', 'location-lng': 'nice' }), null);
  assert.deepEqual(picker.pinFields(null), { 'location-lat': '', 'location-lng': '', 'location-place-id': '', 'location-address': '' });
});

test('Kenya bounds catch a swapped pair and a 0,0 default', () => {
  assert.equal(picker.insideKenya(KILIMANI.lat, KILIMANI.lng), true);
  assert.equal(picker.insideKenya(-4.0435, 39.6682), true, 'Mombasa');
  assert.equal(picker.insideKenya(KILIMANI.lng, KILIMANI.lat), false, 'latitude and longitude swapped');
  assert.equal(picker.insideKenya(0, 0), false);
  assert.equal(picker.insideKenya(51.5, -0.12), false, 'London');
  assert.equal(picker.insideKenya(Number.NaN, 36.8), false);
});

test('the area comes from the place: estate, city, county stripped', () => {
  const components = [
    { types: ['neighborhood', 'political'], longText: 'Kilimani', shortText: 'Kilimani' },
    { types: ['locality', 'political'], longText: 'Nairobi' },
    { types: ['administrative_area_level_1'], longText: 'Nairobi County' },
    { types: ['country', 'political'], longText: 'Kenya', shortText: 'KE' },
  ];
  assert.deepEqual(picker.areaFromComponents(components), { neighbourhood: 'Kilimani', city: 'Nairobi', country: 'Kenya' });

  // The legacy shape (long_name) that the Geocoder returns.
  assert.deepEqual(picker.areaFromComponents([
    { types: ['sublocality_level_1'], long_name: 'Nyali' },
    { types: ['administrative_area_level_2'], long_name: 'Mombasa County' },
    { types: ['country'], long_name: 'Kenya' },
  ]), { neighbourhood: 'Nyali', city: 'Mombasa', country: 'Kenya' });

  // A point with no estate of its own: the city alone, never repeated.
  assert.deepEqual(picker.areaFromComponents([
    { types: ['locality'], longText: 'Nakuru' },
    { types: ['neighborhood'], longText: 'Nakuru' },
  ]), { neighbourhood: '', city: 'Nakuru', country: 'Kenya' });

  assert.deepEqual(picker.areaFromComponents(null), { neighbourhood: '', city: '', country: 'Kenya' });
});

test('a chosen place fills the area boxes; a dragged pin only fills empty ones', () => {
  const area = { neighbourhood: 'Kilimani', city: 'Nairobi', country: 'Kenya' };

  // Picked from the search: the host is saying where it is.
  assert.deepEqual(picker.areaUpdate({ neighbourhood: 'Westlands', city: 'Nairobi' }, area, { chosen: true }),
    { neighbourhood: 'Kilimani', city: 'Nairobi' });

  // Dragged: typed words stay, empty boxes fill.
  assert.deepEqual(picker.areaUpdate({ neighbourhood: 'My estate', city: '' }, area, { chosen: false }),
    { neighbourhood: 'My estate', city: 'Nairobi' });
  assert.deepEqual(picker.areaUpdate({ neighbourhood: '  ', city: '' }, area, { chosen: false }),
    { neighbourhood: 'Kilimani', city: 'Nairobi' }, 'whitespace is not an answer');

  // Nothing came back from Google: the boxes are left alone.
  assert.deepEqual(picker.areaUpdate({ neighbourhood: 'Nyali', city: 'Mombasa' }, null, { chosen: true }),
    { neighbourhood: 'Nyali', city: 'Mombasa' });

  // A comma would split location_text into the wrong parts.
  assert.deepEqual(picker.areaUpdate({ neighbourhood: '', city: '' },
    { neighbourhood: 'Kileleshwa, Ring Road', city: 'Nairobi', country: 'Kenya' }, { chosen: true }),
  { neighbourhood: 'Kileleshwa  Ring Road', city: 'Nairobi' });
});

test('publishing sends the pin as its own fields, and nothing when unpinned', () => {
  const form = { ...formState.emptyForm(), fields: { ...pinnedFields, 'location-text': 'Kilimani, Nairobi', title: 'A place' } };
  const payload = publish.listingPayload('airbnb', form, true);
  assert.equal(payload.latitude, KILIMANI.lat);
  assert.equal(payload.longitude, KILIMANI.lng);
  assert.equal(payload.place_id, 'ChIJ_kilimani');
  assert.equal(payload.formatted_address, '12 Rose Avenue, Kilimani, Nairobi');
  assert.equal(payload.location_text, 'Kilimani, Nairobi', 'the general area still travels on the listing');

  // The paid draft created before publishing keeps the pin too.
  assert.equal(publish.shellPayload('property', form).latitude, KILIMANI.lat);

  const unpinned = publish.listingPayload('airbnb', { ...formState.emptyForm(), fields: { 'location-text': 'Kilimani, Nairobi' } }, true);
  ['latitude', 'longitude', 'place_id', 'formatted_address'].forEach((key) => {
    assert.equal(key in unpinned, false, `${key} must not be sent when nothing is pinned`);
  });
});

test('edit mode restores the pin the host saved, in either embed shape', () => {
  const listing = {
    id: 'L1', title: 'A place', location_text: 'Kilimani, Nairobi',
    listing_locations: [{ latitude: KILIMANI.lat, longitude: KILIMANI.lng, place_id: 'ChIJ_kilimani', formatted_address: '12 Rose Avenue, Kilimani, Nairobi' }],
  };
  const restored = publish.editForm(formState.emptyForm(), 'airbnb', listing, null, null);
  assert.deepEqual(picker.pinFromFields(restored.fields), {
    lat: KILIMANI.lat, lng: KILIMANI.lng, placeId: 'ChIJ_kilimani', address: '12 Rose Avenue, Kilimani, Nairobi',
  });

  const asObject = publish.editForm(formState.emptyForm(), 'airbnb',
    { ...listing, listing_locations: { latitude: -4.0435, longitude: 39.6682 } }, null, null);
  assert.deepEqual(picker.pinFromFields(asObject.fields), { lat: -4.0435, lng: 39.6682, placeId: null, address: null });

  const never = publish.editForm(formState.emptyForm(), 'airbnb', { ...listing, listing_locations: [] }, null, null);
  assert.equal(picker.pinFromFields(never.fields), null, 'a listing from before the picker opens unpinned');
});

test('edit mode reads the pin with the listing, in one request', () => {
  const startup = fs.readFileSync(path.join(root, 'lib', 'listWizard', 'startup.ts'), 'utf8');
  assert.match(startup, /select\('\*, listing_locations\(latitude, longitude, place_id, formatted_address\)'\)/,
    'the host reads their own pin through the embed, not a second round trip');
});

test('the step no longer promises an exact location "later"', () => {
  const source = fs.readFileSync(path.join(root, 'lib', 'listWizard', 'copy.ts'), 'utf8');
  assert.equal(/exact location later/i.test(source), false);
  for (const category of ['airbnb', 'hotel', 'venue', 'office', 'shop', 'property']) {
    assert.match(copy.wizardCopy(category).locationSub, /pin the (property|unit) on the map/i, category);
  }
});

test('a listing that has never been published cannot pass step 2 unpinned', () => {
  const page = fs.readFileSync(path.join(root, 'pages', 'list.tsx'), 'utf8');
  assert.match(page, /step === 2 && \(!editMode \|\| state\.flags\.listingNeedsPublication\) && !pinFromFields\(fields\)/,
    'the same rule the server applies at first publication');
  assert.match(page, /The map is unavailable right now, so the property cannot be pinned/,
    'the host is told why, at the step, not at publish time');
  assert.match(page, /<LocationPicker pin=\{pin\}/);
  // The map is step 2's right column (where the photo is on every other
  // step), so the host pins on a full-height map.
  assert.match(page, /photo=\{<div className="step-photo step-photo-map" ref=\{setLocationMap\} \/>\}/);
  assert.match(page, /mapSlot=\{locationMap\}/);
  const pickerSource = fs.readFileSync(path.join(root, 'components', 'listWizard', 'LocationPicker.tsx'), 'utf8');
  assert.match(pickerSource, /\{mapSlot \? createPortal\(mapBlock, mapSlot\) : mapBlock\}/, 'one map, drawn in the pane it is given');
});

test('nothing React draws lives inside an element handed to Google', () => {
  const LocationPicker = loadTsx(path.join('components', 'listWizard', 'LocationPicker.tsx')).default;
  const markup = renderToStaticMarkup(React.createElement(LocationPicker, { pin: null, areaQuery: null, onPick: () => {} }));

  // Google empties these and fills them itself. A React child here is detached
  // behind React's back, and the next commit throws NotFoundError on
  // removeChild — which took the whole wizard down in production.
  assert.match(markup, /<div class="lw-pin-map-canvas"><\/div>/, 'the map element must be empty');
  assert.match(markup, /<div class="lw-pin-search-mount"><\/div>/, 'the search element must be empty');

  // The loading and unavailable words are siblings of the map, not children.
  assert.match(markup, /<div class="lw-pin-map-canvas"><\/div><p class="lw-pin-map-state">/);

  const source = fs.readFileSync(path.join(root, 'components', 'listWizard', 'LocationPicker.tsx'), 'utf8');
  assert.match(source, /<div className="lw-pin-map-canvas" ref=\{mapRef\} \/>/, 'self-closing: no children, ever');
  assert.match(source, /<div className="lw-pin-search-mount" ref=\{searchRef\} \/>/);
});

test('the picker renders its shell before the map arrives', () => {
  const LocationPicker = loadTsx(path.join('components', 'listWizard', 'LocationPicker.tsx')).default;
  const blank = renderToStaticMarkup(React.createElement(LocationPicker, { pin: null, areaQuery: null, onPick: () => {} }));
  assert.match(blank, /Pin the property on the map/);
  assert.match(blank, /Guests see only\s+the general area/);
  assert.match(blank, /Not pinned yet/);
  assert.match(blank, /id="location-pin-search"/, 'a search box even before the SDK answers');
  assert.match(blank, /Loading the map/);
  assert.match(blank, /disabled=""/, 'nothing to locate onto until the map is ready');
  assert.match(blank, /data-pinned="no"/);

  const pinned = renderToStaticMarkup(React.createElement(LocationPicker, {
    pin: { ...KILIMANI, placeId: 'ChIJ_kilimani', address: '12 Rose Avenue, Kilimani, Nairobi' },
    areaQuery: 'Kilimani, Nairobi, Kenya',
    onPick: () => {},
    alert: 'Pin the property on the map: search for it, drag the pin onto it, or use your current location.',
  }));
  assert.match(pinned, /12 Rose Avenue, Kilimani, Nairobi/);
  assert.match(pinned, /data-pinned="yes"/);
  assert.match(pinned, /lw-pin-alert/, 'the step error shows under the picker, where the control is');

  const noAddress = renderToStaticMarkup(React.createElement(LocationPicker, {
    pin: { ...KILIMANI, placeId: null, address: null }, areaQuery: null, onPick: () => {},
  }));
  assert.match(noAddress, /Pinned at -1\.29210, 36\.78330/, 'a pin with no address still reads back');
});
