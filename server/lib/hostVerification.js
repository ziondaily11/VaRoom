'use strict';

const { v4: uuidv4 } = require('uuid');
const { hasSupportedContent } = require('../routes/listingDocumentRoutes');

// Host verification, step 1 (docs/host-verification/PLAN.md): who the host or
// business is. A host sends an ID, a selfie with it and, for a business, its
// registration and KRA PIN certificates; an admin approves (the seal,
// profiles.verified) or rejects with a reason. Files are private R2 objects:
// reserved one by one (upload link valid 10 minutes), checked and moved out of
// the link's reach when the application is sent, deleted 90 days after the
// decision. `db` is the service-role Supabase client, `storage` mediaStorageService.

const VERIFY_NICHES = ['airbnb', 'venue'];
const IMAGES = ['image/jpeg', 'image/png', 'image/webp'];
const FILE_TYPES = {
  id_front: IMAGES, id_back: IMAGES, selfie: IMAGES,
  registration_certificate: [...IMAGES, 'application/pdf'], kra_pin: [...IMAGES, 'application/pdf'],
};
const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_FILES_DAYS = 90;
const APPLICATION_COLUMNS = 'id,host_id,subject,legal_name,business_name,id_type,status,reason,submitted_at,decided_at,files_deleted_at';

class VerificationError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/** A host in a niche verification has opened for, not verified yet. */
const canApply = (profile) => Boolean(profile && profile.role === 'host' && profile.verified !== true
  && (profile.listing_categories || []).some((niche) => VERIFY_NICHES.includes(niche)));

/** The files an application needs: a passport has no back. */
function requiredKinds(subject, idType) {
  return ['id_front', ...(idType === 'passport' ? [] : ['id_back']), 'selfie', ...(subject === 'business' ? ['registration_certificate', 'kra_pin'] : [])];
}

const storagePrefix = (storage) => `host-verifications/${storage.ENVIRONMENT}/`;

async function loadProfile(db, userId) {
  const { data, error } = await db.from('profiles').select('id,role,verified,listing_categories').eq('id', userId).maybeSingle();
  if (error) throw error;
  return data;
}

/** What the host's verification page and pill show. */
async function verificationStatus(db, userId) {
  const profile = await loadProfile(db, userId);
  const { data: application, error } = await db.from('host_verifications')
    .select('id,subject,status,reason,submitted_at,decided_at').eq('host_id', userId)
    .order('submitted_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return { eligible: canApply(profile), verified: Boolean(profile && profile.verified === true), application: application || null };
}

/** Reserves one file and returns its 10-minute upload link. */
async function reserveFile(db, storage, userId, { kind, mimeType, fileSize } = {}) {
  if (!canApply(await loadProfile(db, userId))) throw new VerificationError(403, 'Verification is not open for this account.');
  const size = Number(fileSize);
  if (!FILE_TYPES[kind] || !FILE_TYPES[kind].includes(mimeType) || !Number.isInteger(size) || size < 1 || size > MAX_FILE_BYTES) {
    throw new VerificationError(400, kind === 'registration_certificate' || kind === 'kra_pin'
      ? 'Choose a photo (JPEG, PNG or WebP) or a PDF up to 10 MB.' : 'Choose a photo (JPEG, PNG or WebP) up to 10 MB.');
  }
  if (!storage.R2_BUCKET_NAME) throw new VerificationError(503, 'File storage is not configured.');
  const id = uuidv4();
  const key = `${storagePrefix(storage)}${userId}/${id}/incoming.${EXTENSIONS[mimeType]}`;
  // The row first: the cleanup job keeps only objects whose file id has a row.
  const { error } = await db.from('host_verification_files').insert({ id, host_id: userId, kind, storage_key: key, mime_type: mimeType, file_size_bytes: size });
  if (error) throw error;
  const upload = await storage.generateR2UploadAuthorization(key, mimeType, MAX_FILE_BYTES, 10 * 60, size);
  return { id, uploadUrl: upload.uploadUrl };
}

/** Checks one uploaded file and copies it to a key its upload link cannot reach. */
async function sealFile(db, storage, file) {
  if (file.status === 'ready') return;
  const unreadable = new VerificationError(422, 'A file could not be read. Please choose it again.');
  const incoming = file.storage_key;
  const metadata = await storage.getR2ObjectMetadata(incoming);
  const type = String(metadata.contentType || '').split(';')[0].trim().toLowerCase();
  if (!metadata.exists || metadata.contentLength !== Number(file.file_size_bytes) || type !== file.mime_type) throw unreadable;
  const key = incoming.replace('/incoming.', '/file.');
  await storage.copyR2Object(incoming, key);
  if (!hasSupportedContent(await storage.downloadR2Object(key), file.mime_type)) {
    await storage.deleteR2Object(key);
    throw unreadable;
  }
  const { error } = await db.from('host_verification_files').update({ storage_key: key, status: 'ready' }).eq('id', file.id);
  if (error) throw error;
  await storage.deleteR2Object(incoming).catch((cleanupError) => console.error('Verification upload cleanup failed:', cleanupError.message));
}

/** Sends an application: the details and the reserved files, one per kind needed. */
async function submitApplication(db, storage, userId, body = {}) {
  if (!canApply(await loadProfile(db, userId))) throw new VerificationError(403, 'Verification is not open for this account.');
  const clean = (value, max) => (typeof value === 'string' ? value.normalize('NFC').replace(/\s+/g, ' ').trim() : '').slice(0, max + 1);
  const subject = body.subject;
  const idType = body.idType;
  const legalName = clean(body.legalName, 120);
  const businessName = subject === 'business' ? clean(body.businessName, 160) : null;
  if (!['person', 'business'].includes(subject) || !['national_id', 'passport', 'alien_id'].includes(idType)) throw new VerificationError(400, 'Choose who you are verifying and your ID type.');
  if (legalName.length < 2 || legalName.length > 120) throw new VerificationError(400, 'Enter the full name exactly as it is on the ID.');
  if (subject === 'business' && (businessName.length < 2 || businessName.length > 160)) throw new VerificationError(400, 'Enter the business name as it is on its registration certificate.');
  if (body.consent !== true) throw new VerificationError(400, 'Agree to the document check to continue.');

  const needed = requiredKinds(subject, idType);
  const files = body.files && typeof body.files === 'object' ? body.files : {};
  const ids = needed.map((kind) => files[kind]);
  if (ids.some((id) => typeof id !== 'string') || Object.keys(files).length !== needed.length) throw new VerificationError(400, 'Add every document this check needs.');
  const { data: rows, error } = await db.from('host_verification_files').select('id,kind,storage_key,mime_type,file_size_bytes,status,verification_id')
    .in('id', ids).eq('host_id', userId);
  if (error) throw error;
  const byId = new Map((rows || []).map((row) => [row.id, row]));
  if (needed.some((kind) => { const row = byId.get(files[kind]); return !row || row.kind !== kind || row.verification_id; })) {
    throw new VerificationError(400, 'A document expired before it was sent. Please choose it again.');
  }
  for (const id of ids) await sealFile(db, storage, byId.get(id));

  const { data: application, error: insertError } = await db.from('host_verifications').insert({
    host_id: userId, subject, legal_name: legalName, business_name: businessName, id_type: idType, status: 'submitted',
  }).select('id,subject,status,reason,submitted_at,decided_at').single();
  if (insertError && insertError.code === '23505') throw new VerificationError(409, 'Your verification is already in review.');
  if (insertError) throw insertError;
  const { error: linkError } = await db.from('host_verification_files').update({ verification_id: application.id }).in('id', ids);
  if (linkError) {
    await db.from('host_verifications').delete().eq('id', application.id);
    throw linkError;
  }
  return application;
}

/** The admin queue: applications with their host and files, oldest waiting first. */
async function listApplications(db, status = 'submitted') {
  const { data, error } = await db.from('host_verifications').select(APPLICATION_COLUMNS)
    .eq('status', status).order('submitted_at', { ascending: status === 'submitted' }).limit(100);
  if (error) throw error;
  const rows = data || [];
  if (!rows.length) return [];
  const [{ data: hosts, error: hostError }, { data: files, error: fileError }] = await Promise.all([
    db.from('profiles').select('id,full_name,username,avatar_url,listing_categories,verified,business_name').in('id', [...new Set(rows.map((row) => row.host_id))]),
    db.from('host_verification_files').select('id,verification_id,kind,mime_type').in('verification_id', rows.map((row) => row.id)),
  ]);
  if (hostError) throw hostError;
  if (fileError) throw fileError;
  const hostById = new Map((hosts || []).map((host) => [host.id, host]));
  return rows.map((row) => ({
    ...row,
    host: hostById.get(row.host_id) || null,
    files: (files || []).filter((file) => file.verification_id === row.id).map(({ id, kind, mime_type }) => ({ id, kind, mime_type })),
  }));
}

/** Records an admin's decision on a waiting application; returns it (with host_id). */
async function decideApplication(db, { id, approve, reason, adminId }) {
  const { data, error } = await db.from('host_verifications')
    .update({ status: approve ? 'approved' : 'rejected', reason: reason || null, reviewed_by: adminId, decided_at: new Date().toISOString() })
    .eq('id', id).eq('status', 'submitted').select(APPLICATION_COLUMNS);
  if (error) throw error;
  if (!data || !data.length) throw new VerificationError(409, 'This application was already decided.');
  return data[0];
}

/** Puts a decision back (approval failed after it was recorded). */
async function reopenApplication(db, id) {
  await db.from('host_verifications').update({ status: 'submitted', reason: null, reviewed_by: null, decided_at: null }).eq('id', id);
}

/**
 * The job: deletes unsent files after a day, every file 90 days after its
 * decision, and any object under the prefix whose file id has no row (an
 * account deleted, a failed write). Rows are read after the listing, so a file
 * reserved meanwhile is never taken for an orphan.
 */
async function cleanVerificationFiles(db, storage, now = Date.now()) {
  const iso = (ms) => new Date(ms).toISOString();
  const [{ data: unsent, error: unsentError }, { data: decided, error: decidedError }] = await Promise.all([
    db.from('host_verification_files').select('id').is('verification_id', null).lt('created_at', iso(now - DAY_MS)),
    db.from('host_verifications').select('id').in('status', ['approved', 'rejected']).is('files_deleted_at', null).lt('decided_at', iso(now - KEEP_FILES_DAYS * DAY_MS)),
  ]);
  if (unsentError) throw unsentError;
  if (decidedError) throw decidedError;
  const decidedIds = (decided || []).map((row) => row.id);
  const { data: old, error: oldError } = decidedIds.length
    ? await db.from('host_verification_files').select('id').in('verification_id', decidedIds) : { data: [], error: null };
  if (oldError) throw oldError;
  const gone = new Set([...(unsent || []), ...(old || [])].map((row) => row.id));

  const prefix = storagePrefix(storage);
  const keys = await storage.listR2Objects(prefix);
  const { data: all, error: allError } = await db.from('host_verification_files').select('id');
  if (allError) throw allError;
  const kept = new Set((all || []).map((row) => row.id).filter((id) => !gone.has(id)));
  const doomed = keys.filter((key) => !kept.has(key.slice(prefix.length).split('/')[1]));
  if (doomed.length) await storage.deleteR2Objects(doomed);
  if (gone.size) {
    const { error } = await db.from('host_verification_files').delete().in('id', [...gone]);
    if (error) throw error;
  }
  if (decidedIds.length) {
    const { error } = await db.from('host_verifications').update({ files_deleted_at: iso(now) }).in('id', decidedIds);
    if (error) throw error;
  }
  return { objects: doomed.length, applications: decidedIds.length };
}

module.exports = {
  VERIFY_NICHES, MAX_FILE_BYTES, VerificationError, canApply, requiredKinds, verificationStatus, reserveFile,
  submitApplication, listApplications, decideApplication, reopenApplication, cleanVerificationFiles,
};
