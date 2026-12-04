'use strict';

process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test-service-role-key';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const supabaseAdmin = require('../lib/supabaseClient');
require('./helpers/fakeClaims').followGetUser(supabaseAdmin.auth);
const listingRoutes = require('../routes/listingRoutes');
const { getListingLocation, getListingDistance } = require('../lib/locationAccess');

// The pin a host drops lives in listing_locations, never on listings (where the
// public key could read it). These tests cover what the routes accept, where
// they put it, and that a listing cannot go live for the first time unpinned.

const ownerId = '22222222-2222-4222-8222-222222222222';
const otherId = '33333333-3333-4333-8333-333333333333';
const listingId = '44444444-4444-4444-8444-444444444444';

const KILIMANI = { latitude: -1.2921, longitude: 36.7833 };

function queryFor(table, rows) {
  const filters = [];
  let operation = 'select';
  let values = null;
  let head = false;
  const matches = () => rows.filter((row) => filters.every((filter) => filter(row)));
  const apply = () => {
    if (operation === 'insert' || operation === 'upsert') {
      const existing = operation === 'upsert' && rows.find((row) => row.listing_id === values.listing_id);
      if (existing) {
        Object.assign(existing, structuredClone(values));
        return { data: structuredClone(existing), error: null };
      }
      const record = structuredClone(values);
      rows.push(record);
      return { data: structuredClone(record), error: null };
    }
    if (operation === 'update') {
      const found = matches();
      found.forEach((row) => Object.assign(row, structuredClone(values)));
      return { data: found.map((row) => structuredClone(row)), error: null };
    }
    const found = matches().map((row) => structuredClone(row));
    return head ? { data: null, count: found.length, error: null } : { data: found, count: found.length, error: null };
  };
  return {
    select(_columns, options) { head = Boolean(options && options.head); return this; },
    eq(column, value) { filters.push((row) => row[column] === value); return this; },
    in(column, list) { filters.push((row) => list.includes(row[column])); return this; },
    not() { return this; },
    is() { return this; },
    gt() { return this; },
    order() { return this; },
    limit() { return this; },
    insert(record) { operation = 'insert'; values = record; return this; },
    update(record) { operation = 'update'; values = record; return this; },
    upsert(record) { operation = 'upsert'; values = record; return this; },
    async single() { const result = apply(); return { data: Array.isArray(result.data) ? result.data[0] || null : result.data, error: result.error }; },
    async maybeSingle() { const result = apply(); return { data: Array.isArray(result.data) ? result.data[0] || null : result.data, error: result.error }; },
    then(resolve, reject) { return Promise.resolve(apply()).then(resolve, reject); },
  };
}

async function withListingServer({ publicationState = 'draft', pins = [], category = 'airbnb', photos = [], media = [], listing = {} } = {}, run) {
  const previous = { from: supabaseAdmin.from, getUser: supabaseAdmin.auth.getUser };
  const listingPhotos = structuredClone(photos);
  const propertyMedia = structuredClone(media);
  const listings = [{
    id: listingId, host_id: ownerId, category, title: 'A place', location_text: 'Kilimani, Nairobi',
    publication_state: publicationState, availability_status: publicationState === 'published' ? 'available' : 'draft',
  }];
  const locations = structuredClone(pins);
  supabaseAdmin.auth.getUser = async (token) => ({
    data: { user: token === 'owner-token' ? { id: ownerId } : token === 'other-token' ? { id: otherId } : null },
    error: null,
  });
  supabaseAdmin.from = (table) => {
    if (table === 'profiles') return queryFor(table, [{ id: ownerId, role: 'host', niches: ['airbnb'] }, { id: otherId, role: 'host' }]);
    if (table === 'listings') return queryFor(table, listings);
    if (table === 'listing_locations') return queryFor(table, locations);
    if (table === 'listing_photos') return queryFor(table, listingPhotos);
    if (table === 'property_media') return queryFor(table, propertyMedia);
    return queryFor(table, []);
  };
  const app = express();
  app.use(express.json());
  app.use('/api', listingRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const call = async (path, method, body, token = 'owner-token') => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { response, body: await response.json().catch(() => ({})) };
  };
  try {
    await run({
      patch: (body, token) => call(`/listings/${listingId}`, 'PATCH', body, token),
      setStatus: (status, token) => call(`/listings/${listingId}/status`, 'PATCH', { status }, token),
      listings,
      locations,
      photos: listingPhotos,
      media: propertyMedia,
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    supabaseAdmin.from = previous.from;
    supabaseAdmin.auth.getUser = previous.getUser;
  }
}

test('a saved pin goes to listing_locations, with its address, and never onto the listing', async () => {
  await withListingServer({}, async ({ patch, listings, locations }) => {
    const saved = await patch({
      latitude: KILIMANI.latitude,
      longitude: KILIMANI.longitude,
      place_id: 'ChIJ_kilimani',
      formatted_address: '12 Rose Avenue, Kilimani, Nairobi',
    });
    assert.equal(saved.response.status, 200);
    assert.equal(locations.length, 1);
    assert.equal(locations[0].listing_id, listingId);
    assert.equal(locations[0].latitude, KILIMANI.latitude);
    assert.equal(locations[0].longitude, KILIMANI.longitude);
    assert.equal(locations[0].place_id, 'ChIJ_kilimani');
    assert.equal(locations[0].formatted_address, '12 Rose Avenue, Kilimani, Nairobi');
    assert.equal('latitude' in listings[0], false, 'the exact point must never be written to listings');
    assert.equal('formatted_address' in listings[0], false);
  });
});

test('moving the pin replaces the one row rather than adding another', async () => {
  const pins = [{ listing_id: listingId, latitude: -1.3, longitude: 36.8 }];
  await withListingServer({ pins }, async ({ patch, locations }) => {
    const moved = await patch({ latitude: -1.2655, longitude: 36.8025 });
    assert.equal(moved.response.status, 200);
    assert.equal(locations.length, 1);
    assert.equal(locations[0].latitude, -1.2655);
  });
});

test('half a pin, or a pin outside Kenya, is refused and saves nothing', async () => {
  await withListingServer({}, async ({ patch, locations }) => {
    const halfPin = await patch({ latitude: KILIMANI.latitude });
    assert.equal(halfPin.response.status, 400);
    assert.equal(halfPin.body.code, 'INVALID_LOCATION');

    const addressOnly = await patch({ formatted_address: '12 Rose Avenue' });
    assert.equal(addressOnly.response.status, 400);
    assert.match(addressOnly.body.error, /latitude and longitude/i);

    // Longitude and latitude the wrong way round: inside the allowed ranges, in the sea.
    const swapped = await patch({ latitude: 36.7833, longitude: -1.2921 });
    assert.equal(swapped.response.status, 400);
    assert.match(swapped.body.error, /outside Kenya/i);

    const nullIsland = await patch({ latitude: 0, longitude: 0 });
    assert.equal(nullIsland.response.status, 400);
    assert.equal(locations.length, 0);
  });
});

test('a video lets a listing publish without five photos, and a failed upload no longer holds it back', async () => {
  const pinned = [{ listing_id: listingId, ...KILIMANI }];
  const video = (status) => [{
    id: '55555555-5555-4555-8555-555555555555', property_id: listingId, media_type: 'video',
    status, deleted_at: null, storage_provider: 'r2',
  }];

  // Nothing to show: the photo minimum speaks, and says a video will do instead.
  await withListingServer({ pins: pinned }, async ({ setStatus }) => {
    const none = await setStatus('available');
    assert.equal(none.body.code, 'PHOTOS_REQUIRED');
    assert.match(none.body.error, /at least 5 photos, or a video/i);
  });

  // One video and no photos at all: the media rule is satisfied, so the next
  // check (this host's plan) is what answers.
  await withListingServer({ pins: pinned, media: video('ready') }, async ({ setStatus }) => {
    const withVideo = await setStatus('available');
    assert.notEqual(withVideo.body.code, 'PHOTOS_REQUIRED');
    assert.equal(withVideo.body.code, 'PLAN_REQUIRED');
  });

  // An upload that failed used to block publication for ever, reported as
  // "still processing". It is cleared out of the way instead.
  await withListingServer({ pins: pinned, media: video('failed'), photos: Array.from({ length: 5 }, (_, index) => ({ id: `photo-${index}`, listing_id: listingId })) },
    async ({ setStatus, media }) => {
      const past = await setStatus('available');
      assert.notEqual(past.body.code, 'LISTING_MEDIA_NOT_READY');
      assert.equal(past.body.code, 'PLAN_REQUIRED');
      assert.equal(media[0].status, 'deleted');
      assert.ok(media[0].deleted_at, 'and it is out of the way for good');
    });
});

test('only the host may pin their listing', async () => {
  await withListingServer({}, async ({ patch, locations }) => {
    const denied = await patch({ latitude: KILIMANI.latitude, longitude: KILIMANI.longitude }, 'other-token');
    assert.equal(denied.response.status, 403);
    assert.equal(locations.length, 0);
  });
});

test('a first publication needs the property pinned; one already published does not', async () => {
  await withListingServer({}, async ({ setStatus }) => {
    const unpinned = await setStatus('available');
    assert.equal(unpinned.response.status, 422);
    assert.equal(unpinned.body.code, 'LOCATION_REQUIRED');
    assert.match(unpinned.body.error, /Pin the property on the map/i);
  });

  // Pinned: the location gate passes and the next first-publication rule (photos) speaks.
  await withListingServer({ pins: [{ listing_id: listingId, ...KILIMANI }] }, async ({ setStatus }) => {
    const pinned = await setStatus('available');
    assert.equal(pinned.body.code, 'PHOTOS_REQUIRED');
  });

  // Published before the picker existed: it keeps going online unpinned.
  await withListingServer({ publicationState: 'published' }, async ({ setStatus }) => {
    const republished = await setStatus('available');
    assert.notEqual(republished.body.code, 'LOCATION_REQUIRED');
    // It reached the ordinary online checks instead (this host has no plan).
    assert.equal(republished.body.code, 'PLAN_REQUIRED');
  });
});

// ---------- What each viewer is told (server/lib/locationAccess.js) ----------

function locationSupabase({ pin = null, approx = { approx_lat: -1.285, approx_lng: 36.785 }, hostId = ownerId, bookings = [] } = {}) {
  const listing = {
    id: listingId, host_id: hostId, neighborhood: 'Kilimani', city: 'Nairobi', country: 'Kenya',
    location_status: pin ? 'confirmed' : 'unset', ...approx, pin: pin ? [pin] : [],
    live_until: new Date(Date.now() + 86400000).toISOString(), host: [{ deactivated_at: null }],
  };
  return { from: (table) => queryFor(table, table === 'bookings' ? bookings : [listing]) };
}

test('the public answer carries the approximate cell, never the point or the address', async () => {
  const supabase = locationSupabase({ pin: { ...KILIMANI, place_id: 'ChIJ_kilimani', formatted_address: '12 Rose Avenue' } });
  const result = await getListingLocation(supabase, { listingId, requestingUserId: null });
  assert.equal(result.level, 1);
  assert.deepEqual(result.location, {
    neighborhood: 'Kilimani', city: 'Nairobi', country: 'Kenya', location_status: 'confirmed',
    approx_lat: -1.285, approx_lng: 36.785,
  });
  assert.equal('latitude' in result.location, false);
  assert.equal('formatted_address' in result.location, false);
});

test('the host gets the exact point and its address from the pin', async () => {
  const supabase = locationSupabase({ pin: { ...KILIMANI, place_id: 'ChIJ_kilimani', formatted_address: '12 Rose Avenue' } });
  const result = await getListingLocation(supabase, { listingId, requestingUserId: ownerId });
  assert.equal(result.level, 4);
  assert.equal(result.location.latitude, KILIMANI.latitude);
  assert.equal(result.location.longitude, KILIMANI.longitude);
  assert.equal(result.location.formatted_address, '12 Rose Avenue');
});

test('distance is derived from the pin and comes back alone; no pin, no distance', async () => {
  const pinned = await getListingDistance(locationSupabase({ pin: KILIMANI }), {
    listingId, userLat: -1.2833, userLng: 36.8167,
  });
  assert.equal(typeof pinned.distance_km, 'number');
  assert.ok(pinned.distance_km > 3 && pinned.distance_km < 5, `expected about 4 km, got ${pinned.distance_km}`);
  assert.equal('latitude' in pinned, false);

  const unpinned = await getListingDistance(locationSupabase({ pin: null, approx: {} }), {
    listingId, userLat: -1.2833, userLng: 36.8167,
  });
  assert.equal(unpinned.distance_km, null);
});

test('a listing whose only media is a video still being prepared is remembered, not refused', async () => {
  const pinned = [{ listing_id: listingId, ...KILIMANI }];
  const inFlight = (status) => [{
    id: '66666666-6666-4666-8666-666666666666', property_id: listingId, media_type: 'video',
    status, deleted_at: null, storage_provider: 'r2',
  }];

  for (const status of ['pending', 'uploading', 'processing']) {
    await withListingServer({ pins: pinned, media: inFlight(status) }, async ({ setStatus, listings }) => {
      const queued = await setStatus('available');
      // 202: the host is not kept waiting, and the listing is not refused.
      assert.equal(queued.response.status, 202, status);
      assert.equal(queued.body.code, 'PUBLISH_WHEN_READY');
      assert.match(queued.body.error, /goes online as soon as it is ready — you can leave this page/);
      assert.ok(listings[0].publish_when_media_ready, 'the publication is remembered');
      assert.equal(listings[0].publication_state, 'draft', 'and nothing is online yet');
    });
  }

  // Pausing it, or taking it back to a draft, is the host changing their mind:
  // the video must not publish the listing behind them.
  for (const status of ['paused', 'draft']) {
    await withListingServer({ pins: pinned, listing: { publish_when_media_ready: new Date().toISOString() } },
      async ({ setStatus, listings }) => {
        assert.equal((await setStatus(status)).response.status, 200, status);
        assert.equal(listings[0].publish_when_media_ready, null, status);
      });
  }
});
