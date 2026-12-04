'use strict';

// Finishing an uploaded listing video, against real video files: the work
// that used to happen inside the request the browser held open.

process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test-service-role-key';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const ffmpegPath = require('ffmpeg-static');
const { classifyFailure, drainVideoQueue, finishVideo, pumpVideoQueue, settleListingForVideo } = require('../lib/videoFinalization');
const mediaOptimizationService = require('../lib/mediaOptimizationService');
const thumbnailService = require('../lib/videoThumbnailService');

const execFileAsync = promisify(execFile);
const ffmpeg = (args) => execFileAsync(ffmpegPath, args, { windowsHide: true, maxBuffer: 512 * 1024 * 1024 });

const claimed = {
  id: '22222222-2222-4222-8222-222222222222',
  property_id: '11111111-1111-4111-8111-111111111111',
  host_id: '44444444-4444-4444-8444-444444444444',
  upload_id: '33333333-3333-4333-8333-333333333333',
  storage_key: 'drafts/videos/test/host/listing/media/original.mp4',
  mime_type: 'video/mp4',
};

/** A database and an R2 that only record what they were asked to do. */
function fakes(bytes) {
  const log = { downloads: 0, stored: null, thumbnail: null, updates: [], filters: null };
  const supabaseAdmin = {
    from(table) {
      // What a finished video means for its listing is settled separately
      // (settleListingForVideo, below); here the listing is simply not found.
      if (table === 'listings') {
        const listingQuery = {
          select() { return listingQuery; },
          update() { return listingQuery; },
          eq() { return listingQuery; },
          is() { return listingQuery; },
          not() { return listingQuery; },
          maybeSingle: async () => ({ data: null, error: null }),
          then(resolve, reject) { return Promise.resolve({ data: null, error: null }).then(resolve, reject); },
        };
        return listingQuery;
      }
      const query = {
        update(values) { log.updates.push(values); query.values = values; return query; },
        eq(column, value) { query.filters = { ...(query.filters || {}), [column]: value }; return query; },
        is(column, value) { query.filters = { ...(query.filters || {}), [column]: value }; return query; },
        select() { return query; },
        maybeSingle: async () => { log.filters = query.filters; return { data: { id: claimed.id }, error: null }; },
      };
      return query;
    },
  };
  const mediaStorageService = {
    downloadR2Object: async () => { log.downloads += 1; return bytes; },
    uploadR2Object: async (key, buffer, type) => { log.stored = { key, buffer, type }; },
  };
  return { log, supabaseAdmin, mediaStorageService };
}

/** What a stored video really is, read back with ffmpeg. */
async function codecsOf(buffer) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-read-'));
  const file = path.join(dir, 'video.mp4');
  try {
    await fs.writeFile(file, buffer);
    const probe = await ffmpeg(['-hide_banner', '-i', file, '-t', '0', '-f', 'null', '-']).catch((error) => error);
    const output = String(probe.stderr || '');
    const video = output.match(/Stream #\d+:\d+[^\n]*Video:\s*([a-z0-9]+)/i);
    const audio = output.match(/Stream #\d+:\d+[^\n]*Audio:\s*([a-z0-9_]+)/i);
    return { video: video ? video[1].toLowerCase() : null, audio: audio ? audio[1].toLowerCase() : null };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

let fixtures = null;
async function clips() {
  if (fixtures) return fixtures;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-'));
  const h264 = path.join(dir, 'clip.mp4');
  const hevc = path.join(dir, 'phone.mov');
  const long = path.join(dir, 'long.mp4');
  await ffmpeg(['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=15:duration=2',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', h264]);
  // What a phone records: HEVC, which a browser cannot play.
  await ffmpeg(['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=15:duration=2',
    '-c:v', 'libx265', '-preset', 'ultrafast', '-crf', '28', '-pix_fmt', 'yuv420p', '-tag:v', 'hvc1', '-an', hevc]);
  await ffmpeg(['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=10:duration=7',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '35', '-pix_fmt', 'yuv420p', '-an', long]);
  // What a real recording is: a length that is not a whole number of seconds.
  const fraction = path.join(dir, 'fraction.mp4');
  await ffmpeg(['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=15:duration=2.53',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '35', '-pix_fmt', 'yuv420p', '-an', fraction]);
  fixtures = {
    h264: await fs.readFile(h264),
    hevc: await fs.readFile(hevc),
    long: await fs.readFile(long),
    fraction: await fs.readFile(fraction),
    dir,
  };
  return fixtures;
}

test('a finished video is downloaded once, transcoded, given its picture and marked ready', async () => {
  const { h264 } = await clips();
  const { log, supabaseAdmin, mediaStorageService } = fakes(h264);
  const result = await finishVideo(claimed, { supabaseAdmin, mediaStorageService, mediaOptimizationService, thumbnailService });

  assert.deepEqual(result, { status: 'ready', attempt: 1 });
  assert.equal(log.downloads, 1, 'the probe, the transcode and the picture share one download');
  assert.equal(log.stored.key, claimed.storage_key, 'the transcode replaces what was uploaded');
  assert.equal(log.stored.type, 'video/mp4');

  const row = log.updates[0];
  assert.equal(row.status, 'ready');
  assert.equal(row.duration_seconds, 2);
  assert.equal(row.width, 640);
  assert.equal(row.height, 360);
  // duration_seconds, width, height and file_size_bytes are integer columns:
  // a real number in any of them is refused, and the refusal arrives after the
  // transcode and the picture have already been made.
  for (const column of ['duration_seconds', 'width', 'height', 'file_size_bytes']) {
    assert.ok(Number.isInteger(row[column]), `${column} must be a whole number, not ${row[column]}`);
  }
  assert.equal(row.mime_type, 'video/mp4');
  assert.equal(row.file_size_bytes, log.stored.buffer.length);
  assert.match(row.thumbnail_key, /thumbnail\.jpg$/);
  // Only a row still being finished is completed, so nothing overwrites a
  // listing deletion or a failure that happened meanwhile.
  assert.deepEqual(log.filters, {
    id: claimed.id, property_id: claimed.property_id, host_id: claimed.host_id,
    upload_id: claimed.upload_id, media_type: 'video', status: 'processing', deleted_at: null,
  });
});

test('a video whose length is not a whole number of seconds is finished, not failed', async () => {
  const { fraction } = await clips();
  const measured = await mediaOptimizationService.optimizeVideoBuffer(fraction, 'video/mp4');
  assert.ok(!Number.isInteger(measured.durationSeconds),
    `the fixture must have a fractional length (ffmpeg read ${measured.durationSeconds})`);

  const { log, supabaseAdmin, mediaStorageService } = fakes(fraction);
  const result = await finishVideo(claimed, { supabaseAdmin, mediaStorageService, mediaOptimizationService, thumbnailService });

  assert.deepEqual(result, { status: 'ready', attempt: 1 }, 'every real recording has a length like this one');
  assert.equal(log.updates[0].duration_seconds, Math.round(measured.durationSeconds));
});

test('a phone recording is stored as H.264, which browsers play, however its size comes out', async () => {
  const { hevc } = await clips();
  assert.equal((await codecsOf(hevc)).video, 'hevc', 'the fixture is what a phone records');
  const { log, supabaseAdmin, mediaStorageService } = fakes(hevc);
  const result = await finishVideo({ ...claimed, mime_type: 'video/quicktime' },
    { supabaseAdmin, mediaStorageService, mediaOptimizationService, thumbnailService });

  assert.deepEqual(result, { status: 'ready', attempt: 1 });
  assert.ok(log.stored, 'the transcode is kept even when the original was smaller');
  assert.equal((await codecsOf(log.stored.buffer)).video, 'h264');
  assert.equal(log.updates[0].mime_type, 'video/mp4');
});

test('sound is kept as it is when it is already AAC, and converted when it is not', async () => {
  const { h264 } = await clips();
  assert.deepEqual(await codecsOf(h264), { video: 'h264', audio: 'aac' });
  const kept = await mediaOptimizationService.optimizeVideoBuffer(h264, 'video/mp4');
  assert.deepEqual(await codecsOf(kept.buffer), { video: 'h264', audio: 'aac' });

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-mp3-'));
  try {
    const mp3 = path.join(dir, 'mp3.mp4');
    await ffmpeg(['-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=12:duration=2',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'libmp3lame', '-shortest', mp3]);
    const converted = await mediaOptimizationService.optimizeVideoBuffer(await fs.readFile(mp3), 'video/mp4');
    assert.deepEqual(await codecsOf(converted.buffer), { video: 'h264', audio: 'aac' });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('a file that is not a video is given up on at once, and says why', async () => {
  const unreadable = fakes(Buffer.from('not a video'));
  assert.deepEqual(
    await finishVideo(claimed, { ...unreadable, mediaOptimizationService, thumbnailService }),
    { status: 'failed', reason: 'unreadable', attempt: 1 },
  );
  const [update] = unreadable.log.updates;
  assert.equal(update.status, 'failed');
  assert.equal(update.processing_error_code, 'unreadable');
  assert.equal(update.processing_started_at, null, 'nothing holds it any more');
  assert.ok(update.processing_error_detail, 'the reason is kept with the row');
});

test('storage that is down is tried again, a minute later, and given up on after three attempts', async () => {
  const down = fakes(Buffer.alloc(0));
  down.mediaStorageService.downloadR2Object = async () => { throw new Error('R2 down'); };
  const before = Date.now();
  assert.deepEqual(
    await finishVideo({ ...claimed, processing_attempts: 1 }, { ...down, mediaOptimizationService, thumbnailService }),
    { status: 'retry', reason: 'storage', attempt: 1 },
  );
  const [first] = down.log.updates;
  assert.equal(first.status, undefined, 'it stays in the queue, not failed');
  assert.equal(first.processing_error_code, 'storage');
  assert.equal(first.processing_started_at, null, 'its lease is released for the next run');
  const waited = Date.parse(first.next_attempt_at) - before;
  assert.ok(waited >= 60 * 1000 && waited < 65 * 1000, `a minute before the next attempt, not ${waited}ms`);

  // The wait grows, and the third attempt is the last.
  const second = fakes(Buffer.alloc(0));
  second.mediaStorageService.downloadR2Object = async () => { throw new Error('R2 down'); };
  const retried = await finishVideo({ ...claimed, processing_attempts: 2 }, { ...second, mediaOptimizationService, thumbnailService });
  assert.deepEqual(retried, { status: 'retry', reason: 'storage', attempt: 2 });
  assert.ok(Date.parse(second.log.updates[0].next_attempt_at) - Date.now() > 4 * 60 * 1000, 'five minutes, not one');

  const last = fakes(Buffer.alloc(0));
  last.mediaStorageService.downloadR2Object = async () => { throw new Error('R2 down'); };
  assert.deepEqual(
    await finishVideo({ ...claimed, processing_attempts: 3 }, { ...last, mediaOptimizationService, thumbnailService }),
    { status: 'failed', reason: 'storage', attempt: 3 },
  );
  assert.equal(last.log.updates[0].status, 'failed');
});

test('a video too long for a listing is given up on at once, with its length', async () => {
  const { long } = await clips();
  const { log, supabaseAdmin, mediaStorageService } = fakes(long);
  const result = await finishVideo(claimed, {
    supabaseAdmin, mediaStorageService, mediaOptimizationService, thumbnailService, maxDurationSeconds: 5,
  });
  assert.deepEqual(result, { status: 'failed', reason: 'too-long', attempt: 1 });
  assert.equal(log.stored, null, 'nothing is stored for a video that cannot be used');
  assert.equal(log.updates[0].processing_error_code, 'too-long');
  assert.match(log.updates[0].processing_error_detail, /^\d+s$/);
});

test('a failure is judged by what it was: hopeless, or worth another attempt', () => {
  const judge = (message, step) => classifyFailure(Object.assign(new Error(message), { videoStep: step }));
  assert.deepEqual(judge('Invalid data found when processing input', 'transcode'), { code: 'unreadable', permanent: true });
  assert.deepEqual(judge('moov atom not found', 'transcode'), { code: 'unreadable', permanent: true });
  assert.deepEqual(judge('Unable to determine video duration from media metadata', 'transcode'), { code: 'no-duration', permanent: true });
  // A transcode killed by a restart, storage, and the database: all worth another attempt.
  assert.deepEqual(judge('Command failed: ffmpeg terminated', 'transcode'), { code: 'transcode', permanent: false });
  assert.deepEqual(judge('socket hang up', 'storage'), { code: 'storage', permanent: false });
  assert.deepEqual(judge('invalid input syntax for type integer: "8.53"', 'database'), { code: 'database', permanent: false });
});

test('a picture that cannot be made does not lose a good video', async () => {
  const { h264 } = await clips();
  const { log, supabaseAdmin, mediaStorageService } = fakes(h264);
  const result = await finishVideo(claimed, {
    supabaseAdmin, mediaStorageService, mediaOptimizationService,
    thumbnailService: { generateVideoThumbnail: async () => { throw new Error('no ffmpeg'); } },
  });
  assert.deepEqual(result, { status: 'ready', attempt: 1 });
  assert.equal(log.updates[0].status, 'ready');
  assert.equal(log.updates[0].thumbnail_key, null);
});

/** A queue holding `due` claimable videos, which records how it was asked. */
function queue(due, work = async () => Buffer.alloc(0)) {
  const waiting = due.slice();
  const asked = [];
  let running = 0;
  let most = 0;
  const base = fakes(Buffer.alloc(0));
  return {
    ...base,
    claims: asked,
    peak: () => most,
    left: () => waiting.length,
    supabaseAdmin: {
      ...base.supabaseAdmin,
      rpc: async (name, params) => {
        asked.push([name, params]);
        const next = waiting.shift();
        return { data: next ? [next] : [], error: null };
      },
    },
    mediaStorageService: {
      downloadR2Object: async (key) => {
        running += 1;
        most = Math.max(most, running);
        try { return await work(key); } finally { running -= 1; }
      },
      uploadR2Object: async () => {},
    },
    mediaOptimizationService: { optimizeVideoBuffer: async () => ({ optimized: false, buffer: Buffer.alloc(0), mimeType: 'video/mp4', durationSeconds: 3 }) },
    thumbnailService: { generateVideoThumbnail: async () => null },
  };
}

test('the queue takes the videos that are due, one at a time, and stops when there are none', async () => {
  const due = [1, 2, 3].map((n) => ({ ...claimed, id: `${claimed.id.slice(0, -1)}${n}`, processing_attempts: 1 }));
  const work = queue(due, async () => { await new Promise((resolve) => setTimeout(resolve, 15)); return Buffer.alloc(0); });
  const result = await drainVideoQueue(work);

  assert.deepEqual(result.outcomes.map((outcome) => outcome.status), ['ready', 'ready', 'ready']);
  assert.equal(work.peak(), 1, 'a transcode never runs beside another');
  // Asked four times: three videos, then the answer that there are no more.
  assert.equal(work.claims.length, 4);
  assert.deepEqual(work.claims[0], ['claim_due_video_finalization', { p_lease_seconds: 15 * 60, p_max_attempts: 3 }]);
});

test('a run finishes at most five videos, and leaves the rest to the next', async () => {
  const due = Array.from({ length: 8 }, (unused, index) => ({ ...claimed, id: `${claimed.id.slice(0, -1)}${index}`, processing_attempts: 1 }));
  const work = queue(due);
  assert.equal((await drainVideoQueue(work)).finished, 5);
  assert.equal(work.left(), 3);
});

test('starting the queue twice at once runs it once, and it comes back for what arrived meanwhile', async () => {
  const work = queue([{ ...claimed, processing_attempts: 1 }],
    async () => { await new Promise((resolve) => setTimeout(resolve, 10)); return Buffer.alloc(0); });
  const first = pumpVideoQueue(work);
  const second = pumpVideoQueue(work);
  assert.equal(first, second, 'the second caller joins the run already going');
  await first;
  // One video, then the empty answer, then asked once more for the upload that
  // prompted the second call: it is not left waiting for the timer.
  assert.equal(work.claims.length, 3);
});

test('the work belongs to the server, not to a request: a timer runs the queue, and the claim is the only way in', () => {
  const read = (...parts) => require('node:fs').readFileSync(path.join(__dirname, '..', ...parts), 'utf8');
  const server = read('server.js');
  assert.match(server, /scheduleJob\('Video finalization', \{ first: 15 \* 1000, every: 30 \* 1000 \}/,
    'a video whose attempt was lost to a restart is picked up without anyone asking');
  const routes = read('routes', 'videoRoutes.js');
  assert.match(routes, /videoFinalization\.pumpVideoQueue\(\);/, 'the upload starts the queue and returns');
  assert.doesNotMatch(routes, /queueVideoFinalization/, 'no second queue lives in the process');
  const migration = read('migrations', '20261203_000113_durable_listing_media.sql');
  assert.match(migration, /for update skip locked/, 'two instances cannot take the same video');
  assert.match(migration, /grant execute on function public\.claim_due_video_finalization\(integer, integer\) to service_role;/);
  assert.doesNotMatch(migration, /LISTING_MEDIA_NOT_READY/, 'publication no longer waits for media in flight');
});

// ---------- What a finished video means for its listing ----------

/** A listing, and a record of what was done to it. */
function listingWorld(listing, { online = { ok: true, listing: { id: 'l1' } } } = {}) {
  const done = { cleared: 0, promoted: 0, published: 0, told: [] };
  const row = { id: 'l1', host_id: 'h1', title: 'The Atrium', category: 'venue', publication_state: 'draft', availability_status: 'draft', live_until: null, publish_when_media_ready: null, ...listing };
  const supabaseAdmin = {
    from(table) {
      assert.equal(table, 'listings');
      const query = {
        select() { return query; },
        update(values) {
          if (Object.prototype.hasOwnProperty.call(values, 'publish_when_media_ready') && values.publish_when_media_ready === null) done.cleared += 1;
          return query;
        },
        eq() { return query; },
        is() { return query; },
        not() { return query; },
        maybeSingle: async () => ({ data: row, error: null }),
        then(resolve, reject) { return Promise.resolve({ data: null, error: null }).then(resolve, reject); },
      };
      return query;
    },
  };
  return {
    done,
    deps: {
      supabaseAdmin,
      promoteFinishedVideo: async () => { done.promoted += 1; return true; },
      putListingOnline: async () => { done.published += 1; return online; },
      createNotification: async (notification) => { done.told.push(notification); },
    },
  };
}

const finished = { id: 'm1', property_id: 'l1', host_id: 'h1', storage_key: 'drafts/videos/production/h1/l1/m1/original.mp4' };
const hoursAgo = (hours) => new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();

test('a listing already online takes the finished video, out of the draft area', async () => {
  const world = listingWorld({ publication_state: 'published', availability_status: 'available' });
  assert.deepEqual(await settleListingForVideo(finished, world.deps), { settled: 'added' });
  assert.equal(world.done.promoted, 1, 'a draft key on a live listing would be deleted by the retention');
  assert.equal(world.done.published, 0);
  assert.equal(world.done.told.length, 0, 'nothing to tell: the host published it themselves');
});

test('a publication waiting for the video happens now, and the host is told', async () => {
  const world = listingWorld({ publish_when_media_ready: hoursAgo(1) });
  assert.deepEqual(await settleListingForVideo(finished, world.deps), { settled: 'published' });
  assert.equal(world.done.published, 1, 'through the same path the host\'s own Publish uses');
  const [told] = world.done.told;
  assert.equal(told.type, 'listing_published');
  assert.equal(told.recipientUserId, 'h1');
  assert.match(told.message, /“The Atrium” is online, with its video\./);
  assert.equal(told.relatedEntityId, 'l1');
});

test('a plan that no longer allows it leaves the listing a draft, and says why', async () => {
  const world = listingWorld({ publish_when_media_ready: hoursAgo(2) },
    { online: { ok: false, status: 409, error: 'Your plan includes video on 1 listing, and all are in use.', code: 'VIDEO_LIMIT_REACHED' } });
  assert.deepEqual(await settleListingForVideo(finished, world.deps), { settled: 'refused', reason: 'VIDEO_LIMIT_REACHED' });
  assert.equal(world.done.cleared, 1, 'it is not retried for ever behind the host\'s back');
  assert.match(world.done.told[0].message, /could not go online: Your plan includes video on 1 listing/);
});

test('a publication asked for more than a day ago is not carried out without asking again', async () => {
  const world = listingWorld({ publish_when_media_ready: hoursAgo(25) });
  assert.deepEqual(await settleListingForVideo(finished, world.deps), { settled: 'draft' });
  assert.equal(world.done.published, 0);
  assert.equal(world.done.cleared, 1);
  assert.match(world.done.told[0].message, /is still a draft\. Its video is ready/);
});

test('a draft nobody asked to publish keeps its video and says nothing', async () => {
  const world = listingWorld({});
  assert.deepEqual(await settleListingForVideo(finished, world.deps), { settled: 'draft' });
  assert.deepEqual([world.done.published, world.done.cleared, world.done.told.length], [0, 0, 0]);
});

test('a video that could not be prepared stops the waiting publication, with what to do next', async () => {
  const tooLong = listingWorld({ publish_when_media_ready: hoursAgo(1) });
  assert.deepEqual(await settleListingForVideo(finished, { ...tooLong.deps, failure: 'too-long' }), { settled: 'failed-told' });
  assert.equal(tooLong.done.cleared, 1);
  assert.equal(tooLong.done.published, 0);
  assert.match(tooLong.done.told[0].message, /longer than a listing takes\. Trim it, or publish with photos instead\./);

  const unreadable = listingWorld({ publish_when_media_ready: hoursAgo(1) });
  assert.deepEqual(await settleListingForVideo(finished, { ...unreadable.deps, failure: 'unreadable' }), { settled: 'failed-told' });
  assert.match(unreadable.done.told[0].message, /Add photos, or try the video again\./);

  // A failure with nothing waiting on it is the host's own business.
  const quiet = listingWorld({});
  assert.deepEqual(await settleListingForVideo(finished, { ...quiet.deps, failure: 'storage' }), { settled: 'failed' });
  assert.equal(quiet.done.told.length, 0);
});

test('publishing waits for nothing, and goes through one path for both niches', () => {
  const read = (...parts) => require('node:fs').readFileSync(path.join(__dirname, '..', ...parts), 'utf8');
  const routes = read('routes', 'listingRoutes.js');
  // The gate that refused a listing whose media was still being prepared is gone.
  assert.doesNotMatch(routes, /LISTING_MEDIA_NOT_READY/);
  assert.doesNotMatch(routes, /Listing media is still processing/);
  // A video-only listing is remembered instead of refused.
  assert.match(routes, /code: 'PUBLISH_WHEN_READY'/);
  assert.match(routes, /publish_when_media_ready: new Date\(\)\.toISOString\(\)/);
  // One activation, used by the route and by the finalizer.
  assert.match(routes, /const outcome = await putListingOnline\(listing, user\.id\);/);
  assert.doesNotMatch(routes, /activate_listing_with_entitlement/, 'only lib/listingActivation.js calls it');
  // Promotion no longer refuses a listing whose video is still being finished.
  assert.doesNotMatch(read('lib', 'listingMediaPromotion.js'), /Listing media is not ready for publication/);
});

test('a video browsers can already play keeps its own pixels, instead of a minute of encoding', async () => {
  const { h264 } = await clips();
  // The encoding is the whole cost: on the server's one shared CPU, a nine
  // second clip took 57 seconds of a 60 second job. Copying takes a moment.
  const copied = await mediaOptimizationService.optimizeVideoBuffer(h264, 'video/mp4');
  assert.equal(copied.optimized, true, 'what comes out is still what is stored');
  assert.deepEqual(await codecsOf(copied.buffer), { video: 'h264', audio: 'aac' });
  assert.ok(Math.abs(copied.durationSeconds - 2) < 0.2);
  // The same pixels: an encode at crf 28 would have thrown some away.
  const before = await codecsOf(h264);
  assert.deepEqual(await codecsOf(copied.buffer), before);

  // And it is quick. A re-encode of this clip takes seconds even here; the
  // copy is bounded well under that on any machine the tests run on.
  const started = Date.now();
  await mediaOptimizationService.optimizeVideoBuffer(h264, 'video/mp4');
  assert.ok(Date.now() - started < 4000, `copying should be quick, took ${Date.now() - started}ms`);
});

test('a phone recording is still encoded, because Chrome cannot play it', async () => {
  const { hevc } = await clips();
  assert.equal((await codecsOf(hevc)).video, 'hevc');
  const encoded = await mediaOptimizationService.optimizeVideoBuffer(hevc, 'video/quicktime');
  assert.equal((await codecsOf(encoded.buffer)).video, 'h264', 'the one case worth the CPU');
});

test('what can be copied is decided by the file, not by hope', () => {
  const source = require('node:fs').readFileSync(path.join(__dirname, '..', 'lib', 'mediaOptimizationService.js'), 'utf8');
  const rule = source.slice(source.indexOf('function playableAsIs'), source.indexOf('function videoDimensionsFromProbe'));
  // H.264 only; a pixel format every decoder takes; no bigger than what we
  // would have scaled it to. Anything else is encoded.
  assert.match(rule, /codec === 'h264'/);
  assert.match(rule, /pixelFormat === null \|\| pixelFormat === 'yuv420p'/);
  assert.match(rule, /Math\.max\(width, height\) <= MAX_VIDEO_LONG_SIDE/);
  assert.match(source, /const copyVideo = playableAsIs\(videoCodecFromProbe\(stderr\), dimensions\);/);
  // Copied or encoded, it is written to start playing before it has all arrived.
  assert.match(source, /'-movflags', '\+faststart'/);
});

test.after(async () => {
  if (fixtures) await fs.rm(fixtures.dir, { recursive: true, force: true });
});
