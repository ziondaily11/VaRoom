'use strict';

process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test-service-role-key';

const test = require('node:test');
const assert = require('node:assert/strict');
const { publishedObjectKey, promoteFinishedVideo, promoteListingMedia } = require('../lib/listingMediaPromotion');

const listingId = '11111111-1111-4111-8111-111111111111';
const hostId = '22222222-2222-4222-8222-222222222222';
const photoSource = `drafts/photos/production/${hostId}/${listingId}/photo-id/original.jpg`;
const videoSource = `drafts/videos/production/${hostId}/${listingId}/media-id/original.mp4`;

test('maps private draft keys into the published media namespaces', () => {
  assert.equal(
    publishedObjectKey(photoSource),
    `photos/production/listing-photos/${hostId}/photo-id/original.jpg`,
  );
  assert.equal(
    publishedObjectKey(videoSource),
    `videos/production/${hostId}/${listingId}/media-id/original.mp4`,
  );
  assert.equal(publishedObjectKey('videos/production/legacy/key.mp4'), null);
});

test('copies and verifies media before changing its authoritative database reference', async () => {
  const events = [];
  const media = [{
    id: 'media-id',
    host_id: hostId,
    storage_key: videoSource,
    thumbnail_key: videoSource.replace('/original.mp4', '/thumbnail.jpg'),
    status: 'ready',
  }];
  const photos = [{ storage_path: photoSource }];
  const supabaseAdmin = {
    from(table) {
      return {
        select() { return this; },
        eq() { return this; },
        is() { return this; },
        upsert(values) {
          events.push(['retain', table, values.object_key]);
          return Promise.resolve({ error: null });
        },
        update(values) {
          this.values = values;
          events.push(['update', table, values]);
          return this;
        },
        async maybeSingle() {
          events.push(['persisted', table]);
          if (table === 'property_media') {
            media[0] = { ...media[0], ...this.values };
            return { data: { id: media[0].id }, error: null };
          }
          photos[0] = { ...photos[0], ...this.values };
          return { data: { storage_path: photos[0].storage_path }, error: null };
        },
        then(resolve, reject) {
          const data = table === 'draft_media_upload_sessions' ? [] : table === 'listing_photos' ? photos : media;
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
    },
  };
  const storage = {
    async copyR2Object(source, destination) {
      events.push(['copy', source, destination]);
      return { exists: true };
    },
  };

  await promoteListingMedia(listingId, { supabaseAdmin, mediaStorageService: storage, hostId });
  for (const event of events.filter((item) => item[0] === 'persisted')) {
    const previousCopy = events.slice(0, events.indexOf(event)).some((item) => item[0] === 'copy');
    assert.equal(previousCopy, true);
  }
  assert.equal(media[0].storage_key.startsWith('videos/'), true);
  assert.equal(media[0].thumbnail_key.startsWith('videos/'), true);
  assert.equal(photos[0].storage_path.startsWith('photos/'), true);
});

test('a failed upload is stepped over, and one still being finished stops publication', async () => {
  const promotion = (status) => {
    const media = [{ id: 'media-id', host_id: hostId, storage_key: videoSource, status }];
    const copies = [];
    const supabaseAdmin = {
      from(table) {
        return {
          select() { return this; },
          eq() { return this; },
          is() { return this; },
          upsert() { return Promise.resolve({ error: null }); },
          update(values) { this.values = values; return this; },
          async maybeSingle() { return { data: { id: 'media-id' }, error: null }; },
          then(resolve, reject) {
            const data = table === 'property_media' ? media : [];
            return Promise.resolve({ data, error: null }).then(resolve, reject);
          },
        };
      },
    };
    const mediaStorageService = {
      async copyR2Object(source, destination) { copies.push(destination); return { exists: true }; },
      async verifyR2ObjectExists() { return false; },
    };
    return {
      run: () => promoteListingMedia(listingId, { supabaseAdmin, mediaStorageService, hostId, scheduleVariants() {} }),
      copies,
    };
  };

  // An upload whose transcode failed has nothing to promote, and must not hold
  // the listing back: it used to refuse publication for ever.
  const failed = promotion('failed');
  await failed.run();
  assert.deepEqual(failed.copies, [], 'nothing of a failed upload is promoted');

  // Nor does one still being uploaded or transcoded: the listing goes online
  // with what it has, and the finalizer puts the video on it when it is done
  // (lib/videoFinalization.js promoteFinishedVideo).
  for (const status of ['pending', 'uploading', 'processing']) {
    const coming = promotion(status);
    await coming.run();
    assert.deepEqual(coming.copies, [], status);
  }
});

test('a video finished after its listing went online is moved out of the draft area and made public', async () => {
  const copies = [];
  let saved = null;
  const supabaseAdmin = {
    from(table) {
      const query = {
        select() { return query; },
        eq() { return query; },
        is() { return query; },
        upsert() { return Promise.resolve({ error: null }); },
        update(values) { if (table === 'property_media') saved = values; return query; },
        async maybeSingle() { return { data: { id: 'media-id' }, error: null }; },
        then(resolve, reject) { return Promise.resolve({ data: [], error: null }).then(resolve, reject); },
      };
      return query;
    },
  };
  const media = {
    id: 'media-id', property_id: listingId, host_id: hostId,
    storage_key: videoSource, thumbnail_key: videoSource.replace('original.mp4', 'thumbnail.jpg'),
  };
  const added = await promoteFinishedVideo(media, {
    supabaseAdmin,
    mediaStorageService: { async copyR2Object(source, destination) { copies.push(destination); return { exists: true }; } },
  });
  assert.equal(added, true);
  // Both objects leave the draft area, or the draft retention would delete
  // them from under a live listing.
  assert.deepEqual(copies, [saved.storage_key, saved.thumbnail_key]);
  for (const key of copies) assert.ok(!key.startsWith('drafts/'), key);
  assert.equal(saved.visibility, 'public', 'a guest can see it at once');
});

test('leaves draft references unchanged if an R2 copy cannot be verified', async () => {
  const media = [{ id: 'media-id', host_id: hostId, storage_key: videoSource, status: 'ready' }];
  const supabaseAdmin = {
    from(table) {
      return {
        select() { return this; },
        eq() { return this; },
        is() { return this; },
        upsert: async () => ({ error: null }),
        update() { throw new Error(`Database reference should not change: ${table}`); },
        then(resolve, reject) {
          const data = table === 'draft_media_upload_sessions' ? [] : table === 'listing_photos' ? [] : media;
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
    },
  };
  await assert.rejects(
    promoteListingMedia(listingId, {
      supabaseAdmin,
      hostId,
      mediaStorageService: { copyR2Object: async () => { throw new Error('copy failed'); } },
    }),
    /copy failed/,
  );
  assert.equal(media[0].storage_key, videoSource);
});

test('a video\'s own draft objects are not mistaken for photos still being uploaded', async () => {
  // Reserving a video writes two draft_media_upload_sessions rows, for the file
  // and for its picture, so the retention can clean them up. They are never
  // attached to listing_photos, and counting them as photos still landing
  // refused every listing that had a video: "Listing media is not ready to
  // publish", for the thirty minutes until the rows expired.
  const soon = new Date(Date.now() + 25 * 60 * 1000).toISOString();
  const sessions = [
    { object_key: videoSource, listing_id: listingId, completed_at: new Date().toISOString(), expires_at: soon, created_at: new Date().toISOString() },
    { object_key: videoSource.replace('original.mp4', 'thumbnail.jpg'), listing_id: listingId, completed_at: new Date().toISOString(), expires_at: soon, created_at: new Date().toISOString() },
  ];
  const media = [{ id: 'media-id', host_id: hostId, storage_key: videoSource, status: 'ready' }];
  const copies = [];
  const supabaseAdmin = {
    from(table) {
      const query = {
        select() { return query; },
        eq() { return query; },
        is() { return query; },
        upsert() { return Promise.resolve({ error: null }); },
        update() { return query; },
        async maybeSingle() { return { data: { id: 'media-id', storage_path: 'x' }, error: null }; },
        then(resolve, reject) {
          const data = table === 'draft_media_upload_sessions' ? sessions : table === 'property_media' ? media : [];
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  };
  let asked = 0;
  const mediaStorageService = {
    async copyR2Object(source, destination) { copies.push(destination); return { exists: true }; },
    async verifyR2ObjectExists() { asked += 1; return true; },
  };
  await promoteListingMedia(listingId, { supabaseAdmin, mediaStorageService, hostId, scheduleVariants() {} });
  assert.equal(asked, 0, 'a video in storage is not an upload in progress');
  assert.equal(copies.length, 1, 'and the video is promoted');
});
