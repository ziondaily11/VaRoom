'use strict';

const { v4: uuidv4 } = require('uuid');
const { hasSupportedContent } = require('../routes/listingDocumentRoutes');
const { activeHolds } = require('./verificationHolds');

// Host verification (docs/host-verification/PLAN.md), for Airbnb and Event
// Venue hosts, in steps an admin approves or sends back with a reason:
// 1. identity: who the host or business is (ID, selfie, business certificates)
//    → the seal, profiles.verified;
// 2. rights: per listing, that the verified host may offer it (title document
//    and utility bill, or lease and the owner's consent; a venue's permit)
//    → the roof mark, listings.rights_verified;
// 3. a clean record: holds pause the marks (lib/verificationHolds.js).
// Files are private R2 objects in host_verification_files: reserved one by one
// (upload link valid 10 minutes), checked and moved out of the link's reach
// when sent, deleted 90 days after the decision. `db` is the service-role
// Supabase client, `storage` mediaStorageService.

const VERIFY_NICHES = ['airbnb', 'venue'];
const IMAGES = ['image/jpeg', 'image/png', 'image/webp'];
const DOCUMENTS = [...IMAGES, 'application/pdf'];
const FILE_TYPES = {
  id_front: IMAGES, id_back: IMAGES, selfie: IMAGES, registration_certificate: DOCUMENTS, kra_pin: DOCUMENTS,
  title_document: DOCUMENTS, utility_bill: DOCUMENTS, lease_agreement: DOCUMENTS, owner_consent: DOCUMENTS, business_permit: DOCUMENTS,
};
const RIGHTS_KINDS = new Set(['title_document', 'utility_bill', 'lease_agreement', 'owner_consent', 'business_permit']);
const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_FILES_DAYS = 90;
/** Each step's table, the files' link column, and the columns admins see. */
const STEPS = {
  identity: { table: 'host_verifications', link: 'verification_id', columns: 'id,host_id,subject,legal_name,business_name,id_type,status,reason,submitted_at,decided_at,files_deleted_at' },
  rights: { table: 'listing_rights_checks', link: 'rights_check_id', columns: 'id,host_id,listing_id,holding,location_text,status,reason,submitted_at,decided_at,files_deleted_at' },
};

class VerificationError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const inNiche = (profile) => Boolean(profile && profile.role === 'host' && (profile.listing_categories || []).some((niche) => VERIFY_NICHES.includes(niche)));
/** Step 1 is open: a host in a niche verification has opened for, not verified yet (nor paused). */
const canApply = (profile) => inNiche(profile) && profile.verified !== true && !(profile.holds && profile.holds.length);
/** Step 2 is open: the host passed step 1. */
const canProveRights = (profile) => inNiche(profile) && profile.verified === true;

/** Step 1's files: a passport has no back. */
function requiredKinds(subject, idType) {
  return ['id_front', ...(idType === 'passport' ? [] : ['id_back']), 'selfie', ...(subject === 'business' ? ['registration_certificate', 'kra_pin'] : [])];
}

/** Step 2's files for one listing: how the host holds it, and a venue's permit. */
function rightsKinds(category, holding) {
  return [...(holding === 'owner' ? ['title_document', 'utility_bill'] : ['lease_agreement', 'owner_consent']), ...(category === 'venue' ? ['business_permit'] : [])];
}

const storagePrefix = (storage) => `host-verifications/${storage.ENVIRONMENT}/`;

/** The profile with its active holds (step 3). */
async function loadProfile(db, userId) {
  const [{ data, error }, holds] = await Promise.all([
    db.from('profiles').select('id,role,verified,listing_categories').eq('id', userId).maybeSingle(),
    activeHolds(db, userId),
  ]);
  if (error) throw error;
  return data && { ...data, holds };
}

/** What the host's verification page, pill and Host Home row show; a verified host also gets their listings' step 2. */
async function verificationStatus(db, userId) {
  const profile = await loadProfile(db, userId);
  const { data: application, error } = await db.from('host_verifications')
    .select('id,subject,status,reason,submitted_at,decided_at').eq('host_id', userId)
    .order('submitted_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  let listings = [];
  if (canProveRights(profile)) {
    const { data: rows, error: listingError } = await db.from('listings').select('id,title,category,location_text,rights_verified')
      .eq('host_id', userId).in('category', VERIFY_NICHES).eq('publication_state', 'published').order('created_at', { ascending: false });
    if (listingError) throw listingError;
    const ids = (rows || []).map((row) => row.id);
    const { data: checks, error: checkError } = ids.length
      ? await db.from('listing_rights_checks').select('id,listing_id,status,reason,submitted_at,decided_at').in('listing_id', ids).order('submitted_at', { ascending: false })
      : { data: [], error: null };
    if (checkError) throw checkError;
    listings = (rows || []).map((row) => ({ ...row, check: (checks || []).find((check) => check.listing_id === row.id) || null }));
  }
  const holds = profile ? profile.holds.map(({ cause, reason, until }) => ({ cause, reason, until })) : [];
  return { eligible: canApply(profile), verified: Boolean(profile && profile.verified === true), holds, application: application || null, listings };
}

/** Reserves one file and returns its 10-minute upload link. */
async function reserveFile(db, storage, userId, { kind, mimeType, fileSize } = {}) {
  const profile = await loadProfile(db, userId);
  if (!(RIGHTS_KINDS.has(kind) ? canProveRights(profile) : canApply(profile))) throw new VerificationError(403, 'Verification is not open for this account.');
  const size = Number(fileSize);
  if (!FILE_TYPES[kind] || !FILE_TYPES[kind].includes(mimeType) || !Number.isInteger(size) || size < 1 || size > MAX_FILE_BYTES) {
    throw new VerificationError(400, FILE_TYPES[kind] === IMAGES ? 'Choose a photo (JPEG, PNG or WebP) up to 10 MB.' : 'Choose a photo (JPEG, PNG or WebP) or a PDF up to 10 MB.');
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

/** The host's unsent files, exactly one per kind needed, checked and sealed; returns their ids. */
async function takeFiles(db, storage, userId, needed, files) {
  const given = files && typeof files === 'object' ? files : {};
  const ids = needed.map((kind) => given[kind]);
  if (ids.some((id) => typeof id !== 'string') || Object.keys(given).length !== needed.length) throw new VerificationError(400, 'Add every document this check needs.');
  const { data: rows, error } = await db.from('host_verification_files').select('id,kind,storage_key,mime_type,file_size_bytes,status,verification_id,rights_check_id')
    .in('id', ids).eq('host_id', userId);
  if (error) throw error;
  const byId = new Map((rows || []).map((row) => [row.id, row]));
  if (needed.some((kind) => { const row = byId.get(given[kind]); return !row || row.kind !== kind || row.verification_id || row.rights_check_id; })) {
    throw new VerificationError(400, 'A document expired before it was sent. Please choose it again.');
  }
  for (const id of ids) await sealFile(db, storage, byId.get(id));
  return ids;
}

/** Saves a step's record and links its files (the record is removed if linking fails). */
async function saveWithFiles(db, step, row, ids, columns, busyMessage) {
  const { table, link } = STEPS[step];
  const { data: saved, error } = await db.from(table).insert({ ...row, status: 'submitted' }).select(columns).single();
  if (error && error.code === '23505') throw new VerificationError(409, busyMessage);
  if (error) throw error;
  const { error: linkError } = await db.from('host_verification_files').update({ [link]: saved.id }).in('id', ids);
  if (linkError) {
    await db.from(table).delete().eq('id', saved.id);
    throw linkError;
  }
  return saved;
}

const cleanText = (value, max) => (typeof value === 'string' ? value.normalize('NFC').replace(/\s+/g, ' ').trim() : '').slice(0, max + 1);

/** Step 1: sends an application, the details and the reserved files. */
async function submitApplication(db, storage, userId, body = {}) {
  if (!canApply(await loadProfile(db, userId))) throw new VerificationError(403, 'Verification is not open for this account.');
  const { subject, idType } = body;
  const legalName = cleanText(body.legalName, 120);
  const businessName = subject === 'business' ? cleanText(body.businessName, 160) : null;
  if (!['person', 'business'].includes(subject) || !['national_id', 'passport', 'alien_id'].includes(idType)) throw new VerificationError(400, 'Choose who you are verifying and your ID type.');
  if (legalName.length < 2 || legalName.length > 120) throw new VerificationError(400, 'Enter the full name exactly as it is on the ID.');
  if (subject === 'business' && (businessName.length < 2 || businessName.length > 160)) throw new VerificationError(400, 'Enter the business name as it is on its registration certificate.');
  if (body.consent !== true) throw new VerificationError(400, 'Agree to the document check to continue.');
  const ids = await takeFiles(db, storage, userId, requiredKinds(subject, idType), body.files);
  return saveWithFiles(db, 'identity', { host_id: userId, subject, legal_name: legalName, business_name: businessName, id_type: idType }, ids,
    'id,subject,status,reason,submitted_at,decided_at', 'Your verification is already in review.');
}

/** Step 2: sends the proof that the host may list one of their Airbnb or Event Venue listings. */
async function submitRightsCheck(db, storage, userId, body = {}) {
  if (!canProveRights(await loadProfile(db, userId))) throw new VerificationError(403, 'Verify who you are first.');
  const { data: listing, error } = typeof body.listingId === 'string'
    ? await db.from('listings').select('id,host_id,category,location_text,publication_state,rights_verified').eq('id', body.listingId).maybeSingle()
    : { data: null, error: null };
  if (error) throw error;
  if (!listing || listing.host_id !== userId || !VERIFY_NICHES.includes(listing.category) || listing.publication_state !== 'published') {
    throw new VerificationError(404, 'This listing cannot be checked.');
  }
  if (listing.rights_verified) throw new VerificationError(409, 'This listing is already checked.');
  if (!['owner', 'tenant'].includes(body.holding)) throw new VerificationError(400, 'Choose whether you own the space or rent or manage it.');
  if (body.consent !== true) throw new VerificationError(400, 'Agree to the document check to continue.');
  const ids = await takeFiles(db, storage, userId, rightsKinds(listing.category, body.holding), body.files);
  return saveWithFiles(db, 'rights', { listing_id: listing.id, host_id: userId, holding: body.holding, location_text: listing.location_text }, ids,
    'id,listing_id,status,reason,submitted_at,decided_at', 'This listing is already in review.');
}

/** An admin queue: one step's records with their host, files (and listing), oldest waiting first. */
async function listQueue(db, step, status = 'submitted') {
  const { table, link, columns } = STEPS[step];
  const { data, error } = await db.from(table).select(columns)
    .eq('status', status).order('submitted_at', { ascending: status === 'submitted' }).limit(100);
  if (error) throw error;
  const rows = data || [];
  if (!rows.length) return [];
  const [hosts, files, listings] = await Promise.all([
    db.from('profiles').select('id,full_name,username,avatar_url,listing_categories,verified,business_name').in('id', [...new Set(rows.map((row) => row.host_id))]),
    db.from('host_verification_files').select(`id,${link},kind,mime_type`).in(link, rows.map((row) => row.id)),
    step === 'rights' ? db.from('listings').select('id,title,category,location_text,rights_verified').in('id', rows.map((row) => row.listing_id)) : { data: [], error: null },
  ]);
  for (const result of [hosts, files, listings]) if (result.error) throw result.error;
  const byId = (list) => new Map((list || []).map((item) => [item.id, item]));
  const hostById = byId(hosts.data);
  const listingById = byId(listings.data);
  return rows.map((row) => ({
    ...row,
    host: hostById.get(row.host_id) || null,
    ...(step === 'rights' ? { listing: listingById.get(row.listing_id) || null } : {}),
    files: (files.data || []).filter((file) => file[link] === row.id).map(({ id, kind, mime_type }) => ({ id, kind, mime_type })),
  }));
}

/** Records an admin's decision on a waiting record; returns it. */
async function decide(db, step, { id, approve, reason, adminId }) {
  const { table, columns } = STEPS[step];
  const { data, error } = await db.from(table)
    .update({ status: approve ? 'approved' : 'rejected', reason: reason || null, reviewed_by: adminId, decided_at: new Date().toISOString() })
    .eq('id', id).eq('status', 'submitted').select(columns);
  if (error) throw error;
  if (!data || !data.length) throw new VerificationError(409, 'This was already decided.');
  return data[0];
}

/** Puts a decision back (approval failed after it was recorded). */
async function reopen(db, step, id) {
  await db.from(STEPS[step].table).update({ status: 'submitted', reason: null, reviewed_by: null, decided_at: null }).eq('id', id);
}

/** Step 2 approved: the roof mark, unless the listing's address changed since the proof was sent. Returns the listing. */
async function markListingRights(db, check) {
  const { data: listing, error } = await db.from('listings').select('id,host_id,title,location_text').eq('id', check.listing_id).maybeSingle();
  if (error) throw error;
  if (!listing || listing.host_id !== check.host_id) throw new VerificationError(404, 'The listing is gone.');
  if ((listing.location_text || null) !== (check.location_text || null)) {
    throw new VerificationError(409, 'The listing’s address changed after this proof was sent. Send it back so the host can prove the new address.');
  }
  // The pin is the property's real location and the host can move it without
  // touching location_text, so a pin saved after the proof was sent means the
  // proof may be for a different property.
  const { data: pin, error: pinError } = await db.from('listing_locations').select('updated_at').eq('listing_id', check.listing_id).maybeSingle();
  if (pinError) throw pinError;
  if (pin && pin.updated_at && check.submitted_at && new Date(pin.updated_at) > new Date(check.submitted_at)) {
    throw new VerificationError(409, 'The listing’s location on the map moved after this proof was sent. Send it back so the host can prove the new address.');
  }
  const { error: updateError } = await db.from('listings').update({ rights_verified: true }).eq('id', listing.id);
  if (updateError) throw updateError;
  return listing;
}

/**
 * The job: deletes unsent files after a day, every file 90 days after its
 * decision, and any object under the prefix whose file id has no row (an
 * account deleted, a failed write). Rows are read after the listing, so a file
 * reserved meanwhile is never taken for an orphan.
 */
async function cleanVerificationFiles(db, storage, now = Date.now()) {
  const iso = (ms) => new Date(ms).toISOString();
  const { data: unsent, error: unsentError } = await db.from('host_verification_files').select('id')
    .is('verification_id', null).is('rights_check_id', null).lt('created_at', iso(now - DAY_MS));
  if (unsentError) throw unsentError;
  const gone = new Set((unsent || []).map((row) => row.id));
  const decided = {};
  for (const [step, { table, link }] of Object.entries(STEPS)) {
    const { data, error } = await db.from(table).select('id').in('status', ['approved', 'rejected']).is('files_deleted_at', null)
      .lt('decided_at', iso(now - KEEP_FILES_DAYS * DAY_MS));
    if (error) throw error;
    decided[step] = (data || []).map((row) => row.id);
    if (!decided[step].length) continue;
    const { data: old, error: oldError } = await db.from('host_verification_files').select('id').in(link, decided[step]);
    if (oldError) throw oldError;
    (old || []).forEach((row) => gone.add(row.id));
  }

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
  for (const [step, ids] of Object.entries(decided)) {
    if (!ids.length) continue;
    const { error } = await db.from(STEPS[step].table).update({ files_deleted_at: iso(now) }).in('id', ids);
    if (error) throw error;
  }
  return { objects: doomed.length, applications: decided.identity.length + decided.rights.length };
}

module.exports = {
  VERIFY_NICHES, MAX_FILE_BYTES, VerificationError, canApply, canProveRights, requiredKinds, rightsKinds, verificationStatus, reserveFile,
  submitApplication, submitRightsCheck, listQueue, decide, reopen, markListingRights, cleanVerificationFiles,
};
