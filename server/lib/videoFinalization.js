'use strict';

// Finishing an uploaded listing video: everything that used to happen inside
// the request the browser held open. A 60-second 1080p clip took about a
// minute of ffmpeg on a fast machine, several on a shared one, and Vercel's
// CDN gives the origin 120 seconds to start answering — so the host's upload
// could fail at the edge while the server was still encoding.
//
// The request now claims the upload (status 'processing') and returns; this
// finishes it from one download of the uploaded file, which feeds the probe,
// the transcode and the thumbnail alike. The row ends at 'ready' or 'failed',
// and the browser follows it with GET /properties/:id/videos/:mediaId.
//
// One video at a time: a transcode is the heaviest thing an instance does.
// The photo copies have their own queue (lib/photoVariants.js), so a video
// never holds up a photo or the other way round. If the process stops
// mid-transcode the row stays 'processing' and the media cleanup marks it
// failed (lib/videoCleanup.js cleanupStuckMediaRecords).

const supabaseDefault = require('./supabaseClient');
const storageDefault = require('./mediaStorageService');
const optimizationDefault = require('./mediaOptimizationService');
const thumbnailDefault = require('./videoThumbnailService');
const videoEntitlement = require('./videoEntitlement');

/** Videos waiting to be finished, one after another. */
let queueTail = Promise.resolve();

const positive = (value) => (Number.isInteger(value) && value > 0 ? value : null);
/**
 * `property_media.duration_seconds` is a whole number of seconds, and ffmpeg
 * reports a real duration (8.53). Sent as it is, the database refuses the row
 * ("invalid input syntax for type integer") after the transcode and thumbnail
 * have already been made, and the video is marked failed for nothing.
 */
const wholeSeconds = (value) => (Number.isFinite(value) && value > 0 ? Math.max(1, Math.round(value)) : null);

/**
 * Marks a claimed upload failed, so the host can try again and the quota it
 * holds is released. Only a row still 'processing' is touched.
 */
function markFailed(supabaseAdmin, claimed) {
  return supabaseAdmin.from('property_media')
    .update({ status: 'failed', updated_at: new Date().toISOString() })
    .eq('id', claimed.id).eq('property_id', claimed.property_id).eq('host_id', claimed.host_id)
    .eq('upload_id', claimed.upload_id).eq('media_type', 'video').eq('status', 'processing')
    .is('deleted_at', null)
    .select('id').maybeSingle();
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
} = {}) {
  try {
    const original = await mediaStorageService.downloadR2Object(claimed.storage_key);
    const result = await mediaOptimizationService.optimizeVideoBuffer(original, claimed.mime_type || 'video/mp4');

    if (!result || !Number.isFinite(result.durationSeconds) || result.durationSeconds <= 0) {
      await markFailed(supabaseAdmin, claimed);
      return { status: 'failed', reason: 'duration-unknown' };
    }
    if (result.durationSeconds > maxDurationSeconds) {
      await markFailed(supabaseAdmin, claimed);
      return { status: 'failed', reason: 'too-long' };
    }

    // The transcode is what makes the video playable everywhere (a phone's
    // HEVC recording is not), so its result is always what is stored.
    if (result.optimized) {
      await mediaStorageService.uploadR2Object(claimed.storage_key, result.buffer, result.mimeType);
    }

    // From the finished bytes, so the picture matches the video that plays. A
    // thumbnail failure must not make a good video unavailable.
    let thumbnailKey = null;
    try {
      thumbnailKey = await thumbnailService.generateVideoThumbnail(claimed.storage_key, result.buffer);
    } catch (error) {
      console.error('Video thumbnail generation failed:', error.message || error);
    }

    const { data: ready, error: updateError } = await supabaseAdmin.from('property_media')
      .update({
        status: 'ready',
        duration_seconds: wholeSeconds(result.durationSeconds),
        width: positive(result.width),
        height: positive(result.height),
        file_size_bytes: result.buffer.length,
        mime_type: result.mimeType || claimed.mime_type,
        thumbnail_key: thumbnailKey,
        updated_at: new Date().toISOString(),
      })
      .eq('id', claimed.id).eq('property_id', claimed.property_id).eq('host_id', claimed.host_id)
      .eq('upload_id', claimed.upload_id).eq('media_type', 'video').eq('status', 'processing')
      .is('deleted_at', null)
      .select('id').maybeSingle();
    if (updateError) throw updateError;
    // Gone or deleted while it was being finished: nothing to report.
    if (!ready) return { status: 'abandoned' };
    return { status: 'ready' };
  } catch (error) {
    console.error('Finishing the video upload failed:', error.message || error);
    try {
      await markFailed(supabaseAdmin, claimed);
    } catch (failError) {
      console.error('The failed video upload could not be marked:', failError.message || failError);
    }
    return { status: 'failed', reason: 'error' };
  }
}

/**
 * Queues a claimed video behind the ones already waiting. Returns when this
 * video is finished (for tests and scripts); callers in a request do not wait.
 */
function queueVideoFinalization(claimed, options = {}) {
  const run = queueTail.then(() => finishVideo(claimed, options));
  queueTail = run.catch(() => undefined);
  return run;
}

module.exports = { queueVideoFinalization, finishVideo };
