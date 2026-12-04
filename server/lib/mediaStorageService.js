/**
 * MediaStorageService
 *
 * Abstracts media storage operations for Cloudflare R2.
 * Centralizes credentials, URL generation, and provider-specific logic.
 *
 * R2 is S3-compatible, so we use the AWS SDK v3 to properly sign every
 * request (uploads, playback, existence checks, deletes). Cloudflare R2
 * rejects unsigned requests on private buckets, which is why the previous
 * version of this file (plain fetch calls, unsigned URLs) never worked.
 *
 * Install first:
 *   npm install @aws-sdk/client-s3 @aws-sdk/s3-request-presigner
 */

require('dotenv').config();
const supabase = require('./supabaseClient');
const {
  S3Client,
  PutObjectCommand,
  HeadObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
  DeleteObjectsCommand,
  CopyObjectCommand,
  CreateMultipartUploadCommand,
  UploadPartCommand,
  ListPartsCommand,
  ListMultipartUploadsCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { stableSigning, variantKeysFor } = require('./photoVariants');
const { isR2PhotoObjectKey } = require('./photoStorageKeys');

const R2_ACCOUNT_ID = process.env.R2_ACCOUNT_ID;
const R2_BUCKET_NAME = process.env.R2_BUCKET_NAME;
const R2_ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID;
const R2_SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY;
const configuredR2Endpoint = process.env.R2_ENDPOINT;
const R2_ENDPOINT = R2_ACCOUNT_ID
  ? `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
  : configuredR2Endpoint;
const ENVIRONMENT = process.env.NODE_ENV || 'development';

const R2_CONFIGURED = Boolean(
  R2_ACCOUNT_ID && R2_BUCKET_NAME && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY && R2_ENDPOINT
);

if (!R2_CONFIGURED) {
  console.warn(
    'WARNING: R2 credentials incomplete. Video upload will not work. ' +
    'Ensure R2_ACCOUNT_ID, R2_BUCKET_NAME, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, and R2_ENDPOINT are set.'
  );
}

if (
  configuredR2Endpoint &&
  R2_ACCOUNT_ID &&
  configuredR2Endpoint.replace(/\/+$/, '') !== R2_ENDPOINT
) {
  console.warn(
    `R2_ENDPOINT is not the canonical account endpoint; using ${R2_ENDPOINT} for signed URLs.`
  );
}

// Single shared S3 client configured for R2's S3-compatible endpoint.
// region is required by the SDK but ignored by R2 — 'auto' is the
// conventional value Cloudflare's own docs use.
const s3Client = R2_CONFIGURED
  ? new S3Client({
      region: 'auto',
      endpoint: R2_ENDPOINT,
    // Keep the bucket in the URL path. Virtual-hosted URLs can produce
    // bucket-prefixed R2 hostnames that fail DNS resolution in browsers.
    forcePathStyle: true,
    credentials: {
        accessKeyId: R2_ACCESS_KEY_ID,
        secretAccessKey: R2_SECRET_ACCESS_KEY,
      },
    })
  : null;

function assertConfigured() {
  if (!R2_CONFIGURED || !s3Client) {
    throw new Error('R2 credentials not configured');
  }
}

/**
 * Generate server-side R2 object key
 * Structure: videos/{environment}/{host_id}/{property_id}/{media_id}/original.{extension}
 * Never trust client-provided paths
 */
function generateR2ObjectKey(hostId, propertyId, mediaId, extension) {
  if (!hostId || !propertyId || !mediaId || !extension) {
    throw new Error('Missing required parameters for R2 key generation');
  }

  const cleanExt = (extension || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
  if (!cleanExt) {
    throw new Error('Invalid file extension');
  }
  return `videos/${ENVIRONMENT}/${hostId}/${propertyId}/${mediaId}/original.${cleanExt}`;
}

function generateDraftR2ObjectKey(hostId, propertyId, mediaId, extension) {
  if (!hostId || !propertyId || !mediaId || !extension) {
    throw new Error('Missing required parameters for draft R2 key generation');
  }
  const cleanExt = String(extension).replace(/[^a-z0-9]/gi, '').toLowerCase();
  if (!cleanExt) throw new Error('Invalid file extension');
  return `drafts/videos/${ENVIRONMENT}/${hostId}/${propertyId}/${mediaId}/original.${cleanExt}`;
}

function generateDraftPhotoObjectKey(hostId, propertyId, photoId, extension) {
  if (!hostId || !propertyId || !photoId || !extension) {
    throw new Error('Missing required parameters for draft photo key generation');
  }
  const cleanExt = String(extension).replace(/[^a-z0-9]/gi, '').toLowerCase();
  if (!cleanExt) throw new Error('Invalid file extension');
  return `drafts/photos/${ENVIRONMENT}/${hostId}/${propertyId}/${photoId}/original.${cleanExt}`;
}

function generateChatAttachmentObjectKey(userId, conversationId, attachmentId, extension) {
  if (!userId || !conversationId || !attachmentId || !extension) {
    throw new Error('Missing required parameters for chat attachment key generation');
  }
  const cleanExt = (extension || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
  if (!cleanExt) throw new Error('Invalid file extension');
  return `chat-attachments/${ENVIRONMENT}/${conversationId}/${userId}/${attachmentId}/original.${cleanExt}`;
}

/**
 * Generate a server-owned key for a user-facing image.  The bucket name here
 * is a logical category only; all objects live in the configured R2 bucket.
 */
function generatePhotoObjectKey(userId, category, photoId, extension) {
  if (!userId || !category || !photoId || !extension) {
    throw new Error('Missing required parameters for photo key generation');
  }
  const cleanCategory = String(category).replace(/[^a-z0-9-]/gi, '').toLowerCase();
  const cleanExt = String(extension).replace(/[^a-z0-9]/gi, '').toLowerCase();
  if (!cleanCategory || !cleanExt) throw new Error('Invalid photo key parameters');
  return `photos/${ENVIRONMENT}/${cleanCategory}/${userId}/${photoId}/original.${cleanExt}`;
}

/**
 * Generate a short-lived signed PUT URL for uploading directly to R2.
 *
 * The frontend uploads the raw file bytes with:
 *   fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': contentType }, body: file })
 *
 * No access keys ever reach the browser — only this single-use, expiring URL.
 */
async function generateR2UploadAuthorization(objectKey, contentType, maxFileSize, expiresInSeconds = 30 * 60, expectedContentLength) {
  assertConfigured();

  const command = new PutObjectCommand({
    Bucket: R2_BUCKET_NAME,
    Key: objectKey,
    ContentType: contentType || 'video/mp4',
    ...(Number.isInteger(expectedContentLength) && expectedContentLength > 0
      ? { ContentLength: expectedContentLength }
      : {}),
  });

  const uploadUrl = await getSignedUrl(s3Client, command, { expiresIn: expiresInSeconds });

  return {
    uploadUrl,
    endpoint: R2_ENDPOINT,
    bucketName: R2_BUCKET_NAME,
    objectKey,
    contentType: contentType || 'video/mp4',
    maxFileSize: maxFileSize || 500 * 1024 * 1024, // 500MB default
    expiresAt: new Date(Date.now() + expiresInSeconds * 1000).toISOString(),
  };
}

/**
 * Generate a short-lived signed GET URL for video playback.
 */
async function generateR2PlaybackUrl(objectKey, expiresInSeconds = 3600) {
  assertConfigured();

  const command = new GetObjectCommand({
    Bucket: R2_BUCKET_NAME,
    Key: objectKey,
  });

  const url = await getSignedUrl(s3Client, command, { expiresIn: expiresInSeconds });

  return {
    url,
    expiresAt: new Date(Date.now() + expiresInSeconds * 1000),
  };
}

async function generateR2DownloadAuthorization(objectKey, contentType, expiresInSeconds = 3600, contentDisposition) {
  assertConfigured();
  const command = new GetObjectCommand({
    Bucket: R2_BUCKET_NAME,
    Key: objectKey,
    ResponseContentType: contentType || undefined,
    ResponseContentDisposition: contentDisposition || undefined,
  });
  const url = await getSignedUrl(s3Client, command, { expiresIn: expiresInSeconds });
  return { url, expiresAt: new Date(Date.now() + expiresInSeconds * 1000) };
}

/**
 * A download URL that is identical for every request within the same hour
 * (see photoVariants.stableSigning), with a Cache-Control the browser keeps
 * for the image. For public images only: the URL stays valid for 1-2 hours.
 */
async function generateStableR2DownloadUrl(objectKey, cacheControl = 'public, max-age=3600', now = Date.now()) {
  assertConfigured();
  const { signingDate, expiresIn } = stableSigning(now);
  const command = new GetObjectCommand({ Bucket: R2_BUCKET_NAME, Key: objectKey, ResponseCacheControl: cacheControl });
  return getSignedUrl(s3Client, command, { expiresIn, signingDate });
}

/**
 * Verify that an object exists in R2 (signed HEAD request).
 * Used during upload completion to confirm the file was actually uploaded.
 */
async function verifyR2ObjectExists(objectKey) {
  assertConfigured();

  try {
    await s3Client.send(new HeadObjectCommand({ Bucket: R2_BUCKET_NAME, Key: objectKey }));
    return true;
  } catch (error) {
    // HeadObject throws (404-equivalent) when the object doesn't exist —
    // that's an expected "not found", not a real error, so don't log it as one.
    if (error.$metadata && error.$metadata.httpStatusCode === 404) {
      return false;
    }
    console.error('Error verifying R2 object:', error);
    return false;
  }
}

async function getR2ObjectMetadata(objectKey) {
  assertConfigured();
  try {
    const response = await s3Client.send(new HeadObjectCommand({
      Bucket: R2_BUCKET_NAME,
      Key: objectKey,
    }));
    return {
      exists: true,
      contentLength: response.ContentLength || 0,
      contentType: response.ContentType || null,
    };
  } catch (error) {
    if (error.$metadata && error.$metadata.httpStatusCode === 404) {
      return { exists: false, contentLength: 0, contentType: null };
    }
    throw error;
  }
}

async function downloadR2Object(objectKey) {
  assertConfigured();
  const response = await s3Client.send(new GetObjectCommand({
    Bucket: R2_BUCKET_NAME,
    Key: objectKey,
  }));
  return Buffer.from(await response.Body.transformToByteArray());
}

async function uploadR2Object(objectKey, body, contentType) {
  assertConfigured();
  await s3Client.send(new PutObjectCommand({
    Bucket: R2_BUCKET_NAME,
    Key: objectKey,
    Body: body,
    ContentType: contentType,
  }));
  return { objectKey };
}

/**
 * Delete an object from R2 (signed DELETE request).
 * Called when a user deletes a video or cleanup is needed.
 */
async function deleteR2Object(objectKey) {
  assertConfigured();

  try {
    await s3Client.send(new DeleteObjectCommand({ Bucket: R2_BUCKET_NAME, Key: objectKey }));
    // Resized copies of a photo go with it (missing ones are a no-op).
    const variants = variantKeysFor(objectKey);
    if (variants.length) {
      await s3Client.send(new DeleteObjectsCommand({
        Bucket: R2_BUCKET_NAME,
        Delete: { Objects: variants.map((Key) => ({ Key })), Quiet: true },
      }));
    }
    return { success: true };
  } catch (error) {
    console.error('Error deleting R2 object:', error);
    throw error;
  }
}

async function listR2Objects(prefix) {
  assertConfigured();
  if (!prefix || prefix.includes('..')) throw new Error('Invalid R2 object prefix');
  const objects = [];
  let continuationToken;
  do {
    const response = await s3Client.send(new ListObjectsV2Command({
      Bucket: R2_BUCKET_NAME,
      Prefix: prefix,
      ContinuationToken: continuationToken,
      MaxKeys: 1000,
    }));
    (response.Contents || []).forEach((object) => {
      if (object.Key) objects.push(object.Key);
    });
    continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
  } while (continuationToken);
  return objects;
}

async function deleteR2Objects(objectKeys) {
  assertConfigured();
  const originals = (objectKeys || []).filter(Boolean);
  // Resized copies of photos go with them (missing ones are a no-op).
  const keys = [...new Set(originals.concat(...originals.map(variantKeysFor)))];
  for (let index = 0; index < keys.length; index += 1000) {
    await s3Client.send(new DeleteObjectsCommand({
      Bucket: R2_BUCKET_NAME,
      Delete: {
        Objects: keys.slice(index, index + 1000).map((Key) => ({ Key })),
        Quiet: true,
      },
    }));
  }
}

async function copyR2Object(sourceKey, destinationKey) {
  assertConfigured();
  if (!sourceKey || !destinationKey || sourceKey.includes('..') || destinationKey.includes('..')) {
    throw new Error('Invalid R2 copy keys');
  }
  const copySource = `${R2_BUCKET_NAME}/${sourceKey.split('/').map(encodeURIComponent).join('/')}`;
  await s3Client.send(new CopyObjectCommand({
    Bucket: R2_BUCKET_NAME,
    Key: destinationKey,
    CopySource: copySource,
    MetadataDirective: 'COPY',
  }));
  const metadata = await getR2ObjectMetadata(destinationKey);
  if (!metadata.exists) throw new Error('R2 media copy could not be verified');
  return metadata;
}

// ---------- Uploads that can be carried on ----------
//
// A video goes up in parts. R2 keeps the parts it has received until the upload
// is completed or aborted, so the parts it already holds are the one true
// answer to "how much of this file is there?" — whatever the browser remembers,
// whichever tab asks, however long later. A dropped connection costs one part
// rather than the whole file (docs/listing-media/PLAN.md part B).

/** Bytes per part. R2 requires every part but the last to be at least 5 MB. */
const UPLOAD_PART_SIZE = 8 * 1024 * 1024;

async function createMultipartUpload(objectKey, contentType) {
  assertConfigured();
  const created = await s3Client.send(new CreateMultipartUploadCommand({
    Bucket: R2_BUCKET_NAME,
    Key: objectKey,
    ContentType: contentType || 'application/octet-stream',
  }));
  if (!created.UploadId) throw new Error('R2 did not start a multipart upload');
  return created.UploadId;
}

/** A signed URL for one part. They expire, so a resume asks for fresh ones. */
async function signUploadPart(objectKey, uploadId, partNumber, expiresInSeconds = 30 * 60) {
  assertConfigured();
  return getSignedUrl(s3Client, new UploadPartCommand({
    Bucket: R2_BUCKET_NAME,
    Key: objectKey,
    UploadId: uploadId,
    PartNumber: partNumber,
  }), { expiresIn: expiresInSeconds });
}

/** The parts R2 already holds, in order: where an interrupted upload carries on from. */
async function listUploadedParts(objectKey, uploadId) {
  assertConfigured();
  const parts = [];
  let marker;
  do {
    // eslint-disable-next-line no-await-in-loop
    const page = await s3Client.send(new ListPartsCommand({
      Bucket: R2_BUCKET_NAME, Key: objectKey, UploadId: uploadId, PartNumberMarker: marker,
    }));
    for (const part of page.Parts || []) parts.push({ partNumber: part.PartNumber, etag: part.ETag, size: part.Size });
    marker = page.IsTruncated ? page.NextPartNumberMarker : null;
  } while (marker);
  return parts.sort((one, other) => one.partNumber - other.partNumber);
}

/** Joins the parts into the object. The parts R2 holds are what it is made of. */
async function completeMultipartUpload(objectKey, uploadId, parts) {
  assertConfigured();
  if (!parts.length) throw new Error('No uploaded parts to complete');
  await s3Client.send(new CompleteMultipartUploadCommand({
    Bucket: R2_BUCKET_NAME,
    Key: objectKey,
    UploadId: uploadId,
    MultipartUpload: { Parts: parts.map((part) => ({ PartNumber: part.partNumber, ETag: part.etag })) },
  }));
  return getR2ObjectMetadata(objectKey);
}

/** Lets go of the parts of an upload nobody will finish; R2 stores them until then. */
async function abortMultipartUpload(objectKey, uploadId) {
  assertConfigured();
  try {
    await s3Client.send(new AbortMultipartUploadCommand({ Bucket: R2_BUCKET_NAME, Key: objectKey, UploadId: uploadId }));
    return true;
  } catch (error) {
    if (error.name === 'NoSuchUpload') return false;
    throw error;
  }
}

/** Every upload begun and never finished, so the abandoned ones can be let go. */
async function listIncompleteUploads(prefix) {
  assertConfigured();
  const uploads = [];
  let keyMarker;
  let uploadIdMarker;
  do {
    // eslint-disable-next-line no-await-in-loop
    const page = await s3Client.send(new ListMultipartUploadsCommand({
      Bucket: R2_BUCKET_NAME, Prefix: prefix || undefined, KeyMarker: keyMarker, UploadIdMarker: uploadIdMarker,
    }));
    for (const upload of page.Uploads || []) {
      uploads.push({ key: upload.Key, uploadId: upload.UploadId, startedAt: upload.Initiated || null });
    }
    keyMarker = page.IsTruncated ? page.NextKeyMarker : null;
    uploadIdMarker = page.IsTruncated ? page.NextUploadIdMarker : null;
  } while (keyMarker);
  return uploads;
}

/**
 * Store a small image as a Supabase Storage object (for thumbnails, future use)
 */
async function uploadSupabaseStorage(bucketName, objectKey, buffer, contentType) {
  try {
    const { data, error } = await supabase.storage
      .from(bucketName)
      .upload(objectKey, buffer, {
        contentType: contentType || 'application/octet-stream',
        upsert: false,
      });

    if (error) {
      throw new Error(`Supabase upload failed: ${error.message}`);
    }

    return data;
  } catch (error) {
    console.error('Error uploading to Supabase Storage:', error);
    throw error;
  }
}

/**
 * Get a public URL for Supabase Storage object
 */
function getSupabasePublicUrl(bucketName, objectKey) {
  try {
    const { data } = supabase.storage
      .from(bucketName)
      .getPublicUrl(objectKey);

    return data?.publicUrl || null;
  } catch (error) {
    console.error('Error getting Supabase public URL:', error);
    return null;
  }
}

/**
 * Delete a Supabase Storage object
 */
async function deleteSupabaseStorage(bucketName, objectKey) {
  try {
    const { error } = await supabase.storage
      .from(bucketName)
      .remove([objectKey]);

    if (error) {
      throw new Error(`Supabase deletion failed: ${error.message}`);
    }

    return { success: true };
  } catch (error) {
    console.error('Error deleting Supabase Storage object:', error);
    throw error;
  }
}

module.exports = {
  generateR2ObjectKey,
  generateDraftR2ObjectKey,
  generateDraftPhotoObjectKey,
  generateChatAttachmentObjectKey,
  generatePhotoObjectKey,
  isR2PhotoObjectKey,
  generateR2UploadAuthorization,
  generateR2PlaybackUrl,
  generateR2DownloadAuthorization,
  generateStableR2DownloadUrl,
  verifyR2ObjectExists,
  getR2ObjectMetadata,
  UPLOAD_PART_SIZE,
  createMultipartUpload,
  signUploadPart,
  listUploadedParts,
  completeMultipartUpload,
  abortMultipartUpload,
  listIncompleteUploads,
  downloadR2Object,
  uploadR2Object,
  deleteR2Object,
  listR2Objects,
  deleteR2Objects,
  copyR2Object,
  uploadSupabaseStorage,
  getSupabasePublicUrl,
  deleteSupabaseStorage,
  // Constants for configuration
  R2_ENDPOINT,
  R2_BUCKET_NAME,
  ENVIRONMENT,
};
