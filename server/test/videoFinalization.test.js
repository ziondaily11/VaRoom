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
const { finishVideo, queueVideoFinalization } = require('../lib/videoFinalization');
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
    from() {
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

  assert.deepEqual(result, { status: 'ready' });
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

  assert.deepEqual(result, { status: 'ready' }, 'every real recording has a length like this one');
  assert.equal(log.updates[0].duration_seconds, Math.round(measured.durationSeconds));
});

test('a phone recording is stored as H.264, which browsers play, however its size comes out', async () => {
  const { hevc } = await clips();
  assert.equal((await codecsOf(hevc)).video, 'hevc', 'the fixture is what a phone records');
  const { log, supabaseAdmin, mediaStorageService } = fakes(hevc);
  const result = await finishVideo({ ...claimed, mime_type: 'video/quicktime' },
    { supabaseAdmin, mediaStorageService, mediaOptimizationService, thumbnailService });

  assert.deepEqual(result, { status: 'ready' });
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

test('a video longer than the limit is refused and nothing is stored', async () => {
  const { long } = await clips();
  const { log, supabaseAdmin, mediaStorageService } = fakes(long);
  const result = await finishVideo(claimed, {
    supabaseAdmin, mediaStorageService, mediaOptimizationService, thumbnailService, maxDurationSeconds: 5,
  });
  assert.deepEqual(result, { status: 'failed', reason: 'too-long' });
  assert.equal(log.stored, null);
  assert.deepEqual(log.updates.map((update) => update.status), ['failed']);
});

test('a video that cannot be read, or storage that is down, fails the upload instead of throwing', async () => {
  const unreadable = fakes(Buffer.from('not a video'));
  assert.deepEqual(
    await finishVideo(claimed, { ...unreadable, mediaOptimizationService, thumbnailService }),
    { status: 'failed', reason: 'error' },
  );
  assert.deepEqual(unreadable.log.updates.map((update) => update.status), ['failed']);

  const down = fakes(Buffer.alloc(0));
  down.mediaStorageService.downloadR2Object = async () => { throw new Error('R2 down'); };
  assert.deepEqual(
    await finishVideo(claimed, { ...down, mediaOptimizationService, thumbnailService }),
    { status: 'failed', reason: 'error' },
  );
  assert.deepEqual(down.log.updates.map((update) => update.status), ['failed']);
});

test('a picture that cannot be made does not lose a good video', async () => {
  const { h264 } = await clips();
  const { log, supabaseAdmin, mediaStorageService } = fakes(h264);
  const result = await finishVideo(claimed, {
    supabaseAdmin, mediaStorageService, mediaOptimizationService,
    thumbnailService: { generateVideoThumbnail: async () => { throw new Error('no ffmpeg'); } },
  });
  assert.deepEqual(result, { status: 'ready' });
  assert.equal(log.updates[0].status, 'ready');
  assert.equal(log.updates[0].thumbnail_key, null);
});

test('videos are finished one at a time, so a transcode never runs beside another', async () => {
  let running = 0;
  let most = 0;
  const slow = {
    supabaseAdmin: fakes(Buffer.alloc(0)).supabaseAdmin,
    mediaStorageService: {
      downloadR2Object: async () => {
        running += 1;
        most = Math.max(most, running);
        await new Promise((resolve) => setTimeout(resolve, 20));
        running -= 1;
        return Buffer.alloc(0);
      },
      uploadR2Object: async () => {},
    },
    mediaOptimizationService: { optimizeVideoBuffer: async () => ({ optimized: false, buffer: Buffer.alloc(0), mimeType: 'video/mp4' }) },
    thumbnailService: { generateVideoThumbnail: async () => null },
  };
  const runs = await Promise.all([
    queueVideoFinalization(claimed, slow),
    queueVideoFinalization(claimed, slow),
    queueVideoFinalization(claimed, slow),
  ]);
  assert.equal(most, 1);
  // Each one answers for itself; a failure does not stop the queue.
  assert.deepEqual(runs.map((run) => run.status), ['failed', 'failed', 'failed']);
});

test.after(async () => {
  if (fixtures) await fs.rm(fixtures.dir, { recursive: true, force: true });
});
