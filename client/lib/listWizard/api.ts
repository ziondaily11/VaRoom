import type { SupabaseClient } from '@supabase/supabase-js';
import type { DocumentRef, ListingDocument } from './policyDocuments';
import type { DocumentRefs, MediaMetadata, RemoteDraft } from './drafts';
import { listingDocumentMimeType } from './officeShop';
import type { ListingTier } from '../billing/pricing';
import { PHOTO_RULES, VIDEO_RULES, applyServerVideoLimits, minutesAndSeconds, shrinkPhotoSized, videoLengthWords } from './photoQuality';
import { discardPhoto } from '../supabase/r2PhotoStorage';

// The listing wizard's requests (unchanged from legacy-pages/list.html).
// Every call takes the current access token; the page reads it from the
// Supabase session right before each write, as list.html did.

type Json = Record<string, unknown>;

const readJson = (response: Response): Promise<Json> => response.json().catch(() => ({})) as Promise<Json>;
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const jsonHeaders = (token: string) => ({ 'Content-Type': 'application/json', ...bearer(token) });
const errorText = (result: Json, fallback: string) => (typeof result.error === 'string' && result.error) || fallback;

// ---------- Drafts ----------

export async function fetchRemoteDraft(token: string, draftId: string): Promise<RemoteDraft> {
  const response = await fetch(`/api/listing-drafts/${encodeURIComponent(draftId)}`, { headers: bearer(token) });
  const result = await readJson(response);
  if (!response.ok || !result.draft) throw new Error(errorText(result, 'Listing draft not found'));
  return result.draft as RemoteDraft;
}

/** A server draft, or null on any failure (used where its absence must not block anything). */
export async function tryFetchRemoteDraft(token: string, draftId: string): Promise<RemoteDraft | null> {
  try {
    const response = await fetch(`/api/listing-drafts/${encodeURIComponent(draftId)}`, { headers: bearer(token) });
    if (!response.ok) return null;
    const result = await readJson(response);
    return (result.draft as RemoteDraft) || null;
  } catch (error) {
    console.warn('Unable to load the latest server draft revision after checkout:', error);
    return null;
  }
}

export async function fetchRemoteDrafts(token: string): Promise<RemoteDraft[] | null> {
  const response = await fetch('/api/listing-drafts', { headers: bearer(token) });
  if (!response.ok) return null;
  const result = await response.json() as Json;
  return Array.isArray(result.drafts) ? (result.drafts as RemoteDraft[]) : null;
}

export type DraftSaveOutcome =
  | { ok: true; revision: number; updatedAt: string | null; mediaMetadata: MediaMetadata[] | null }
  | { ok: false; conflict: boolean; offline: boolean; message: string };

export async function putRemoteDraft(token: string, draftId: string, body: { category: string; form_data: Json; media_metadata: MediaMetadata[]; listing_id: string | null; revision: number }, keepalive: boolean): Promise<DraftSaveOutcome> {
  let response: Response;
  try {
    response = await fetch(`/api/listing-drafts/${encodeURIComponent(draftId)}`, {
      method: 'PUT', headers: jsonHeaders(token), keepalive, body: JSON.stringify(body),
    });
  } catch (error) {
    return { ok: false, conflict: false, offline: true, message: error instanceof Error ? error.message : String(error) };
  }
  const result = await readJson(response);
  if (!response.ok) {
    const conflict = response.status === 409 && result.code === 'LISTING_DRAFT_REVISION_CONFLICT';
    return { ok: false, conflict, offline: !conflict, message: errorText(result, String(response.status)) };
  }
  const draft = (result.draft || {}) as { revision?: number; updated_at?: string; media_metadata?: MediaMetadata[] };
  return { ok: true, revision: Number(draft.revision) || 0, updatedAt: draft.updated_at || null, mediaMetadata: draft.media_metadata || null };
}

export async function deleteRemoteDraft(token: string, draftId: string): Promise<boolean> {
  const response = await fetch(`/api/listing-drafts/${encodeURIComponent(draftId)}`, { method: 'DELETE', headers: bearer(token) });
  return response.ok;
}

// ---------- Listing shell, payment, entitlements ----------

/**
 * The listing shell this session's draft photos and documents belong to
 * (POST /api/listings). `paymentDraft` leaves it waiting for payment, which
 * the server allows for Property and Shops & Offices only; the other niches
 * get an ordinary private draft.
 */
export async function createListingShell(token: string, payload: Json, paymentDraft: boolean): Promise<string> {
  const response = await fetch('/api/listings', { method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ ...payload, payment_draft: paymentDraft }) });
  const result = await readJson(response);
  const listing = result.listing as { id?: string } | undefined;
  if (!response.ok || !listing || !listing.id) throw new Error(errorText(result, 'Unable to prepare your listing for checkout.'));
  return listing.id;
}

export async function deleteListingShell(token: string, listingId: string): Promise<boolean> {
  const response = await fetch(`/api/listings/${encodeURIComponent(listingId)}`, { method: 'DELETE', headers: bearer(token) });
  return response.ok;
}

export interface VerifiedPayment { status: string; listing_id: string | null; payment_kind: string; niche?: string | null; listing_tier?: ListingTier | null }

export const SESSION_EXPIRED_PAYMENT = 'Your session expired. Sign in again to check this payment.';

/**
 * Polls a returned Paystack reference (30 tries 2 s apart after a return, one
 * try once verified). A signed-out answer stops at once (list.html kept polling).
 */
export async function verifyReturnedPayment(token: string, reference: string, attempts: number, isSubscriptionReturn: boolean, wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))): Promise<VerifiedPayment | null> {
  let payment: VerifiedPayment | null = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    let response: Response | null = null;
    try {
      response = await fetch(`/api/billing/payments/${encodeURIComponent(reference)}`, { headers: bearer(token) });
    } catch (error) {
      if (attempt === attempts - 1) throw error;
    }
    if (response) {
      if (response.status === 401 || response.status === 403) throw new Error(SESSION_EXPIRED_PAYMENT);
      const result = await readJson(response);
      if (response.ok) payment = (result.payment as VerifiedPayment) || null;
    }
    // A Silver / Gold payment has no listing yet: publishing uses it later.
    if (payment && payment.status === 'succeeded' && payment.payment_kind === 'listing' && payment.listing_tier) return payment;
    if (payment && payment.status === 'succeeded' && payment.listing_id
        && (payment.payment_kind === 'listing' || (isSubscriptionReturn && payment.payment_kind !== 'listing'))) return payment;
    if (payment && ['failed', 'abandoned', 'refunded'].includes(payment.status)) return payment;
    if (attempt < attempts - 1) await wait(2000);
  }
  return payment;
}

interface EntitlementResult {
  active: boolean;
  subscription?: { status?: string; niche?: string } | null;
  canCreateAnotherListing?: { allowed?: boolean; limit?: number | null; planId?: string } | null;
  listingCredits?: Partial<ListingCredits> | null;
  videoListings?: { limit?: number; used?: number } | null;
  videoLimits?: { maxSeconds?: number } | null;
}

export type ListingCredits = Record<ListingTier, number>;

export interface ListingEntitlement {
  /** A monthly plan bought before Silver and Gold still covers this niche. */
  planActive: boolean;
  /** Airbnb, Venue: every listing the running plan includes is online; another needs an upgrade (or a pause). */
  limitReached: { planId: string; limit: number } | null;
  /** Listings the plan allows a video on, and how many already have one. */
  videoListings: { limit: number; used: number };
  /** Paid Silver / Gold listings not yet used by a published listing. */
  credits: ListingCredits;
}

const creditCount = (value: unknown) => (Number.isInteger(value) && Number(value) > 0 ? Number(value) : 0);

/** What lets the host publish in this niche; throws when the allowance can't be confirmed. */
export async function fetchListingEntitlement(token: string, category: string): Promise<ListingEntitlement> {
  const response = await fetch('/api/billing/entitlements', { headers: bearer(token) });
  if (!response.ok) throw new Error('Unable to confirm your listing allowance');
  const result = await readJson(response);
  const entitlement = result.entitlements as EntitlementResult | undefined;
  if (!entitlement || typeof entitlement.active !== 'boolean' || !entitlement.canCreateAnotherListing) throw new Error('Unable to confirm your listing allowance');
  // The plans that keep this category online (server/lib/listingLive.js plansCovering).
  const covering = category === 'property' ? ['property'] : ['shop', 'office'].includes(category) ? ['shops_offices'] : [category, 'legacy'];
  const allowance = entitlement.canCreateAnotherListing;
  const credits = entitlement.listingCredits || {};
  // The server's own video length, so nothing in the wizard describes or
  // refuses a length the server would have accepted.
  applyServerVideoLimits(entitlement.videoLimits);
  // active: the server's own check (a live status and a period not yet over).
  const running = Boolean(entitlement.active && entitlement.subscription && covering.includes(entitlement.subscription.niche || ''));
  const cap = creditCount(allowance.limit);
  return {
    planActive: running && Boolean(allowance.allowed),
    limitReached: running && allowance.allowed === false && cap && allowance.planId ? { planId: allowance.planId, limit: cap } : null,
    credits: { silver: creditCount(credits.silver), gold: creditCount(credits.gold) },
    videoListings: { limit: creditCount(entitlement.videoListings?.limit), used: creditCount(entitlement.videoListings?.used) },
  };
}

// ---------- Documents ----------

export async function fetchListingDocuments(token: string, listingId: string): Promise<ListingDocument[]> {
  const response = await fetch(`/api/listings/${encodeURIComponent(listingId)}/documents`, { headers: bearer(token) });
  const result = await readJson(response);
  if (!response.ok) throw new Error(errorText(result, 'Unable to restore listing documents. Please try again before saving.'));
  return Array.isArray(result.documents) ? (result.documents as ListingDocument[]) : [];
}

const SINGLE_DOCUMENT_TYPES = ['property_policy', 'floor_plan', 'commercial_policy'];

const sameDocumentFile = (reference: DocumentRef, file: File) => reference.filename === file.name
  && Number(reference.fileSize) === Number(file.size) && Number(reference.lastModified || 0) === Number(file.lastModified || 0);

/**
 * Uploads one private listing document (init → PUT to R2 → complete; the
 * reservation is deleted when a step fails). A file already uploaded for
 * this type is reused. Returns the reference and the type's new refs.
 */
export async function uploadListingDocument(token: string, file: File, documentType: string, listingId: string, refs: DocumentRefs): Promise<{ reference: DocumentRef; refs: DocumentRefs }> {
  const mimeType = listingDocumentMimeType(file);
  const prior = Array.isArray(refs[documentType]) ? refs[documentType] : [];
  const existing = prior.find((reference) => sameDocumentFile(reference, file));
  if (existing && existing.id) return { reference: existing, refs };
  const initResponse = await fetch('/api/listing-documents/upload-init', {
    method: 'POST', headers: jsonHeaders(token),
    body: JSON.stringify({ listingId, documentType, filename: file.name, mimeType, fileSize: file.size }),
  });
  const init = await readJson(initResponse);
  const reserved = init.document as { id?: string } | undefined;
  const upload = init.upload as { uploadUrl?: string } | undefined;
  if (!initResponse.ok || !reserved || !reserved.id || !upload || !upload.uploadUrl) throw new Error(errorText(init, 'Unable to prepare this document upload.'));
  let completedId: string;
  try {
    const binary = await fetch(upload.uploadUrl, { method: 'PUT', headers: { 'Content-Type': mimeType }, body: file });
    if (!binary.ok) throw new Error(`R2 rejected the document upload (${binary.status}).`);
    const completeResponse = await fetch(`/api/listing-documents/${encodeURIComponent(reserved.id)}/complete`, { method: 'POST', headers: bearer(token) });
    const complete = await readJson(completeResponse);
    const document = complete.document as { id?: string } | undefined;
    if (!completeResponse.ok || !document || !document.id) throw new Error(errorText(complete, 'The document could not be verified after upload.'));
    completedId = document.id;
  } catch (uploadError) {
    try {
      await fetch(`/api/listing-documents/${encodeURIComponent(reserved.id)}`, { method: 'DELETE', headers: bearer(token) });
    } catch (_) { console.warn('The incomplete document upload will be cleaned up after its authorization expires.'); }
    throw uploadError;
  }
  const reference: DocumentRef = { id: completedId, documentType, filename: file.name, fileSize: file.size, lastModified: file.lastModified || 0, mimeType };
  return { reference, refs: { ...refs, [documentType]: SINGLE_DOCUMENT_TYPES.includes(documentType) ? [reference] : [...prior, reference] } };
}

export const latestRef = (refs: DocumentRefs, type: string): DocumentRef | null => {
  const list = refs[type];
  return Array.isArray(list) && list.length ? list[list.length - 1] : null;
};

/** Groups /documents rows into refs by type (edit mode). */
export function refsFromDocuments(documents: ListingDocument[]): DocumentRefs {
  const refs: DocumentRefs = {};
  documents.forEach((item) => {
    if (!item || !item.id || !item.documentType) return;
    (refs[item.documentType] = refs[item.documentType] || []).push({
      id: item.id, documentType: item.documentType, filename: String(item.filename || ''), fileSize: Number(item.fileSize) || 0, lastModified: 0, mimeType: String(item.mimeType || ''),
    });
  });
  return refs;
}

// ---------- Media ----------

export const MAX_MEDIA = PHOTO_RULES.maxMedia;
/** A picked photo may be large: it is shrunk before upload (photoQuality.ts shrinkPhoto). */
export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
// WEBM is listed in the page's copy and accepted by the video service; list.html left it out here by mistake.
export const ALLOWED_MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'video/quicktime', 'video/webm'];
export const isVideoFile = (file: { type?: string }) => Boolean(file.type && file.type.startsWith('video/'));

/**
 * Adds chosen files: the type, size, count and duplicate rules. Videos only
 * when the plan allows them (`videoNote` says why not), at most
 * PHOTO_RULES.maxVideos per listing. Photo quality is checked after this.
 */
export function addMediaFiles(current: File[], incoming: File[], videoNote: string | null = null): { files: File[]; error: string | null } {
  const files = current.slice();
  let error: string | null = null;
  for (const file of incoming) {
    if (files.length >= MAX_MEDIA) { error = `You can add up to ${MAX_MEDIA} photos or videos.`; break; }
    if (!ALLOWED_MEDIA_TYPES.includes(file.type)) { error = `"${file.name}" isn't a supported photo or video type.`; continue; }
    if (isVideoFile(file) && videoNote) { error = videoNote; continue; }
    if (isVideoFile(file) && files.filter(isVideoFile).length >= PHOTO_RULES.maxVideos) { error = `A listing can have up to ${PHOTO_RULES.maxVideos} videos.`; continue; }
    if (!isVideoFile(file) && file.size > MAX_IMAGE_BYTES) { error = `"${file.name}" is over 25MB.`; continue; }
    if (files.some((item) => item.name === file.name && item.size === file.size)) continue;
    // A listing's video is its cover unless the host drags a photo in front
    // of it, so the first video added goes to the front; later ones append.
    if (isVideoFile(file) && !files.some(isVideoFile)) files.unshift(file);
    else files.push(file);
  }
  return { files, error };
}

const sanitizeFilename = (name: string) => name.replace(/[^a-zA-Z0-9.\-_]/g, '_');

function videoDuration(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      if (Number.isFinite(video.duration)) resolve(video.duration);
      else reject(new Error('Unable to read video duration'));
    };
    video.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Unable to read video duration')); };
    video.src = url;
  });
}

/** A listing video through R2, up to the length the server allows (VIDEO_RULES). */
/** A video the listing holds, whatever state it is in (the host's own view). */
export interface ListingVideo {
  mediaId: string;
  status: 'pending' | 'uploading' | 'processing' | 'ready' | 'failed' | 'deleted';
  sourceFingerprint: string | null;
  sortOrder: number;
  reason: string | null;
  retrying: boolean;
}

/**
 * What this listing's videos are doing, so the wizard shows the truth after a
 * reload, a tab switch or a closed browser rather than what the page
 * remembered. An unreadable answer means "nothing known", never "nothing there".
 */
export async function listingVideos(token: string, listingId: string): Promise<ListingVideo[]> {
  try {
    const response = await fetch(`/api/properties/${encodeURIComponent(listingId)}/videos`, { headers: bearer(token) });
    if (!response.ok) return [];
    const result = await readJson(response);
    return Array.isArray(result.videos) ? (result.videos as ListingVideo[]) : [];
  } catch (error) {
    console.warn('This listing\'s videos could not be checked:', error);
    return [];
  }
}

/** One piece of a video on its way to storage. */
interface UploadPart { partNumber: number; url: string }
interface PartedUpload { partSize: number; parts: UploadPart[]; uploaded?: number[] }

const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * Sends the parts of a video, a few at a time, retrying each one on its own.
 * A dropped connection costs one part, not the file; and when the signed URLs
 * have expired (they last half an hour), fresh ones are asked for and the
 * parts that are left carry on. R2 keeps what it has received, so nothing
 * already sent is sent again.
 */
async function sendParts(file: File, upload: PartedUpload, base: string, mediaId: string,
  token: string, onProgress?: (done: number, total: number) => void): Promise<void> {
  const total = Math.max(1, Math.ceil(file.size / upload.partSize));
  let left = upload.parts.slice();
  let done = (upload.uploaded || []).length;
  onProgress?.(done, total);

  for (let round = 0; round < 3 && left.length; round += 1) {
    const failed: UploadPart[] = [];
    const queue = left.slice();
    const send = async (part: UploadPart) => {
      const start = (part.partNumber - 1) * upload.partSize;
      const body = file.slice(start, Math.min(start + upload.partSize, file.size));
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          const response = await fetch(part.url, { method: 'PUT', body });
          if (response.ok) { done += 1; onProgress?.(done, total); return; }
          // A signature that has expired needs a new URL, not another try.
          if (response.status === 403) break;
        } catch { /* The connection dropped: wait, then try this part again. */ }
        await pause(1000 * (attempt + 1) ** 2);
      }
      failed.push(part);
    };
    const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) await send(next);
    });
    await Promise.all(workers);
    if (!failed.length) return;
    // Ask where the upload really got to, and carry on from there.
    const carry = await readJson(await fetch(`${base}/${encodeURIComponent(mediaId)}/upload-parts`, { headers: bearer(token) }));
    if (carry && carry.done) return;
    const fresh = (carry && carry.multipart) as PartedUpload | undefined;
    if (!fresh || !fresh.parts || !fresh.parts.length) throw new Error('Your video could not be uploaded. Check your connection and try again.');
    done = (fresh.uploaded || []).length;
    onProgress?.(done, total);
    left = fresh.parts;
  }
  if (left.length) throw new Error('Your video could not be uploaded. Check your connection and try again.');
}

export async function uploadListingVideo(token: string, file: File, listingId: string,
  onProgress?: (done: number, total: number) => void): Promise<string> {
  const durationSeconds = await videoDuration(file);
  if (durationSeconds > VIDEO_RULES.maxSeconds) {
    throw new Error(`This video is ${minutesAndSeconds(durationSeconds)}. Listings take videos up to ${videoLengthWords()} — trim it and try again.`);
  }
  const base = `/api/properties/${encodeURIComponent(listingId)}/videos`;
  const initResponse = await fetch(`${base}/upload-init`, {
    method: 'POST', headers: jsonHeaders(token),
    // Which file this is: the listing keeps one video per picked file, so a
    // reload, a retry or a reopened draft continues this upload rather than
    // sending the same video again as a second one.
    body: JSON.stringify({
      filename: file.name, mimeType: file.type, fileSize: file.size, durationSeconds,
      sourceFingerprint: fileFingerprint(file),
    }),
  });
  const init = await readJson(initResponse);
  if (!initResponse.ok) throw new Error(errorText(init, 'Video upload could not start.'));
  const mediaId = String(init.mediaId || '');
  // The listing already has these bytes, and the server is finishing them or
  // has finished them: there is nothing to send or to finalize.
  if (init.reused) return mediaId;
  if (init.multipart) {
    // A video big enough to be worth carrying on goes up in parts.
    await sendParts(file, init.multipart as PartedUpload, base, mediaId, token, onProgress);
  } else {
    const authorization = (init.uploadAuthorization || {}) as { uploadUrl?: string; contentType?: string };
    if (!authorization.uploadUrl) throw new Error('Video upload did not return a signed storage URL.');
    const uploadResponse = await fetch(authorization.uploadUrl, { method: 'PUT', headers: { 'Content-Type': authorization.contentType || file.type }, body: file });
    if (!uploadResponse.ok) throw new Error('Video upload to Cloudflare R2 failed.');
    onProgress?.(1, 1);
  }
  // Answers once the file is in storage; the server finishes the video after
  // that, and waitForVideoReady follows it.
  const completeResponse = await fetch(`${base}/${encodeURIComponent(mediaId)}/complete`, {
    method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ uploadId: init.uploadId }),
  });
  const complete = await readJson(completeResponse);
  if (!completeResponse.ok) throw new Error(errorText(complete, 'Video upload could not be finalized.'));
  return mediaId;
}

/**
 * Where the host put the video among the photos, kept as sort_order so the
 * feeds show it in that place. Set at publish, because the host can drag the
 * video after it has uploaded.
 *
 * Never fatal: the column defaults to 0, which is the cover, and that is where
 * a video sits unless the host moved it. A finished upload is not worth losing
 * over its position.
 */
export async function setVideoPosition(token: string, listingId: string, mediaId: string, index: number): Promise<void> {
  try {
    const response = await fetch(`/api/properties/${encodeURIComponent(listingId)}/media/order`, {
      method: 'PATCH', headers: jsonHeaders(token),
      body: JSON.stringify({ order: [{ mediaId, sortOrder: index }] }),
    });
    if (!response.ok) throw new Error(`Media order answered ${response.status}.`);
  } catch (error) {
    console.warn('This video keeps its default place in the listing:', error);
  }
}

/**
 * How far an uploaded video has got. The upload answers as soon as the file
 * is in storage; the server then probes, transcodes and makes its picture,
 * which takes longer than a request should be held open.
 */
export type VideoUploadState = 'pending' | 'uploading' | 'processing' | 'ready' | 'failed' | 'deleted';

/**
 * Follows a video upload until the listing can go online with it. True once
 * the server has finished it; false when it failed, or is still being
 * finished after `tries` — publishing then stops at the server's own
 * readiness check, and pressing Publish again puts the listing online without
 * uploading anything twice.
 */
/**
 * Waits, then — if the page is not being looked at — waits until it is. A
 * background tab's timers are throttled anyway, and asking about a video
 * nobody is watching is work for nothing: the server finishes it regardless,
 * and tells the host in VaRoom if they have gone (docs/listing-media/PLAN.md).
 */
const waitWhileWatched = async (ms: number): Promise<void> => {
  await new Promise((resolve) => { setTimeout(resolve, ms); });
  if (typeof document === 'undefined' || document.visibilityState !== 'hidden') return;
  await new Promise<void>((resolve) => {
    const onVisible = () => {
      if (document.visibilityState === 'hidden') return;
      document.removeEventListener('visibilitychange', onVisible);
      resolve();
    };
    document.addEventListener('visibilitychange', onVisible);
  });
};

/** How long to leave it before asking again: soon at first, then less often. */
const askAgainIn = (attempt: number) => (attempt < 3 ? 2000 : attempt < 8 ? 5000 : attempt < 20 ? 15000 : 30000);

export async function waitForVideoReady(
  token: () => Promise<string | null>,
  listingId: string,
  mediaId: string,
  { tries = 120, everyMs = 0, wait = waitWhileWatched } = {},
): Promise<boolean> {
  const url = `/api/properties/${encodeURIComponent(listingId)}/videos/${encodeURIComponent(mediaId)}`;
  for (let attempt = 0; attempt < tries; attempt += 1) {
    const accessToken = await token();
    if (!accessToken) return false;
    let state: VideoUploadState | '' = '';
    try {
      const response = await fetch(url, { headers: bearer(accessToken) });
      if (!response.ok) return false;
      state = String((await readJson(response)).status || '') as VideoUploadState | '';
    } catch (error) {
      // A dropped connection says nothing about the video: ask again.
      console.warn('Unable to check this video upload:', error);
    }
    if (state === 'ready') return true;
    if (state === 'failed' || state === 'deleted') return false;
    if (attempt < tries - 1) await wait(everyMs || askAgainIn(attempt));
  }
  return false;
}

/** A video the host took back out of the listing. */
export async function deleteListingVideo(token: string, listingId: string, mediaId: string): Promise<boolean> {
  const response = await fetch(`/api/properties/${encodeURIComponent(listingId)}/videos/${encodeURIComponent(mediaId)}`, {
    method: 'DELETE', headers: bearer(token),
  });
  return response.ok;
}

/** The picked photo as saved on listing_photos.source_fingerprint: the same after a reload or a reopened draft. */
/** Which file the host picked, as the listing records it for a photo and a video alike. */
export const fileFingerprint = (file: File) => `${file.name}|${file.size}|${file.lastModified}`;

/** The photos the listing already has, so a retry skips them (none if unreadable: the database still refuses a repeat). */
export async function listingPhotoFingerprints(client: SupabaseClient, listingId: string): Promise<Set<string>> {
  const { data, error } = await client.from('listing_photos').select('source_fingerprint').eq('listing_id', listingId);
  if (error) return new Set();
  return new Set(((data || []) as Array<{ source_fingerprint: string | null }>).map((row) => row.source_fingerprint).filter((value): value is string => Boolean(value)));
}

/** A photo whose bytes are in R2, waiting for its row on the listing. */
export interface UploadedPhoto { key: string; width: number; height: number; fingerprint: string }

/**
 * A listing photo's bytes in R2: the slow half, which the wizard starts as
 * the host picks the photo (lib/listWizard/photoUploads.ts). Until it is
 * attached it is only a draft upload, which the server removes on its own if
 * the listing is never published.
 */
export async function putListingPhoto(client: SupabaseClient, hostId: string, picked: File, listingId: string, index: number): Promise<UploadedPhoto> {
  // At most 2560px, as a JPEG: phone photos upload faster and fit the server's limit.
  const { file, width, height } = await shrinkPhotoSized(picked);
  const path = `${hostId}/${listingId}/${Date.now()}_${index}_${sanitizeFilename(file.name)}`;
  const { data, error } = await client.storage.from('listing-photos').upload(path, file, { upsert: false });
  if (error || !data) throw error || new Error('Photo upload failed');
  return { key: data.path, width, height, fingerprint: fileFingerprint(picked) };
}

/**
 * A photo's listing_photos row: the fast half, which publishing does in the
 * order the picker shows (once per picked photo, at most 8 items: migration 088).
 */
export async function attachListingPhoto(client: SupabaseClient, listingId: string, uploaded: UploadedPhoto): Promise<void> {
  const { error } = await client.from('listing_photos').insert({
    listing_id: listingId, storage_path: uploaded.key, width: uploaded.width, height: uploaded.height, source_fingerprint: uploaded.fingerprint,
  });
  if (!error) return;
  // Not on the listing: removed, so it doesn't hold up publishing.
  await discardPhoto(client, 'listing-photos', uploaded.key);
  // The listing already has this photo (an earlier attempt saved it): nothing more to do.
  if (error.code === '23505') return;
  throw error;
}

/** A listing photo, bytes and row, for a photo not uploaded while the host worked. */
export async function uploadListingPhoto(client: SupabaseClient, hostId: string, picked: File, listingId: string, index: number): Promise<void> {
  await attachListingPhoto(client, listingId, await putListingPhoto(client, hostId, picked, listingId, index));
}

// ---------- Publish ----------

export async function saveListing(token: string, listingId: string | null, payload: Json): Promise<string | null> {
  const response = await fetch(listingId ? `/api/listings/${encodeURIComponent(listingId)}` : '/api/listings', {
    method: listingId ? 'PATCH' : 'POST', headers: jsonHeaders(token), body: JSON.stringify(payload),
  });
  const result = await readJson(response);
  if (!response.ok) throw new Error(errorText(result, 'Unable to publish listing'));
  const listing = result.listing as { id?: string } | undefined;
  return (listing && listing.id) || listingId;
}

export async function saveBookingDetails(token: string, listingId: string, details: Json, editMode: boolean): Promise<void> {
  const response = await fetch(`/api/listings/${encodeURIComponent(listingId)}`, {
    method: 'PATCH', headers: jsonHeaders(token), body: JSON.stringify({ booking_details: details }),
  });
  const result = await readJson(response);
  if (!response.ok) throw new Error(errorText(result, editMode ? 'Unable to update booking details' : 'Unable to save booking details'));
}

export async function saveDiningConfig(token: string, listingId: string, body: Json): Promise<void> {
  const response = await fetch(`/api/listings/${encodeURIComponent(listingId)}/dining-config`, { method: 'PUT', headers: jsonHeaders(token), body: JSON.stringify(body) });
  const result = await readJson(response);
  if (!response.ok) throw new Error(errorText(result, 'Unable to save dining configuration'));
}

export async function fetchDiningConfig(token: string, listingId: string): Promise<{ restaurant_name?: string; opening_hours?: string; tables_available?: number }> {
  const response = await fetch(`/api/listings/${encodeURIComponent(listingId)}/dining-config`, { headers: bearer(token) });
  const result = await readJson(response);
  if (!response.ok) throw new Error(errorText(result, 'Unable to load dining settings.'));
  return (result.diningConfig || {}) as { restaurant_name?: string; opening_hours?: string; tables_available?: number };
}

/**
 * Puts the listing online. A listing whose only media is a video still being
 * prepared is not refused: the server remembers the publication and completes
 * it when the video is ready, and says so here (202), so the host can leave.
 */
export async function activateListing(token: string, listingId: string): Promise<{ waitingForMedia: string | null }> {
  const response = await fetch(`/api/listings/${encodeURIComponent(listingId)}/status`, {
    method: 'PATCH', headers: jsonHeaders(token), body: JSON.stringify({ status: 'available' }),
  });
  const result = await readJson(response);
  if (!response.ok) throw new Error(errorText(result, 'Payment is confirmed, but this listing could not be activated yet.'));
  if (result && result.code === 'PUBLISH_WHEN_READY') return { waitingForMedia: String(result.error || 'Your video is still being prepared.') };
  return { waitingForMedia: null };
}
