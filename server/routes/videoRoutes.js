/**
 * Video Upload Routes
 *
 * Endpoints for video upload lifecycle:
 * - POST /api/properties/:propertyId/videos/upload-init
 * - POST /api/properties/:propertyId/videos/:mediaId/complete
 * - GET /api/media/:mediaId/playback
 * - DELETE /api/properties/:propertyId/videos/:mediaId
 * - PATCH /api/properties/:propertyId/media/order
 * - GET /api/properties/:propertyId/media
 */

const express = require('express');
const { v4: uuidv4 } = require('uuid');
const supabaseAdmin = require('../lib/supabaseClient');
const { bearerToken, tokenUser } = require('../lib/requestUser');
const { actAsHost } = require('../lib/team');
const mediaStorageService = require('../lib/mediaStorageService');
const videoFinalization = require('../lib/videoFinalization');
const videoEntitlement = require('../lib/videoEntitlement');
const { ValidationError, assertAllowedKeys, uuid, text, number } = require('../lib/inputValidation');
const { decideListingMediaAccess, LISTING_HOST_STATE } = require('../lib/listingMediaAccess');

const router = express.Router();

/**
 * Extract and verify user from Authorization header
 */
async function getAuthenticatedUser(req) {
  const token = bearerToken(req);

  if (!token) {
    return { user: null, error: 'Missing access token' };
  }

  const user = await tokenUser(token);
  if (!user) {
    return { user: null, error: 'Invalid or expired session' };
  }
  // A team Manager working as a company acts for it.
  const host = await actAsHost(req, user);
  if (!host) return { user: null, error: 'You are not a Manager on this team' };
  return { user: host, error: null };
}

/**
 * Verify that a user owns/can edit a property
 */
async function verifyPropertyOwnership(propertyId, userId) {
  try {
    const { data, error } = await supabaseAdmin
      .from('listings')
      .select(`id,host_id,category,publication_state,availability_status,created_at,${LISTING_HOST_STATE}`)
      .eq('id', propertyId)
      .single();

    if (error || !data) {
      return { authorized: false, error: 'Property not found' };
    }

    if (data.host_id !== userId) {
      return { authorized: false, error: 'Not authorized to edit this property' };
    }

    const access = decideListingMediaAccess(data, userId);
    if (!access.allowed) {
      return { authorized: false, error: 'This listing is no longer available for media changes' };
    }

    return { authorized: true, property: data };
  } catch (error) {
    console.error('Error verifying property ownership:', error);
    return { authorized: false, error: 'Error verifying ownership' };
  }
}

async function optionalMediaViewer(req, res) {
  const token = bearerToken(req);
  if (!token) return { userId: null };
  const user = await tokenUser(token);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired session' });
    return null;
  }
  const host = await actAsHost(req, user);
  return { userId: (host || user).id };
}

async function authorizeListingMedia(req, res, propertyId, visibility = 'public') {
  const viewer = await optionalMediaViewer(req, res);
  if (!viewer) return null;

  const { data: listing, error } = await supabaseAdmin.from('listings')
    .select(`id,host_id,publication_state,availability_status,created_at,${LISTING_HOST_STATE}`)
    .eq('id', propertyId).maybeSingle();
  if (error) {
    console.error('Listing media authorization lookup failed:', error.message);
    res.status(500).json({ error: 'Unable to authorize media access' });
    return null;
  }

  const access = decideListingMediaAccess(listing, viewer.userId);
  if (!access.allowed || (visibility !== 'public' && !access.owner)) {
    res.status(404).json({ error: 'Media not found' });
    return null;
  }
  return access;
}

/** How many parts a file of this size goes up in. */
const partCount = (fileSize, partSize) => Math.max(1, Math.ceil(fileSize / partSize));

/** Begins an upload in parts, and signs every part the browser has to send. */
async function startPartedUpload(objectKey, mimeType, fileSize) {
  const partSize = mediaStorageService.UPLOAD_PART_SIZE;
  const uploadId = await mediaStorageService.createMultipartUpload(objectKey, mimeType);
  const parts = await signParts(objectKey, uploadId, Array.from(
    { length: partCount(fileSize, partSize) }, (unused, index) => index + 1,
  ));
  return { uploadId, partSize, parts };
}

/**
 * Where an interrupted upload carries on from: the parts R2 holds, and fresh
 * signed URLs for the ones it does not. Null when R2 has forgotten the upload,
 * so the caller starts it again.
 */
async function partsToSend(media, fileSize) {
  const partSize = media.multipart_part_size || mediaStorageService.UPLOAD_PART_SIZE;
  let held;
  try {
    held = await mediaStorageService.listUploadedParts(media.storage_key, media.multipart_upload_id);
  } catch (error) {
    if (error.name === 'NoSuchUpload') return null;
    throw error;
  }
  const have = new Set(held.map((part) => part.partNumber));
  const wanted = Array.from({ length: partCount(fileSize || media.file_size_bytes || partSize, partSize) },
    (unused, index) => index + 1).filter((partNumber) => !have.has(partNumber));
  return {
    multipart: {
      partSize,
      uploaded: [...have].sort((one, other) => one - other),
      parts: await signParts(media.storage_key, media.multipart_upload_id, wanted),
    },
    expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
  };
}

/** Fresh signed URLs for these parts: the ones from half an hour ago have expired. */
async function signParts(objectKey, uploadId, partNumbers) {
  return Promise.all(partNumbers.map(async (partNumber) => ({
    partNumber,
    url: await mediaStorageService.signUploadPart(objectKey, uploadId, partNumber),
  })));
}

function processingMediaQuery({ propertyId, mediaId, uploadId, hostId }) {
  return supabaseAdmin.from('property_media')
    .update({ status: 'failed' })
    .eq('id', mediaId)
    .eq('property_id', propertyId)
    .eq('host_id', hostId)
    .eq('upload_id', uploadId)
    .eq('media_type', 'video')
    .eq('status', 'processing')
    .is('deleted_at', null)
    .select('id')
    .maybeSingle();
}

/**
 * POST /api/properties/:propertyId/videos/upload-init
 *
 * Initialize a video upload session.
 * Client sends file metadata, server authorizes and returns upload credentials.
 *
 * Request body:
 * {
 *   filename: string,
 *   mimeType: string,
 *   fileSize: number (in bytes)
 * }
 *
 * Response:
 * {
 *   success: true,
 *   mediaId: uuid,
 *   uploadId: uuid,
 *   uploadAuthorization: { ... },
 *   expiresAt: ISO timestamp
 * }
 */
router.post('/properties/:propertyId/videos/upload-init', async (req, res) => {
  try {
    // Step 1: Authenticate user
    const { user, error: authError } = await getAuthenticatedUser(req);
    if (!user) {
      return res.status(401).json({ error: authError });
    }

    const propertyId = req.params.propertyId;
    const { filename, mimeType, fileSize, durationSeconds, sourceFingerprint } = req.body;

    // Step 2: Validate input
    try {
      assertAllowedKeys(req.body, ['filename', 'mimeType', 'fileSize', 'durationSeconds', 'sourceFingerprint']);
      uuid(propertyId, 'property id');
      text(filename, 'filename', { max: 255 });
      text(mimeType, 'mimeType', { max: 100 });
      number(fileSize, 'fileSize', { integer: true, min: 1 });
      if (durationSeconds !== undefined) number(durationSeconds, 'durationSeconds', { min: 0, max: videoEntitlement.VIDEO_MAX_DURATION_SECONDS });
      if (sourceFingerprint !== undefined) text(sourceFingerprint, 'sourceFingerprint', { max: 300 });
    } catch (error) {
      if (error instanceof ValidationError) return res.status(400).json({ error: 'Invalid input' });
      throw error;
    }
    if (fileSize > videoEntitlement.VIDEO_MAX_FILE_SIZE_MB * 1024 * 1024) {
      return res.status(400).json({
        error: `Video must be ${videoEntitlement.VIDEO_MAX_FILE_SIZE_MB} MB or smaller.`,
      });
    }
    if (durationSeconds !== undefined && durationSeconds > videoEntitlement.VIDEO_MAX_DURATION_SECONDS) {
      return res.status(400).json({
        error: `Video must be ${videoEntitlement.VIDEO_MAX_DURATION_SECONDS} seconds or shorter.`,
      });
    }

    // Step 3: Verify property exists and user owns it
    const { authorized, error: ownershipError, property } = await verifyPropertyOwnership(
      propertyId,
      user.id
    );
    if (!authorized) {
      return res.status(403).json({ error: ownershipError });
    }

    // Step 3b: one picked file is one video on this listing, for ever. A
    // reload, a retry, a reopened draft or a second tab continues that upload
    // instead of starting another one and taking another of the listing's two
    // video places — which ended, on the third attempt, as "Property has
    // reached maximum video limit" (docs/listing-media/PLAN.md, part A).
    const fingerprint = typeof sourceFingerprint === 'string' ? sourceFingerprint.trim() : '';
    if (fingerprint) {
      const { data: known, error: knownError } = await supabaseAdmin.from('property_media')
        .select('id,upload_id,status,storage_key,mime_type,processing_error_code,multipart_upload_id,multipart_part_size,file_size_bytes')
        .eq('property_id', propertyId).eq('host_id', user.id).eq('media_type', 'video')
        .eq('source_fingerprint', fingerprint).is('deleted_at', null).maybeSingle();
      if (knownError) {
        console.error('Error looking up an earlier upload of this file:', knownError);
        return res.status(500).json({ error: 'Unable to check this listing\'s videos' });
      }
      // Already in storage, and being finished or finished: nothing to send.
      if (known && ['processing', 'ready'].includes(known.status)) {
        return res.status(200).json({ success: true, reused: true, status: known.status, mediaId: known.id, uploadId: known.upload_id });
      }
      // Reserved but never finished: the same row and the same object key. An
      // upload going up in parts carries on from the parts R2 already holds;
      // one that went in a single request gets a signed URL that has not expired.
      if (known && ['pending', 'uploading'].includes(known.status)) {
        if (known.multipart_upload_id) {
          const carry = await partsToSend(known, fileSize);
          if (carry) return res.status(200).json({ success: true, resumed: true, mediaId: known.id, uploadId: known.upload_id, ...carry });
        }
        const uploadAuthorization = await mediaStorageService.generateR2UploadAuthorization(
          known.storage_key, known.mime_type || mimeType, fileSize,
        );
        return res.status(200).json({
          success: true, resumed: true, mediaId: known.id, uploadId: known.upload_id,
          uploadAuthorization, expiresAt: uploadAuthorization.expiresAt,
        });
      }
      if (known && known.status === 'failed') {
        // It failed for a reason this file cannot get past: say so rather than
        // taking the upload and ending the same way.
        if (videoFinalization.PERMANENT_FAILURE_CODES.has(known.processing_error_code)) {
          return res.status(422).json({
            error: known.processing_error_code === 'too-long'
              ? `This video is longer than ${videoEntitlement.VIDEO_MAX_DURATION_SECONDS} seconds. Trim it and upload it again.`
              : 'This file could not be read as a video. A video recorded by a phone camera, as MP4 or MOV, works best.',
            code: known.processing_error_code,
          });
        }
        // Anything else is worth another go: the dead row stops holding its
        // place among the listing's videos, and this file's name with it.
        const { error: clearError } = await supabaseAdmin.from('property_media')
          .update({ status: 'deleted', deleted_at: new Date().toISOString() })
          .eq('id', known.id).eq('status', 'failed').is('deleted_at', null);
        if (clearError) {
          console.error('Error clearing a failed upload of this file:', clearError);
          return res.status(500).json({ error: 'Unable to start this upload again' });
        }
      }
    }

    // Step 4: Check feature flags and entitlements
    const currentVideoCount = await videoEntitlement.getPropertyVideoCount(
      supabaseAdmin,
      propertyId
    );

    const { allowed, reason } = await videoEntitlement.canUploadPropertyVideo(
      supabaseAdmin,
      user,
      property,
      currentVideoCount
    );

    if (!allowed) {
      return res.status(403).json({ error: reason });
    }

    // Step 5: Validate file type and size
    const { valid, error: validationError } = videoEntitlement.validateVideoFile(
      filename,
      mimeType,
      fileSize,
      durationSeconds
    );

    if (!valid) {
      return res.status(400).json({ error: validationError });
    }

    // Step 6: Create media ID and upload ID for idempotency
    const mediaId = uuidv4();
    const uploadId = uuidv4();
    const extension = videoEntitlement.getFileExtension(filename);

    // Step 7: Generate R2 object key server-side
    const objectKey = ['draft', 'payment_pending', 'failed'].includes(property.publication_state)
      ? mediaStorageService.generateDraftR2ObjectKey(user.id, propertyId, mediaId, extension)
      : mediaStorageService.generateR2ObjectKey(user.id, propertyId, mediaId, extension);

    // Generate the presigned URL before creating the database record so a
    // missing R2 configuration cannot leave an unusable pending row behind.
    // A file big enough to be worth carrying on goes up in parts: a connection
    // that drops then costs one part instead of the whole video, and R2 itself
    // remembers how far it got (lib/mediaStorageService.js).
    const inParts = fileSize > mediaStorageService.UPLOAD_PART_SIZE;
    const uploadAuthorization = inParts ? null : await mediaStorageService.generateR2UploadAuthorization(
      objectKey,
      mimeType,
      fileSize
    );
    const multipart = inParts ? await startPartedUpload(objectKey, mimeType, fileSize) : null;

    // Step 8: Create pending media record in database
    const { data: reservation, error: insertError } = await supabaseAdmin.rpc(
      'reserve_property_video_upload',
      {
        p_property_id: propertyId,
        p_host_id: user.id,
        p_media_id: mediaId,
        p_upload_id: uploadId,
        p_storage_bucket: mediaStorageService.R2_BUCKET_NAME,
        p_storage_key: objectKey,
        p_original_filename: filename,
        p_mime_type: mimeType,
        p_file_size_bytes: fileSize,
        p_max_count: videoEntitlement.VIDEO_MAX_COUNT_PER_PROPERTY,
        // Which picked file this is, so a second upload of it is refused by the
        // listing's unique index instead of becoming a second video.
        p_source_fingerprint: fingerprint || null,
      }
    );

    if (insertError) {
      // Two uploads of the same file at once: the listing's unique index let one
      // through, and this is the other. It continues the one that won.
      if (insertError.code === '23505' && fingerprint) {
        const { data: won } = await supabaseAdmin.from('property_media')
          .select('id,upload_id,status,storage_key,mime_type')
          .eq('property_id', propertyId).eq('media_type', 'video')
          .eq('source_fingerprint', fingerprint).is('deleted_at', null).maybeSingle();
        if (won) {
          const uploadAuthorization = ['pending', 'uploading'].includes(won.status)
            ? await mediaStorageService.generateR2UploadAuthorization(won.storage_key, won.mime_type || mimeType, fileSize)
            : null;
          return res.status(200).json({
            success: true, reused: !uploadAuthorization, resumed: Boolean(uploadAuthorization),
            status: won.status, mediaId: won.id, uploadId: won.upload_id,
            ...(uploadAuthorization ? { uploadAuthorization, expiresAt: uploadAuthorization.expiresAt } : {}),
          });
        }
      }
      console.error('Error reserving video quota:', insertError);
      return res.status(500).json({ error: 'Failed to initialize upload' });
    }
    if (!reservation || reservation.length !== 1 || !reservation[0].reserved) {
      return res.status(403).json({
        error: `Property has reached maximum video limit (${videoEntitlement.VIDEO_MAX_COUNT_PER_PROPERTY}).`,
      });
    }

    // What the upload is going up through, so a reload or a connection that
    // came back can ask where it got to (GET .../upload-parts).
    if (multipart) {
      const { error: partsError } = await supabaseAdmin.from('property_media')
        .update({ multipart_upload_id: multipart.uploadId, multipart_part_size: multipart.partSize })
        .eq('id', mediaId).eq('property_id', propertyId).eq('host_id', user.id);
      if (partsError) {
        console.error('Error recording the parted upload:', partsError);
        await mediaStorageService.abortMultipartUpload(objectKey, multipart.uploadId).catch(() => {});
        return res.status(500).json({ error: 'Failed to initialize upload' });
      }
      return res.status(200).json({
        success: true,
        mediaId,
        uploadId,
        multipart: { partSize: multipart.partSize, parts: multipart.parts },
        expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      });
    }

    // Step 9: Return only what the frontend needs (never expose secret keys)
    res.status(200).json({
      success: true,
      mediaId: mediaId,
      uploadId: uploadId,
      uploadAuthorization: {
        uploadUrl: uploadAuthorization.uploadUrl,
        endpoint: uploadAuthorization.endpoint,
        bucketName: uploadAuthorization.bucketName,
        objectKey: uploadAuthorization.objectKey,
        contentType: uploadAuthorization.contentType,
        maxFileSize: uploadAuthorization.maxFileSize,
        // accessKeyId and secret are deliberately omitted
      },
      expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(), // 30 min
    });
  } catch (error) {
    console.error('Error in upload-init:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/properties/:propertyId/videos/:mediaId/complete
 *
 * Verify that R2 upload succeeded and finalize the media record.
 *
 * Request body:
 * {
 *   uploadId: string (for idempotency verification)
 * }
 *
 * Response (202): the upload is claimed and being finished in the background.
 * {
 *   success: true,
 *   status: 'processing'
 * }
 */
/**
 * Joins a parted upload into its object. Answers true when the file is there;
 * otherwise it has already answered the request, saying which parts are missing.
 */
async function joinParts(media, res) {
  const partSize = media.multipart_part_size || mediaStorageService.UPLOAD_PART_SIZE;
  const expected = partCount(media.file_size_bytes || partSize, partSize);
  let held = [];
  try {
    held = await mediaStorageService.listUploadedParts(media.storage_key, media.multipart_upload_id);
  } catch (error) {
    if (error.name !== 'NoSuchUpload') throw error;
    // Already joined by an earlier call: the object is what matters now.
    return true;
  }
  if (held.length < expected) {
    res.status(409).json({
      error: 'This video has not finished uploading.',
      code: 'PARTS_MISSING',
      multipart: { partSize, uploaded: held.map((part) => part.partNumber).sort((one, other) => one - other) },
    });
    return false;
  }
  await mediaStorageService.completeMultipartUpload(media.storage_key, media.multipart_upload_id, held);
  await supabaseAdmin.from('property_media')
    .update({ multipart_upload_id: null }).eq('id', media.id);
  return true;
}

/**
 * GET /api/properties/:propertyId/videos
 *
 * The host's own view of this listing's videos, whatever state they are in:
 * what the wizard reconciles its picked files against after a reload, a tab
 * switch or a closed browser, so what it shows is the truth rather than what
 * the page happened to remember (docs/listing-media/PLAN.md part E).
 */
router.get('/properties/:propertyId/videos', async (req, res) => {
  try {
    const { user, error: authError } = await getAuthenticatedUser(req);
    if (!user) return res.status(401).json({ error: authError });
    try { uuid(req.params.propertyId, 'property id'); } catch (error) {
      if (error instanceof ValidationError) return res.status(400).json({ error: 'Invalid input' });
      throw error;
    }
    const { data: media, error } = await supabaseAdmin.from('property_media')
      .select('id,status,source_fingerprint,sort_order,duration_seconds,processing_error_code,next_attempt_at')
      .eq('property_id', req.params.propertyId).eq('host_id', user.id)
      .eq('media_type', 'video').is('deleted_at', null)
      .order('sort_order', { ascending: true });
    if (error) {
      console.error('Error listing the host\'s videos:', error);
      return res.status(500).json({ error: 'Unable to load this listing\'s videos' });
    }
    return res.status(200).json({
      videos: (media || []).map((item) => ({
        mediaId: item.id,
        status: item.status,
        sourceFingerprint: item.source_fingerprint || null,
        sortOrder: item.sort_order,
        durationSeconds: item.duration_seconds,
        reason: item.processing_error_code || null,
        // Waiting for another attempt is still being prepared, not broken.
        retrying: item.status === 'processing' && Boolean(item.next_attempt_at)
          && new Date(item.next_attempt_at).getTime() > Date.now(),
      })),
    });
  } catch (error) {
    console.error('Error in listing videos:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/properties/:propertyId/videos/:mediaId/upload-parts
 *
 * Where an upload carries on from after a dropped connection, a reload or a
 * new tab: the parts R2 holds, and fresh signed URLs for the rest. The browser
 * keeps nothing it has to be right about.
 */
router.get('/properties/:propertyId/videos/:mediaId/upload-parts', async (req, res) => {
  try {
    const { user, error: authError } = await getAuthenticatedUser(req);
    if (!user) return res.status(401).json({ error: authError });
    const { propertyId, mediaId } = req.params;
    try {
      uuid(propertyId, 'property id');
      uuid(mediaId, 'media id');
    } catch (error) {
      if (error instanceof ValidationError) return res.status(400).json({ error: 'Invalid input' });
      throw error;
    }
    const { data: media, error } = await supabaseAdmin.from('property_media')
      .select('id,status,storage_key,file_size_bytes,multipart_upload_id,multipart_part_size')
      .eq('id', mediaId).eq('property_id', propertyId).eq('host_id', user.id)
      .eq('media_type', 'video').is('deleted_at', null).maybeSingle();
    if (error) {
      console.error('Error reading an upload to carry on:', error);
      return res.status(500).json({ error: 'Unable to check this upload' });
    }
    if (!media) return res.status(404).json({ error: 'Media not found' });
    if (!['pending', 'uploading'].includes(media.status)) {
      // Already sent: there is nothing left to upload.
      return res.status(200).json({ status: media.status, done: true });
    }
    if (!media.multipart_upload_id) return res.status(409).json({ error: 'This upload did not go up in parts', code: 'NOT_IN_PARTS' });
    const carry = await partsToSend(media, media.file_size_bytes);
    if (!carry) return res.status(410).json({ error: 'This upload can no longer be carried on', code: 'UPLOAD_GONE' });
    return res.status(200).json({ status: media.status, done: false, ...carry });
  } catch (error) {
    console.error('Error in upload-parts:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/properties/:propertyId/videos/:mediaId/complete', async (req, res) => {
  try {
    // Step 1: Authenticate user
    const { user, error: authError } = await getAuthenticatedUser(req);
    if (!user) {
      return res.status(401).json({ error: authError });
    }

    const propertyId = req.params.propertyId;
    const mediaId = req.params.mediaId;
    const { uploadId, durationSeconds } = req.body;
    try {
      assertAllowedKeys(req.body, ['uploadId', 'durationSeconds']);
      uuid(propertyId, 'property id');
      uuid(mediaId, 'media id');
      uuid(uploadId, 'upload id');
      if (durationSeconds !== undefined) {
        number(durationSeconds, 'durationSeconds', {
          min: 0,
          max: videoEntitlement.VIDEO_MAX_DURATION_SECONDS,
        });
      }
    } catch (error) {
      if (error instanceof ValidationError) return res.status(400).json({ error: 'Invalid input' });
      throw error;
    }

    // Step 2: Verify property ownership
    const { authorized, error: ownershipError } = await verifyPropertyOwnership(
      propertyId,
      user.id
    );
    if (!authorized) {
      return res.status(403).json({ error: ownershipError });
    }

    // Step 3: Fetch the media record and verify it belongs to this property/user
    const { data: mediaRecord, error: fetchError } = await supabaseAdmin
      .from('property_media')
      .select('*')
      .eq('id', mediaId)
      .eq('property_id', propertyId)
      .eq('host_id', user.id)
      .single();

    if (fetchError || !mediaRecord) {
      return res.status(404).json({ error: 'Media record not found' });
    }
    if (mediaRecord.media_type !== 'video') {
      return res.status(409).json({ error: 'This media record is not a video upload.' });
    }
    if (mediaRecord.status === 'failed' || mediaRecord.status === 'deleted') {
      return res.status(409).json({ error: 'This video upload is no longer active.' });
    }

    // Step 4: Verify uploadId matches (idempotency check)
    if (mediaRecord.upload_id !== uploadId) {
      return res.status(400).json({ error: 'Upload ID mismatch' });
    }

    if (mediaRecord.status === 'ready') {
      return res.status(200).json({
        success: true,
        status: 'ready',
        media: mediaRecord,
      });
    }

    if (!['pending', 'uploading'].includes(mediaRecord.status)) {
      return res.status(409).json({ error: 'This video upload is already being finalized or is no longer active.' });
    }

    // An upload that went up in parts becomes the object now: R2 joins the
    // parts it holds. This happens before the row is claimed, so a part that
    // never arrived leaves the upload where it was — the browser's to finish —
    // rather than putting a video with no file into the queue.
    if (mediaRecord.multipart_upload_id) {
      const joined = await joinParts(mediaRecord, res);
      if (!joined) return undefined;
    }

    // Claim the transition before external storage or media work. The RPC
    // also takes a short-lived lock on the listing so listing deletion cannot
    // race the claim; no lock is held while R2 or ffmpeg work runs.
    const { data: claimedRecords, error: claimError } = await supabaseAdmin.rpc(
      'claim_property_video_finalization',
      {
        p_property_id: propertyId,
        p_media_id: mediaId,
        p_host_id: user.id,
        p_upload_id: uploadId,
      }
    );
    if (claimError) {
      console.error('Error claiming media record for finalization:', claimError);
      return res.status(500).json({ error: 'Unable to claim upload for finalization' });
    }
    const claimedRecord = Array.isArray(claimedRecords) ? claimedRecords[0] : null;
    if (!claimedRecord) {
      const { data: currentRecord, error: currentRecordError } = await supabaseAdmin
        .from('property_media')
        .select('*')
        .eq('id', mediaId)
        .eq('property_id', propertyId)
        .eq('host_id', user.id)
        .eq('upload_id', uploadId)
        .maybeSingle();
      if (currentRecordError) {
        console.error('Error checking media finalization state:', currentRecordError);
        return res.status(500).json({ error: 'Unable to verify upload finalization state' });
      }
      if (currentRecord && currentRecord.status === 'ready') {
        return res.status(200).json({ success: true, status: 'ready', media: currentRecord });
      }
      return res.status(409).json({ error: 'This video upload changed state and cannot be finalized.' });
    }

    // Step 5: Verify the R2 object exists
    const objectMetadata = await mediaStorageService.getR2ObjectMetadata(claimedRecord.storage_key);
    if (!objectMetadata.exists) {
      const { data: failedRecord, error: failError } = await processingMediaQuery({
        propertyId, mediaId, uploadId, hostId: user.id,
      });
      if (failError) {
        console.error('Error marking missing video as failed:', failError);
        return res.status(500).json({ error: 'Unable to mark the failed upload' });
      }
      if (!failedRecord) return res.status(409).json({ error: 'This video upload changed state before finalization.' });
      return res.status(400).json({
        error: 'Video file not found in storage. Please try uploading again.',
      });
    }
    if (objectMetadata.contentLength > videoEntitlement.VIDEO_MAX_FILE_SIZE_MB * 1024 * 1024) {
      const { data: failedRecord, error: failError } = await processingMediaQuery({
        propertyId, mediaId, uploadId, hostId: user.id,
      });
      if (failError) {
        console.error('Error marking over-limit video as failed:', failError);
        return res.status(500).json({ error: 'Unable to mark the failed upload' });
      }
      if (!failedRecord) return res.status(409).json({ error: 'This video upload changed state before finalization.' });
      return res.status(400).json({
        error: `Video must be ${videoEntitlement.VIDEO_MAX_FILE_SIZE_MB} MB or smaller.`,
      });
    }

    // Step 6: The file is there and within its limits. Probing, transcoding
    // and the thumbnail take a minute of ffmpeg or more, so the claim above is
    // all this request does: the video is now in the queue the database holds,
    // and this starts it without waiting for the timer. Nothing is lost if the
    // process stops — the next run takes it (lib/videoFinalization.js).
    videoFinalization.pumpVideoQueue();

    res.status(202).json({
      success: true,
      status: 'processing',
      media: claimedRecord,
    });
  } catch (error) {
    console.error('Error in upload-complete:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/properties/:propertyId/videos/:mediaId
 *
 * How far the host's own upload has got: 'pending', 'uploading',
 * 'processing', 'ready', 'failed' or 'deleted'. The wizard asks while a video
 * is being finished, because a listing goes online only once its media is
 * ready (routes/listingRoutes.js).
 */
router.get('/properties/:propertyId/videos/:mediaId', async (req, res) => {
  try {
    const { user, error: authError } = await getAuthenticatedUser(req);
    if (!user) return res.status(401).json({ error: authError });

    const { propertyId, mediaId } = req.params;
    try {
      uuid(propertyId, 'property id');
      uuid(mediaId, 'media id');
    } catch (error) {
      if (error instanceof ValidationError) return res.status(400).json({ error: 'Invalid input' });
      throw error;
    }

    const { data: media, error } = await supabaseAdmin
      .from('property_media')
      .select('id,status,duration_seconds,width,height,processing_attempts,processing_error_code,next_attempt_at')
      .eq('id', mediaId)
      .eq('property_id', propertyId)
      .eq('host_id', user.id)
      .eq('media_type', 'video')
      .maybeSingle();
    if (error) {
      console.error('Error reading the video upload state:', error);
      return res.status(500).json({ error: 'Unable to check this video' });
    }
    if (!media) return res.status(404).json({ error: 'Media not found' });

    return res.status(200).json({
      status: media.status,
      durationSeconds: media.duration_seconds,
      width: media.width,
      height: media.height,
      // Why it failed, or why it is still working: a video waiting for another
      // attempt is still being prepared, not broken.
      reason: media.processing_error_code || null,
      retrying: media.status === 'processing' && Boolean(media.next_attempt_at)
        && new Date(media.next_attempt_at).getTime() > Date.now(),
    });
  } catch (error) {
    console.error('Error in video state endpoint:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/media/:mediaId/playback
 *
 * Authorize and return controlled playback access for a video.
 * Verifies viewer permission based on property/listing visibility.
 *
 * Response:
 * {
 *   url: signed URL,
 *   expiresAt: ISO timestamp
 * }
 */
router.get('/media/:mediaId/playback', async (req, res) => {
  try {
    const mediaId = req.params.mediaId;
    try { uuid(mediaId, 'media id'); } catch (error) {
      if (error instanceof ValidationError) return res.status(400).json({ error: 'Invalid input' });
      throw error;
    }

    // Step 1: Fetch media record
    const { data: mediaRecord, error: fetchError } = await supabaseAdmin
      .from('property_media')
      .select('*')
      .eq('id', mediaId)
      .eq('media_type', 'video')
      .eq('status', 'ready')
      .is('deleted_at', null)
      .single();

    if (fetchError || !mediaRecord) {
      return res.status(404).json({ error: 'Video not found' });
    }

    const access = await authorizeListingMedia(req, res, mediaRecord.property_id, mediaRecord.visibility);
    if (!access) return;

    // Step 3: Generate controlled playback URL
    const playbackUrl = await mediaStorageService.generateR2PlaybackUrl(
      mediaRecord.storage_key,
      300
    );
    const thumbnailUrl = mediaRecord.thumbnail_key
      ? await mediaStorageService.generateR2DownloadAuthorization(mediaRecord.thumbnail_key, 'image/jpeg', 300)
      : null;

    res.status(200).json({
      url: playbackUrl.url,
      expiresAt: playbackUrl.expiresAt,
      thumbnailUrl: thumbnailUrl ? thumbnailUrl.url : null,
    });
  } catch (error) {
    console.error('Error in playback endpoint:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/media/:mediaId/thumbnail
 *
 * Returns a short-lived signed URL for a video thumbnail.
 * Previously mis-registered inside the playback handler — now a proper top-level route.
 */
router.get('/media/:mediaId/thumbnail', async (req, res) => {
  try {
    uuid(req.params.mediaId, 'media id');
    const { data: mediaRecord, error } = await supabaseAdmin
      .from('property_media')
      .select('property_id,visibility,thumbnail_key')
      .eq('id', req.params.mediaId)
      .eq('media_type', 'video')
      .eq('status', 'ready')
      .is('deleted_at', null)
      .single();
    if (error || !mediaRecord || !mediaRecord.thumbnail_key) {
      return res.status(404).json({ error: 'Video thumbnail not found' });
    }
    const access = await authorizeListingMedia(req, res, mediaRecord.property_id, mediaRecord.visibility);
    if (!access) return;
    const thumbnail = await mediaStorageService.generateR2DownloadAuthorization(
      mediaRecord.thumbnail_key, 'image/jpeg', 300
    );
    return res.json({ url: thumbnail.url, expiresAt: thumbnail.expiresAt });
  } catch (error) {
    console.error('Error generating video thumbnail URL:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * DELETE /api/properties/:propertyId/videos/:mediaId
 *
 * Delete a video and its R2 object.
 *
 * Response:
 * {
 *   success: true
 * }
 */
router.delete('/properties/:propertyId/videos/:mediaId', async (req, res) => {
  try {
    // Step 1: Authenticate user
    const { user, error: authError } = await getAuthenticatedUser(req);
    if (!user) {
      return res.status(401).json({ error: authError });
    }

    const propertyId = req.params.propertyId;
    const mediaId = req.params.mediaId;
    try {
      uuid(propertyId, 'property id');
      uuid(mediaId, 'media id');
    } catch (error) {
      if (error instanceof ValidationError) return res.status(400).json({ error: 'Invalid input' });
      throw error;
    }

    // Step 2: Verify property ownership
    const { authorized, error: ownershipError } = await verifyPropertyOwnership(
      propertyId,
      user.id
    );
    if (!authorized) {
      return res.status(403).json({ error: ownershipError });
    }

    // Step 3: Fetch media record
    const { data: mediaRecord, error: fetchError } = await supabaseAdmin
      .from('property_media')
      .select('*')
      .eq('id', mediaId)
      .eq('property_id', propertyId)
      .eq('host_id', user.id)
      .single();

    if (fetchError || !mediaRecord) {
      return res.status(404).json({ error: 'Media not found' });
    }
    if (mediaRecord.status === 'processing') {
      return res.status(409).json({ error: 'This video is being finalized and cannot be deleted yet.' });
    }

    // Step 4: Mark media as deleted (soft delete)
    const { data: deletedRecord, error: updateError } = await supabaseAdmin
      .from('property_media')
      .update({
        status: 'deleted',
        deleted_at: new Date().toISOString(),
      })
      .eq('id', mediaId)
      .eq('property_id', propertyId)
      .eq('host_id', user.id)
      .neq('status', 'processing')
      .select('id')
      .maybeSingle();

    if (updateError) {
      console.error('Error marking media as deleted:', updateError);
      if (updateError.code === '55000') {
        return res.status(409).json({ error: 'This video is being finalized and cannot be deleted yet.' });
      }
      return res.status(500).json({ error: 'Failed to delete media record' });
    }
    if (!deletedRecord) {
      return res.status(409).json({ error: 'This video changed state before it could be deleted.' });
    }

    // Step 5: Queue R2 deletion (fire-and-forget; cleanup handles failures)
    setImmediate(async () => {
      try {
        await mediaStorageService.deleteR2Object(mediaRecord.storage_key);
        if (mediaRecord.thumbnail_key) {
          await mediaStorageService.deleteR2Object(mediaRecord.thumbnail_key);
        }
        console.log(`Deleted R2 object: ${mediaRecord.storage_key}`);
      } catch (error) {
        console.error(`Failed to delete R2 object ${mediaRecord.storage_key}:`, error);
        // Cleanup job will retry this later
      }
    });

    res.status(200).json({ success: true });
  } catch (error) {
    console.error('Error in delete endpoint:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/properties/:propertyId/media
 *
 * Get all media (photos and videos) for a property.
 * Public endpoint (no auth required for published properties).
 *
 * Response:
 * {
 *   media: [ { id, type, storage_url, ... } ]
 * }
 */
router.get('/properties/:propertyId/media', async (req, res) => {
  try {
    const propertyId = req.params.propertyId;
    try { uuid(propertyId, 'property id'); } catch (error) {
      if (error instanceof ValidationError) return res.status(400).json({ error: 'Invalid input' });
      throw error;
    }

    const listingAccess = await authorizeListingMedia(req, res, propertyId);
    if (!listingAccess) return;

    // Step 2: Fetch media sorted by order
    let mediaQuery = supabaseAdmin
      .from('property_media')
      .select('*')
      .eq('property_id', propertyId)
      .is('deleted_at', null)
      .eq('status', 'ready')
      .order('sort_order', { ascending: true });
    if (!listingAccess.owner || listingAccess.published) mediaQuery = mediaQuery.eq('visibility', 'public');
    const { data: media, error: mediaError } = await mediaQuery;

    if (mediaError) {
      console.error('Error fetching media:', mediaError);
      return res.status(500).json({ error: 'Failed to fetch media' });
    }

    // Step 4: Transform media for response (don't expose internal fields)
    const transformedMedia = await Promise.all((media || []).map(async (m) => ({
      id: m.id,
      type: m.media_type,
      mimeType: m.mime_type,
      fileName: m.original_filename,
      durationSeconds: m.duration_seconds,
      sortOrder: m.sort_order,
      width: m.width,
      height: m.height,
      createdAt: m.created_at,
      thumbnailUrl: m.thumbnail_key
        ? (await mediaStorageService.generateR2DownloadAuthorization(m.thumbnail_key, 'image/jpeg', 300)).url
        : null,
    })));

    res.status(200).json({
      media: transformedMedia,
    });
  } catch (error) {
    console.error('Error in media list endpoint:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * PATCH /api/properties/:propertyId/media/order
 *
 * Reorder media within a property.
 * Request body: { order: [{ mediaId, sortOrder }, ...] }
 */
router.patch('/properties/:propertyId/media/order', async (req, res) => {
  try {
    // Step 1: Authenticate user
    const { user, error: authError } = await getAuthenticatedUser(req);
    if (!user) {
      return res.status(401).json({ error: authError });
    }

    const propertyId = req.params.propertyId;
    const { order } = req.body;

    if (!Array.isArray(order) || order.length === 0) {
      return res.status(400).json({ error: 'Invalid order array' });
    }
    if (order.length > 50) {
      return res.status(400).json({ error: 'Order array is too large' });
    }

    // Validate each item before touching the database.
    try {
      for (const item of order) {
        uuid(item.mediaId, 'mediaId');
        number(item.sortOrder, 'sortOrder', { integer: true, min: 0 });
      }
    } catch (validationError) {
      if (validationError instanceof ValidationError) return res.status(400).json({ error: validationError.message });
      throw validationError;
    }

    // Step 2: Verify property ownership
    const { authorized, error: ownershipError } = await verifyPropertyOwnership(
      propertyId,
      user.id
    );
    if (!authorized) {
      return res.status(403).json({ error: ownershipError });
    }

    // Step 3: Update sort_order for each media item
    const updates = order.map((item) =>
      supabaseAdmin
        .from('property_media')
        .update({ sort_order: item.sortOrder })
        .eq('id', item.mediaId)
        .eq('property_id', propertyId)
        .eq('host_id', user.id)
    );

    const results = await Promise.all(updates);

    // Check for errors
    for (const result of results) {
      if (result.error) {
        console.error('Error updating sort order:', result.error);
        return res.status(500).json({ error: 'Failed to update media order' });
      }
    }

    res.status(200).json({ success: true });
  } catch (error) {
    console.error('Error in media order endpoint:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
