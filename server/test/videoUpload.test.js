process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test-service-role-key';
process.env.R2_ACCOUNT_ID = process.env.R2_ACCOUNT_ID || 'test-account';
process.env.R2_BUCKET_NAME = process.env.R2_BUCKET_NAME || 'test-bucket';
process.env.R2_ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID || 'test-access-key';
process.env.R2_SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY || 'test-secret';
process.env.VIDEO_UPLOADS_ENABLED = 'true';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const supabaseAdmin = require('../lib/supabaseClient');
require('./helpers/fakeClaims').followGetUser(supabaseAdmin.auth);
const mediaStorageService = require('../lib/mediaStorageService');
const videoFinalization = require('../lib/videoFinalization');
const thumbnailService = require('../lib/videoThumbnailService');
const videoEntitlement = require('../lib/videoEntitlement');

const propertyId = '11111111-1111-4111-8111-111111111111';
const mediaId = '22222222-2222-4222-8222-222222222222';
const uploadId = '33333333-3333-4333-8333-333333333333';
const user = { id: '44444444-4444-4444-8444-444444444444' };

thumbnailService.generateVideoThumbnail = async () => null;
const videoRoutes = require('../routes/videoRoutes');

async function withServer(options, run) {
  let insertedRecord = null;
  let reservedCount = options.count ?? 0;
  let recordExists = options.recordExists !== false;
  let recordStatus = options.recordStatus || 'pending';
  let expectedMediaId = mediaId;
  let expectedUploadId = options.recordUploadId || uploadId;
  let savedDuration = null;
  let finalizations = 0;
  let finalizationFilters = null;
  const reservations = [];
  const fingerprintLookups = [];
  const clearedRows = [];
  let storedBytes = null;
  let finalization = Promise.resolve();
  const mediaRecord = {
    id: expectedMediaId,
    property_id: propertyId,
    host_id: user.id,
    upload_id: expectedUploadId,
    media_type: 'video',
    deleted_at: null,
    storage_key: 'videos/test/original.mp4',
    original_filename: 'clip.mp4',
    mime_type: 'video/mp4',
  };

  supabaseAdmin.auth.getUser = async () => ({ data: { user }, error: null });
  supabaseAdmin.rpc = async (name, params) => {
    if (name === 'claim_property_video_finalization') {
      if (options.changeStateAtClaim) recordStatus = options.changeStateAtClaim;
      const identifiersMatch = params.p_property_id === propertyId
        && params.p_media_id === expectedMediaId
        && params.p_host_id === user.id
        && params.p_upload_id === expectedUploadId;
      if (!recordExists || !identifiersMatch || !['pending', 'uploading'].includes(recordStatus)) {
        return { data: [], error: null };
      }
      recordStatus = 'processing';
      return { data: [{ ...mediaRecord, status: 'processing' }], error: null };
    }
    assert.equal(name, 'reserve_property_video_upload');
    reservations.push(params);
    if (reservedCount >= params.p_max_count) return { data: [{ reserved: false, current_count: reservedCount }], error: null };
    reservedCount += 1;
    expectedMediaId = params.p_media_id;
    expectedUploadId = params.p_upload_id;
    mediaRecord.id = expectedMediaId;
    mediaRecord.upload_id = expectedUploadId;
    insertedRecord = { ...params, status: 'pending' };
    return { data: [{ reserved: true, current_count: reservedCount - 1 }], error: null };
  };
  supabaseAdmin.from = (table) => {
    if (table === 'listings') {
      const query = {
        select() { return this; },
        eq() { return this; },
        in() { return this; },
        single: async () => ({ data: { id: propertyId, host_id: user.id, category: options.category || 'airbnb' }, error: null }),
        // The host's other listings, for the plan's video count (none use video here).
        then: (resolve) => resolve({ data: [], error: null }),
      };
      return query;
    }
    // The host's plan: Airbnb Pro, video on up to 2 listings (server/lib/videoEntitlement.js).
    if (table === 'host_subscriptions') {
      const query = {
        select() { return this; }, eq() { return this; }, in() { return this; }, order() { return this; }, limit() { return this; },
        maybeSingle: async () => ({ data: options.noPlan ? null : {
          id: 'sub-1', host_id: user.id, plan_id: 'airbnb_pro', status: 'active', niche: 'airbnb',
          current_period_end: new Date(Date.now() + 86400000).toISOString(),
          billing_plans: { id: 'airbnb_pro', display_name: 'Pro', features: { video_listings: true, video_listing_limit: 2 } },
        }, error: null }),
      };
      return query;
    }

    const query = {
      mode: null,
      filters: {},
      updateValues: null,
      select(_columns, selectOptions) {
        if (selectOptions && selectOptions.count === 'exact') this.mode = 'count';
        else if (!this.mode) this.mode = 'media';
        return this;
      },
      eq(column, value) { this.filters[column] = value; return this; },
      neq(column, value) { this.filters[`not:${column}`] = value; return this; },
      in() { return this; },
      is(column, value) { this.filters[column] = value; return this; },
      lte(column, value) { this.filters[`lte:${column}`] = value; return this; },
      insert(record) {
        insertedRecord = record;
        this.mode = 'insert';
        return this;
      },
      update(values) {
        this.mode = 'update';
        this.updateValues = values;
        // An upload cleared out of the way so the same file can be sent again.
        if (values && values.status === 'deleted') clearedRows.push(values);
        return this;
      },
      single() {
        if (this.mode === 'insert') return Promise.resolve({ data: insertedRecord, error: null });
        if (this.mode === 'media') {
          const result = recordExists
            ? { data: { ...mediaRecord, status: recordStatus }, error: null }
            : { data: null, error: { code: 'PGRST116' } };
          if (options.deleteAfterLookup) recordExists = false;
          return Promise.resolve(result);
        }
        return Promise.resolve({
          data: { ...mediaRecord, status: recordStatus, duration_seconds: savedDuration },
          error: null,
        });
      },
      maybeSingle() {
        // "Has this listing already got this picked file?" (upload-init).
        if (this.filters.source_fingerprint) {
          fingerprintLookups.push(this.filters.source_fingerprint);
          return Promise.resolve({
            data: options.earlierUpload
              ? { ...mediaRecord, status: 'pending', ...options.earlierUpload }
              : null,
            error: null,
          });
        }
        const currentRecord = { ...mediaRecord, status: recordStatus };
        // A plain read (the route that says how far an upload has got).
        if (this.mode === 'media') {
          const read = { ...currentRecord, duration_seconds: savedDuration };
          return Promise.resolve(recordExists ? { data: read, error: null } : { data: null, error: null });
        }
        const matches = Object.entries(this.filters).every(([column, value]) => {
          if (column.startsWith('not:')) return recordStatus !== value;
          if (column.startsWith('lte:')) return true;
          if (column === 'deleted_at') return value === null;
          return currentRecord[column] === value;
        });
        if (this.updateValues && this.updateValues.status === 'ready') {
          finalizationFilters = { ...this.filters };
        }
        if (this.mode !== 'update' || !recordExists || !matches) {
          return Promise.resolve({ data: null, error: null });
        }
        if (this.updateValues.status) recordStatus = this.updateValues.status;
        if (Object.prototype.hasOwnProperty.call(this.updateValues, 'duration_seconds')) {
          savedDuration = this.updateValues.duration_seconds;
        }
        return Promise.resolve({
          data: { ...mediaRecord, status: recordStatus, duration_seconds: savedDuration },
          error: null,
        });
      },
      then(resolve, reject) {
        if (this.mode === 'count') {
          if (options.countThrows) return Promise.reject(new Error('database unavailable')).then(resolve, reject);
          if (options.countError) {
            return Promise.resolve({ count: null, error: new Error('database unavailable') }).then(resolve, reject);
          }
          return Promise.resolve({ count: options.count ?? 0, error: null }).then(resolve, reject);
        }
        return Promise.resolve({ error: null }).then(resolve, reject);
      },
    };
    return query;
  };

  mediaStorageService.generateR2ObjectKey = (_hostId, _propertyId, _mediaId, extension) =>
    `videos/test/original.${extension}`;
  mediaStorageService.generateR2UploadAuthorization = async () => ({
    uploadUrl: 'https://r2.example/upload',
    endpoint: 'https://r2.example',
    bucketName: 'test-bucket',
    objectKey: mediaRecord.storage_key,
    contentType: 'video/mp4',
    maxFileSize: 1024,
  });
  mediaStorageService.getR2ObjectMetadata = async () => ({
    exists: true,
    contentLength: 100,
    contentType: 'video/mp4',
  });
  // The route claims the upload and starts the queue; the queue's own work is
  // what this harness runs, on the row the claim returns.
  videoFinalization.pumpVideoQueue = () => {
    const claimed = { ...mediaRecord, status: 'processing', processing_attempts: 1 };
    finalizations++;
    finalization = (async () => {
      if (options.optimizationDelay) await new Promise((resolve) => setTimeout(resolve, options.optimizationDelay));
      if (options.changeStateBeforeReady) recordStatus = options.changeStateBeforeReady;
      return videoFinalization.finishVideo(claimed, {
        supabaseAdmin,
        mediaStorageService: {
          downloadR2Object: async () => Buffer.alloc(100),
          uploadR2Object: async (key, buffer, type) => { storedBytes = { key, size: buffer.length, type }; },
        },
        mediaOptimizationService: {
          optimizeVideoBuffer: async () => ({
            optimized: true, mimeType: 'video/mp4', buffer: Buffer.alloc(80),
            durationSeconds: options.actualDuration, width: 1280, height: 720,
          }),
        },
        thumbnailService: { generateVideoThumbnail: async () => 'videos/test/thumbnail.jpg' },
      });
    })();
    return finalization;
  };

  const app = express();
  app.use(express.json());
  app.use(videoRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));

  try {
    const address = server.address();
    const send = async (path, body, method = 'POST') => {
      const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
        method,
        headers: {
          authorization: 'Bearer test-token',
          'content-type': 'application/json',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: response.status, body: await response.json() };
    };
    await run({
      send,
      get insertedRecord() { return insertedRecord; },
      get recordStatus() { return recordStatus; },
      get savedDuration() { return savedDuration; },
      get finalizations() { return finalizations; },
      get finalizationFilters() { return finalizationFilters; },
      get storedBytes() { return storedBytes; },
      reservations,
      fingerprintLookups,
      clearedRows,
      /** The background work the request handed off, once it is done. */
      settled: () => finalization,
    });
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

function initBody(durationSeconds) {
  return {
    filename: 'clip.mp4',
    mimeType: 'video/mp4',
    fileSize: 100,
    ...(durationSeconds === undefined ? {} : { durationSeconds }),
  };
}

test('accepts WebM MIME and preserves its extension in upload initialization', async () => {
  assert.deepEqual(videoEntitlement.validateVideoFile('clip.webm', 'video/webm', 100), { valid: true });
  assert.equal(videoEntitlement.getFileExtension('clip.WEBM'), 'webm');
  await withServer({ count: 0 }, async (state) => {
    const response = await state.send(`/properties/${propertyId}/videos/upload-init`, {
      filename: 'clip.webm', mimeType: 'video/webm', fileSize: 100,
    });
    assert.equal(response.status, 200);
    assert.equal(state.insertedRecord.p_mime_type, 'video/webm');
    assert.equal(state.insertedRecord.p_storage_key.endsWith('.webm'), true);
  });
});

test('rejects unsupported video MIME types and keeps extension fallback safe', () => {
  assert.equal(videoEntitlement.validateVideoFile('clip.avi', 'video/x-msvideo', 100).valid, false);
  assert.equal(videoEntitlement.getFileExtension('clip.avi'), 'mp4');
});

test('failed rows do not consume quota while ready videos still do', async () => {
  const eligibleStatuses = ['pending', 'uploading', 'processing', 'ready'];
  assert.deepEqual(eligibleStatuses, ['pending', 'uploading', 'processing', 'ready']);
  // Count query explicitly filters to these quota-reserving lifecycle states;
  // failed/deleted rows are consequently excluded and ready rows retained.
  let filteredStatuses;
  const query = {
    select() { return this; }, eq() { return this; },
    in(_column, values) { filteredStatuses = values; return this; },
    is() { return this; }, then(resolve) { return Promise.resolve({ count: 1, error: null }).then(resolve); },
  };
  const count = await videoEntitlement.getPropertyVideoCount({ from: () => query }, propertyId);
  assert.equal(count, 1);
  assert.deepEqual(filteredStatuses, eligibleStatuses);
});

test('concurrent upload initialization cannot exceed the quota', async () => {
  await withServer({ count: videoEntitlement.VIDEO_MAX_COUNT_PER_PROPERTY - 1 }, async (state) => {
    const results = await Promise.all([initializeUpload(state.send), initializeUpload(state.send)]);
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 403]);
  });
});

async function initializeUpload(send, durationSeconds) {
  return send(`/properties/${propertyId}/videos/upload-init`, initBody(durationSeconds));
}

async function completeUpload(send, durationSeconds, currentUploadId = uploadId, currentMediaId = mediaId) {
  return send(`/properties/${propertyId}/videos/${currentMediaId}/complete`, {
    uploadId: currentUploadId,
    ...(durationSeconds === undefined ? {} : { durationSeconds }),
  });
}

test('allows initialization below the video-count limit', async () => {
  await withServer({ count: videoEntitlement.VIDEO_MAX_COUNT_PER_PROPERTY - 1 }, async (state) => {
    const response = await initializeUpload(state.send);
    assert.equal(response.status, 200);
    assert.equal(state.insertedRecord.status, 'pending');
  });

  test('video upload initialization and finalization work for every niche with video plans', async (t) => {
    for (const category of ['hotel', 'airbnb', 'venue']) {
      await t.test(category, async () => {
        await withServer({ category, count: 0, actualDuration: 3 }, async (state) => {
          const initialized = await initializeUpload(state.send);
          assert.equal(initialized.status, 200);
          const completed = await completeUpload(state.send, undefined, initialized.body.uploadId, initialized.body.mediaId);
          assert.equal(completed.status, 202);
          assert.deepEqual(await state.settled(), { status: 'ready', attempt: 1 });
        });
      });
    }
  });

  test('Silver / Gold niches and hosts without a video plan are refused before anything is reserved', async (t) => {
    for (const options of [{ category: 'property' }, { category: 'shop' }, { category: 'office' }, { category: 'airbnb', noPlan: true }]) {
      await t.test(JSON.stringify(options), async () => {
        await withServer({ ...options, count: 0 }, async (state) => {
          const response = await initializeUpload(state.send);
          assert.equal(response.status, 403);
          assert.equal(state.insertedRecord, null);
        });
      });
    }
  });
});

test('blocks initialization at the video-count limit', async () => {
  await withServer({ count: videoEntitlement.VIDEO_MAX_COUNT_PER_PROPERTY }, async (state) => {
    const response = await initializeUpload(state.send);
    assert.equal(response.status, 403);
    assert.equal(state.insertedRecord, null);
  });
});

for (const options of [{ countError: true }, { countThrows: true }]) {
  test(`fails initialization on a video-count ${options.countError ? 'query error' : 'thrown error'}`, async () => {
    await withServer(options, async (state) => {
      const response = await initializeUpload(state.send);
      assert.equal(response.status, 500);
      assert.equal(state.insertedRecord, null);
    });
  });
}

test('a video longer than the limit is refused, whatever duration the client reported', async () => {
  for (const reported of [10, undefined]) {
    await withServer({ count: 0, actualDuration: videoEntitlement.VIDEO_MAX_DURATION_SECONDS + 1 }, async (state) => {
      const initialized = await initializeUpload(state.send, reported);
      assert.equal(initialized.status, 200);
      // The upload is accepted: how long the video really is takes a probe,
      // which happens after the answer.
      const response = await completeUpload(state.send, reported, initialized.body.uploadId, initialized.body.mediaId);
      assert.equal(response.status, 202);
      assert.deepEqual(await state.settled(), { status: 'failed', reason: 'too-long', attempt: 1 });
      assert.equal(state.recordStatus, 'failed');
      assert.equal(state.storedBytes, null, 'nothing a listing could show was stored');
    });
  }
});

test('the upload answers as soon as the file is there, and the video is finished after it', async () => {
  await withServer({ count: 0, actualDuration: 3 }, async (state) => {
    const initialized = await initializeUpload(state.send);
    assert.equal(initialized.status, 200);
    const response = await completeUpload(state.send, 2, initialized.body.uploadId, initialized.body.mediaId);
    // Accepted, not finished: a transcode takes longer than a request may be held open.
    assert.equal(response.status, 202);
    assert.equal(response.body.status, 'processing');
    assert.equal(state.finalizations, 1);

    assert.deepEqual(await state.settled(), { status: 'ready', attempt: 1 });
    assert.equal(state.recordStatus, 'ready');
    assert.equal(state.savedDuration, 3, 'the duration the probe found, not the one the browser reported');
    assert.deepEqual(state.storedBytes, { key: 'videos/test/original.mp4', size: 80, type: 'video/mp4' },
      'the transcoded video is what a guest plays');
    assert.deepEqual(state.finalizationFilters, {
      id: initialized.body.mediaId,
      property_id: propertyId,
      host_id: user.id,
      upload_id: initialized.body.uploadId,
      media_type: 'video',
      status: 'processing',
      deleted_at: null,
    });
  });
});

test('the host can follow the upload: the video says how far it has got', async () => {
  await withServer({ count: 0, actualDuration: 3, optimizationDelay: 60 }, async (state) => {
    const initialized = await initializeUpload(state.send);
    await completeUpload(state.send, 2, initialized.body.uploadId, initialized.body.mediaId);
    const url = `/properties/${propertyId}/videos/${initialized.body.mediaId}`;
    const processing = await state.send(url, undefined, 'GET');
    assert.equal(processing.status, 200);
    assert.equal(processing.body.status, 'processing', 'still being finished');
    await state.settled();
    const ready = await state.send(url, undefined, 'GET');
    assert.equal(ready.body.status, 'ready');
    assert.equal(ready.body.durationSeconds, 3);
  });
});

test('completion conflicts if the media record disappears after its scoped lookup', async () => {
  await withServer({ deleteAfterLookup: true, actualDuration: 3 }, async (state) => {
    const response = await completeUpload(state.send);
    assert.equal(response.status, 409);
    assert.notEqual(state.recordStatus, 'ready');
    assert.equal(state.finalizations, 0);
  });
});

test('completion rejects an upload ID that does not match its media record', async () => {
  await withServer({ recordUploadId: '55555555-5555-4555-8555-555555555555' }, async (server) => {
    const response = await completeUpload(server.send);
    assert.equal(response.status, 400);
    assert.equal(server.finalizations, 0);
    assert.notEqual(server.recordStatus, 'ready');
  });
});

test('completion conflicts when another operation changes the lifecycle before the claim', async () => {
  await withServer({ changeStateAtClaim: 'failed', actualDuration: 3 }, async (state) => {
    const response = await completeUpload(state.send);
    assert.equal(response.status, 409);
    assert.equal(state.recordStatus, 'failed');
    assert.equal(state.finalizations, 0);
  });
});

test('finishing a video cannot overwrite a lifecycle change made while it ran', async () => {
  await withServer({ changeStateBeforeReady: 'failed', actualDuration: 3 }, async (state) => {
    const response = await completeUpload(state.send);
    assert.equal(response.status, 202);
    assert.deepEqual(await state.settled(), { status: 'abandoned', attempt: 1 });
    assert.equal(state.recordStatus, 'failed', 'what happened to the row meanwhile stands');
  });
});

test('concurrent completion requests claim and hand off a video only once', async () => {
  await withServer({ optimizationDelay: 20, actualDuration: 3 }, async (state) => {
    const results = await Promise.all([
      completeUpload(state.send),
      completeUpload(state.send),
    ]);
    assert.deepEqual(results.map((result) => result.status).sort(), [202, 409]);
    assert.equal(state.finalizations, 1);
    assert.deepEqual(await state.settled(), { status: 'ready', attempt: 1 });
    assert.equal(state.recordStatus, 'ready');
  });
});

test('video deletion cannot remove an upload while finalization is processing', async () => {
  await withServer({ optimizationDelay: 50, actualDuration: 3 }, async (state) => {
    const completion = completeUpload(state.send);
    while (state.finalizations === 0) await new Promise((resolve) => setTimeout(resolve, 1));
    const deletion = await state.send(
      `/properties/${propertyId}/videos/${mediaId}`,
      undefined,
      'DELETE'
    );
    assert.equal(deletion.status, 409);
    assert.equal((await completion).status, 202);
    await state.settled();
    assert.equal(state.recordStatus, 'ready');
  });
});

// ---------- One picked file is one video on the listing ----------

const FINGERPRINT = 'clip.mp4|100|1764700000000';
const identifiedBody = (extra = {}) => ({ ...initBody(30), sourceFingerprint: FINGERPRINT, ...extra });

test('a video already being finished, or finished, is not uploaded again', async () => {
  for (const status of ['processing', 'ready']) {
    await withServer({ earlierUpload: { status } }, async ({ send, reservations, fingerprintLookups }) => {
      const answer = await send(`/properties/${propertyId}/videos/upload-init`, identifiedBody());
      assert.equal(answer.status, 200, status);
      assert.equal(answer.body.reused, true);
      assert.equal(answer.body.status, status);
      assert.equal(answer.body.mediaId, mediaId, 'the video the listing already has');
      assert.equal(answer.body.uploadAuthorization, undefined, 'nothing to send');
      assert.deepEqual(fingerprintLookups, [FINGERPRINT]);
      assert.equal(reservations.length, 0, 'it takes no further video place');
    });
  }
});

test('an upload that never finished is continued: the same video, a signed URL that has not expired', async () => {
  await withServer({ earlierUpload: { status: 'pending' } }, async ({ send, reservations }) => {
    const answer = await send(`/properties/${propertyId}/videos/upload-init`, identifiedBody());
    assert.equal(answer.status, 200);
    assert.equal(answer.body.resumed, true);
    assert.equal(answer.body.mediaId, mediaId);
    assert.equal(answer.body.uploadId, uploadId, 'completion still matches the row');
    assert.ok(answer.body.uploadAuthorization.uploadUrl);
    assert.equal(reservations.length, 0);
  });
});

test('a video that failed for a reason this file cannot get past is refused, not uploaded again', async () => {
  await withServer({ earlierUpload: { status: 'failed', processing_error_code: 'too-long' } },
    async ({ send, reservations, clearedRows }) => {
      const answer = await send(`/properties/${propertyId}/videos/upload-init`, identifiedBody());
      assert.equal(answer.status, 422);
      assert.equal(answer.body.code, 'too-long');
      assert.match(answer.body.error, /longer than 90 seconds/);
      assert.equal(reservations.length, 0);
      assert.equal(clearedRows.length, 0, 'the record stays, so the reason survives');
    });
  await withServer({ earlierUpload: { status: 'failed', processing_error_code: 'unreadable' } }, async ({ send }) => {
    const answer = await send(`/properties/${propertyId}/videos/upload-init`, identifiedBody());
    assert.equal(answer.status, 422);
    assert.match(answer.body.error, /could not be read as a video/);
  });
});

test('a video that failed for a reason worth another go is cleared, and the file goes up again', async () => {
  for (const code of ['storage', 'transcode', 'database', 'abandoned', null]) {
    await withServer({ earlierUpload: { status: 'failed', processing_error_code: code } },
      async ({ send, reservations, clearedRows }) => {
        const answer = await send(`/properties/${propertyId}/videos/upload-init`, identifiedBody());
        assert.equal(answer.status, 200, String(code));
        assert.ok(answer.body.uploadAuthorization.uploadUrl, 'a new upload');
        assert.equal(clearedRows.length, 1, 'the dead row stops holding its place');
        assert.equal(reservations.length, 1);
      });
  }
});

test('the reservation is told which picked file it is, and an upload without one still works', async () => {
  await withServer({}, async ({ send, reservations }) => {
    assert.equal((await send(`/properties/${propertyId}/videos/upload-init`, identifiedBody())).status, 200);
    assert.equal(reservations[0].p_source_fingerprint, FINGERPRINT);
  });
  // An older browser, or any caller that does not send one: nothing is looked up.
  await withServer({}, async ({ send, reservations, fingerprintLookups }) => {
    assert.equal((await send(`/properties/${propertyId}/videos/upload-init`, initBody(30))).status, 200);
    assert.deepEqual(fingerprintLookups, []);
    assert.equal(reservations[0].p_source_fingerprint, null);
  });
});

test('the listing, not the browser, decides a video is already there', () => {
  const read = (...parts) => require('node:fs').readFileSync(require('node:path').join(__dirname, '..', ...parts), 'utf8');
  // The index that makes it true however many tabs, retries or reloads there are.
  const migration = read('migrations', '20261203_000113_durable_listing_media.sql');
  assert.match(migration, /create unique index if not exists property_media_listing_fingerprint_key/);
  // Reserved with the row, so two uploads of one file cannot both get a place.
  const reservation = read('migrations', '20261203_000114_video_upload_records_its_file.sql');
  assert.match(reservation, /nullif\(p_source_fingerprint, ''\)/);
  assert.match(reservation, /drop function if exists public\.reserve_property_video_upload\(uuid, uuid, uuid, text, text, text, text, text, bigint, integer\);/,
    'only one reservation function is left');
  // And the browser sends what it picked.
  assert.match(read('..', 'client', 'lib', 'listWizard', 'api.ts'), /sourceFingerprint: fileFingerprint\(file\),/);
  assert.match(read('..', 'client', 'lib', 'listWizard', 'api.ts'), /if \(init\.reused\) return mediaId;/);
});
