'use strict';

// Finishing an uploaded listing video: everything that used to happen inside
// the request the browser held open. A 90-second 1080p clip takes about a
// minute of ffmpeg on a fast machine, several on a shared one, and Vercel's
// CDN gives the origin 120 seconds to start answering — so the host's upload
// could fail at the edge while the server was still encoding.
//
// The work is the database's, not a promise chain's. `complete` claims the
// upload ('processing') and returns; this module claims the next due video
// with a lease (claim_due_video_finalization), finishes it from one download
// that feeds the probe, the transcode and the thumbnail alike, and ends the
// row at 'ready' or 'failed'. Because the queue is a table:
//
//   - a deploy, a crash or a restart mid-transcode loses nothing: the lease
//     expires and the next run picks the same video up, where a promise chain
//     left the row at 'processing' until a two-hourly sweep failed it;
//   - a failure that is worth trying again is tried again, after a minute,
//     five, then twenty, instead of being terminal at the first attempt;
//   - a failure that will never work (too long, not a video) stops at once and
//     records why, so the host can be told something true;
//   - two instances cannot both take the same video.
//
// Still one video at a time per instance: a transcode is the heaviest thing it
// does. The photo copies have their own queue (lib/photoVariants.js), so a
// video never holds up a photo or the other way round.

const supabaseDefault = require('./supabaseClient');
const storageDefault = require('./mediaStorageService');
const optimizationDefault = require('./mediaOptimizationService');
const thumbnailDefault = require('./videoThumbnailService');
const videoEntitlement = require('./videoEntitlement');
const { promoteFinishedVideo: promotionDefault } = require('./listingMediaPromotion');
const { putListingOnline: activationDefault } = require('./listingActivation');
const { createNotification: notifyDefault } = require('./notifications');

/** Attempts a video gets before it is given up on. */
const MAX_ATTEMPTS = 3;
/** How long before the next attempt, by attempt number. */
const RETRY_DELAYS_MS = [60 * 1000, 5 * 60 * 1000, 20 * 60 * 1000];
/** How long one attempt may hold a video before another run may take it. */
const LEASE_SECONDS = 15 * 60;
/** Videos one run finishes before leaving the rest to the next. */
const PER_RUN = 5;

const positive = (value) => (Number.isInteger(value) && value > 0 ? value : null);
/**
 * `property_media.duration_seconds` is a whole number of seconds, and ffmpeg
 * reports a real duration (8.53). Sent as it is, the database refuses the row
 * ("invalid input syntax for type integer") after the transcode and thumbnail
 * have already been made, and the video is marked failed for nothing.
 */
const wholeSeconds = (value) => (Number.isFinite(value) && value > 0 ? Math.max(1, Math.round(value)) : null);

/** How long a publication waits for its video before the host is asked again. */
const PUBLISH_INTENT_HOURS = 24;

/**
 * What a finished or failed video means for its listing.
 *
 * A listing already online takes the video now: it is moved out of the draft
 * area and made public, because a draft key on a live listing is deleted by the
 * draft retention. A listing whose publication was waiting for this video
 * (listings.publish_when_media_ready) goes online through the same path the
 * host's own Publish uses, and the host is told in VaRoom. Nothing here can
 * fail the video: it is finished either way.
 */
async function settleListingForVideo(media, {
  supabaseAdmin = supabaseDefault,
  promoteFinishedVideo = promotionDefault,
  putListingOnline = activationDefault,
  createNotification = notifyDefault,
  failure = null,
} = {}) {
  const { data: listing, error } = await supabaseAdmin.from('listings')
    .select('id,host_id,title,category,publication_state,availability_status,live_until,publish_when_media_ready')
    .eq('id', media.property_id).maybeSingle();
  if (error || !listing) return { settled: 'unknown' };

  const waiting = listing.publish_when_media_ready
    && Date.now() - new Date(listing.publish_when_media_ready).getTime() < PUBLISH_INTENT_HOURS * 60 * 60 * 1000;
  const clearIntent = () => supabaseAdmin.from('listings')
    .update({ publish_when_media_ready: null }).eq('id', listing.id);
  const tell = (type, title, message) => createNotification({
    recipientUserId: listing.host_id, type, title, message,
    relatedEntityType: 'listing', relatedEntityId: listing.id,
    eventKey: `${type}:listing:${listing.id}:${media.id}`,
  }).catch((notifyError) => console.error('The host could not be told about their video:', notifyError.message || notifyError));

  // The video could not be prepared. A publication waiting for it is not left
  // waiting for ever, and the host is told what to do.
  if (failure) {
    if (!listing.publish_when_media_ready) return { settled: 'failed' };
    await clearIntent();
    await tell('listing_video_failed', 'Your video could not be prepared',
      failure === 'too-long'
        ? `“${listing.title}” was not published: the video is longer than a listing takes. Trim it, or publish with photos instead.`
        : `“${listing.title}” was not published because its video could not be prepared. Add photos, or try the video again.`);
    return { settled: 'failed-told' };
  }

  if (listing.publication_state === 'published') {
    await promoteFinishedVideo(media, { supabaseAdmin });
    return { settled: 'added' };
  }
  if (!waiting) {
    // Asked for too long ago, or never asked for: the video waits on the
    // listing until the host publishes it.
    if (listing.publish_when_media_ready) {
      await clearIntent();
      await tell('listing_video_failed', 'Your video is ready',
        `“${listing.title}” is still a draft. Its video is ready — publish the listing when you are.`);
    }
    return { settled: 'draft' };
  }

  const outcome = await putListingOnline(listing, listing.host_id, { supabaseAdmin });
  if (outcome.ok) {
    await tell('listing_published', 'Your listing is live',
      `“${listing.title}” is online, with its video.`);
    return { settled: 'published' };
  }
  // The plan or the payment no longer allows it: the host decides what to do.
  await clearIntent();
  await tell('listing_video_failed', 'Your listing was not published',
    `“${listing.title}” could not go online: ${outcome.error}`);
  return { settled: 'refused', reason: outcome.code || null };
}

/** Tags what an error happened in, so a failure can be judged. */
async function during(code, work) {
  try {
    return await work();
  } catch (error) {
    const tagged = error instanceof Error ? error : new Error(String(error));
    if (!tagged.videoStep) tagged.videoStep = code;
    throw tagged;
  }
}

/**
 * What ffmpeg says about a file whose own contents are the problem. Only these:
 * anything about the machine ffmpeg ran on (a temporary directory, a killed
 * process, a full disk) must be tried again, not held against the video.
 */
const UNUSABLE = [
  /invalid data found/i, /moov atom not found/i, /does not contain any stream/i,
  /unknown format/i, /unsupported codec/i, /could not find codec parameters/i,
];

/**
 * Why a video could not be finished, and whether another attempt could help.
 * A file that is not a video, or is too long, is hopeless however often it is
 * tried; storage, ffmpeg and the database are not, so those are tried again.
 */
function classifyFailure(error) {
  const message = `${(error && error.message) || error} ${(error && error.stderr) || ''}`;
  const step = (error && error.videoStep) || 'transcode';
  if (step === 'transcode' && UNUSABLE.some((pattern) => pattern.test(message))) {
    return { code: 'unreadable', permanent: true };
  }
  if (step === 'transcode' && /duration/i.test(message)) return { code: 'no-duration', permanent: true };
  return { code: step, permanent: false };
}

const shortly = (value) => String(value || '').replace(/\s+/g, ' ').slice(0, 200);

/**
 * Writes to the one row this attempt holds, and only while it is still being
 * finished: a listing deleted, or a video removed, meanwhile is left alone.
 */
function writeToClaimed(supabaseAdmin, claimed, values) {
  return supabaseAdmin.from('property_media')
    .update({ ...values, updated_at: new Date().toISOString() })
    .eq('id', claimed.id).eq('property_id', claimed.property_id).eq('host_id', claimed.host_id)
    .eq('upload_id', claimed.upload_id).eq('media_type', 'video').eq('status', 'processing')
    .is('deleted_at', null)
    .select('id').maybeSingle();
}

/**
 * Gives up on a video: the host can try again, and the place it holds among
 * the listing's videos is released. Only a row still 'processing' is touched.
 */
function markFailed(supabaseAdmin, claimed, failure = {}) {
  return writeToClaimed(supabaseAdmin, claimed, {
    status: 'failed',
    processing_started_at: null,
    processing_error_code: failure.code || null,
    processing_error_detail: failure.detail || null,
  });
}

/** Leaves the video in the queue for another attempt, and says when. */
function scheduleRetry(supabaseAdmin, claimed, failure, delayMs) {
  return writeToClaimed(supabaseAdmin, claimed, {
    processing_started_at: null,
    next_attempt_at: new Date(Date.now() + delayMs).toISOString(),
    processing_error_code: failure.code || null,
    processing_error_detail: failure.detail || null,
  });
}

/**
 * Finishes one claimed video: probe, transcode, thumbnail, then 'ready'.
 * Resolves with what happened; it never throws, because nothing waits on it.
 */
async function finishVideo(claimed, {
  supabaseAdmin = supabaseDefault,
  mediaStorageService = storageDefault,
  mediaOptimizationService = optimizationDefault,
  thumbnailService = thumbnailDefault,
  maxDurationSeconds = videoEntitlement.VIDEO_MAX_DURATION_SECONDS,
  maxAttempts = MAX_ATTEMPTS,
  ...settlement
} = {}) {
  const attempt = Math.max(1, Number(claimed.processing_attempts) || 1);
  /** A failure this attempt cannot get past. */
  const give = async (failure) => {
    await markFailed(supabaseAdmin, claimed, failure);
    try {
      await settleListingForVideo(claimed, { supabaseAdmin, ...settlement, failure: failure.code });
    } catch (settleError) {
      console.error('The host could not be told their video failed:', settleError.message || settleError);
    }
    return { status: 'failed', reason: failure.code, attempt };
  };
  // How long each part of finishing a video takes. An eight-second clip has
  // taken minutes in production, and the time is somewhere between Render, R2
  // and three ffmpeg runs; this says where, for every video, in one line.
  const spent = {};
  const timed = async (step, work) => {
    const started = Date.now();
    try { return await during(step === 'download' || step === 'store' ? 'storage' : step, work); }
    finally { spent[step] = Math.round((Date.now() - started) / 100) / 10; }
  };
  try {
    const original = await timed('download', () => mediaStorageService.downloadR2Object(claimed.storage_key));
    const result = await timed('transcode', () => mediaOptimizationService.optimizeVideoBuffer(original, claimed.mime_type || 'video/mp4'));

    if (!result || !Number.isFinite(result.durationSeconds) || result.durationSeconds <= 0) {
      return give({ code: 'no-duration' });
    }
    if (result.durationSeconds > maxDurationSeconds) {
      return give({ code: 'too-long', detail: `${Math.round(result.durationSeconds)}s` });
    }

    // The transcode is what makes the video playable everywhere (a phone's
    // HEVC recording is not), so its result is always what is stored.
    if (result.optimized) {
      await timed('store', () => mediaStorageService.uploadR2Object(claimed.storage_key, result.buffer, result.mimeType));
    }

    // From the finished bytes, so the picture matches the video that plays. A
    // thumbnail failure must not make a good video unavailable.
    let thumbnailKey = null;
    try {
      thumbnailKey = await timed('thumbnail', () => thumbnailService.generateVideoThumbnail(claimed.storage_key, result.buffer));
    } catch (error) {
      console.error('Video thumbnail generation failed:', error.message || error);
    }

    const { data: ready, error: updateError } = await during('database', () => writeToClaimed(supabaseAdmin, claimed, {
      status: 'ready',
      duration_seconds: wholeSeconds(result.durationSeconds),
      width: positive(result.width),
      height: positive(result.height),
      file_size_bytes: result.buffer.length,
      mime_type: result.mimeType || claimed.mime_type,
      thumbnail_key: thumbnailKey,
      processing_started_at: null,
      processing_error_code: null,
      processing_error_detail: null,
    }));
    if (updateError) throw Object.assign(new Error(updateError.message || 'The finished video could not be recorded'), { videoStep: 'database' });
    // Gone or deleted while it was being finished: nothing to report.
    console.log(`Video ${claimed.id} finished: ${Object.entries(spent).map(([step, seconds]) => `${step} ${seconds}s`).join(', ')}`
      + ` (${Math.round(result.durationSeconds)}s clip, ${Math.round(original.length / 1024)} KB in, ${Math.round(result.buffer.length / 1024)} KB out)`);
    if (!ready) return { status: 'abandoned', attempt };
    // The listing takes it from here: added to a listing already online, or
    // completing a publication that was waiting for this video.
    try {
      await settleListingForVideo(claimed, { supabaseAdmin, ...settlement });
    } catch (settleError) {
      console.error('The finished video could not be put on its listing:', settleError.message || settleError);
    }
    return { status: 'ready', attempt };
  } catch (error) {
    const failure = { ...classifyFailure(error), detail: shortly(error && error.message) };
    const retries = failure.permanent ? false : attempt < maxAttempts;
    console.error(`Finishing the video upload ${retries ? 'failed, and will be tried again' : 'failed'} (${failure.code}, attempt ${attempt}):`,
      error.message || error);
    try {
      if (retries) {
        await scheduleRetry(supabaseAdmin, claimed, failure, RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length) - 1]);
        return { status: 'retry', reason: failure.code, attempt };
      }
      await markFailed(supabaseAdmin, claimed, failure);
      await settleListingForVideo(claimed, { supabaseAdmin, ...settlement, failure: failure.code });
    } catch (writeError) {
      console.error('The video upload state could not be recorded:', writeError.message || writeError);
    }
    return { status: 'failed', reason: failure.code, attempt };
  }
}

/**
 * Finishes the videos that are due now, one at a time, up to `perRun`. A video
 * another instance holds, or one waiting for its next attempt, is left alone.
 */
async function drainVideoQueue(options = {}) {
  const { supabaseAdmin = supabaseDefault, perRun = PER_RUN, maxAttempts = MAX_ATTEMPTS, leaseSeconds = LEASE_SECONDS } = options;
  const outcomes = [];
  for (let taken = 0; taken < perRun; taken += 1) {
    const { data, error } = await supabaseAdmin.rpc('claim_due_video_finalization', {
      p_lease_seconds: leaseSeconds, p_max_attempts: maxAttempts,
    });
    if (error) throw new Error(`Unable to claim a video to finish: ${error.message || error}`);
    const claimed = Array.isArray(data) ? data[0] : data;
    if (!claimed || !claimed.id) break;
    outcomes.push(await finishVideo(claimed, options));
  }
  return { finished: outcomes.length, outcomes };
}

let running = null;
let askedAgain = false;

/**
 * Runs the queue now, without waiting for the timer: what `complete` calls so
 * an upload starts being finished at once. One run at a time per process; an
 * upload that arrives during a run is taken by the same run before it ends.
 */
function pumpVideoQueue(options = {}) {
  if (running) {
    askedAgain = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        askedAgain = false;
        await drainVideoQueue(options);
      } while (askedAgain);
    } catch (error) {
      console.error('The video queue could not be run:', error.message || error);
    } finally {
      running = null;
    }
  })();
  return running;
}

/**
 * Why a video failed for good: uploading the same file again would end the
 * same way, so the host is told instead of being made to send it twice.
 */
const PERMANENT_FAILURE_CODES = new Set(['too-long', 'unreadable', 'no-duration']);

module.exports = {
  PERMANENT_FAILURE_CODES,
  PUBLISH_INTENT_HOURS,
  finishVideo,
  settleListingForVideo,
  drainVideoQueue,
  pumpVideoQueue,
  classifyFailure,
  MAX_ATTEMPTS,
  RETRY_DELAYS_MS,
  LEASE_SECONDS,
};
