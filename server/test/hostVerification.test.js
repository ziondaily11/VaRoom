'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');

process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'http://localhost:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test';
process.env.ADMIN_SESSION_SECRET = 'admin-test-secret';

const verification = require('../lib/hostVerification');
const { createHostVerificationRoutes } = require('../routes/hostVerificationRoutes');
const { createAdminRoutes } = require('../routes/adminRoutes');
const { fakeSupabase } = require('./helpers/fakeSupabase');

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const DAY = 24 * 60 * 60 * 1000;

/** R2 as a map of key → { bytes, type }. */
function fakeStorage(objects = {}) {
  return {
    ENVIRONMENT: 'test', R2_BUCKET_NAME: 'bucket', objects,
    generateR2UploadAuthorization: async (key) => ({ uploadUrl: `https://r2.example/${key}` }),
    getR2ObjectMetadata: async (key) => (objects[key] ? { exists: true, contentLength: objects[key].bytes.length, contentType: objects[key].type } : { exists: false }),
    copyR2Object: async (from, to) => { objects[to] = objects[from]; },
    downloadR2Object: async (key) => objects[key].bytes,
    deleteR2Object: async (key) => { delete objects[key]; },
    deleteR2Objects: async (keys) => keys.forEach((key) => delete objects[key]),
    listR2Objects: async (prefix) => Object.keys(objects).filter((key) => key.startsWith(prefix)),
  };
}

const host = (extra = {}) => ({ id: 'H1', role: 'host', verified: false, listing_categories: ['airbnb', 'property'], ...extra });

/** Reserves and "uploads" one file per kind; returns { kind: id }. */
async function upload(db, storage, kinds) {
  const files = {};
  for (const kind of kinds) {
    const { id } = await verification.reserveFile(db, storage, 'H1', { kind, mimeType: 'image/jpeg', fileSize: JPEG.length });
    const row = db.tables.host_verification_files.find((file) => file.id === id);
    storage.objects[row.storage_key] = { bytes: JPEG, type: 'image/jpeg' };
    files[kind] = id;
  }
  return files;
}

test('who can apply: unverified hosts in Airbnb or Event Venue only', () => {
  assert.equal(verification.canApply(host()), true);
  assert.equal(verification.canApply(host({ listing_categories: ['property', 'venue'] })), true);
  assert.equal(verification.canApply(host({ listing_categories: ['hotel', 'shop'] })), false, 'other niches wait');
  assert.equal(verification.canApply(host({ verified: true })), false);
  assert.equal(verification.canApply(host({ role: 'client' })), false);
  assert.deepEqual(verification.requiredKinds('person', 'passport'), ['id_front', 'selfie']);
  assert.deepEqual(verification.requiredKinds('business', 'national_id'), ['id_front', 'id_back', 'selfie', 'registration_certificate', 'kra_pin']);
});

test('a host sends an application: files are checked and moved, one waits at a time', async () => {
  const db = fakeSupabase({ profiles: [host()] }, { unique: { host_verifications: ['host_id'] } });
  const storage = fakeStorage();
  await assert.rejects(verification.reserveFile(db, storage, 'H1', { kind: 'selfie', mimeType: 'application/pdf', fileSize: 10 }), { status: 400 }, 'a selfie is a photo');
  await assert.rejects(verification.reserveFile(db, storage, 'H1', { kind: 'id_front', mimeType: 'image/jpeg', fileSize: 11 * 1024 * 1024 }), { status: 400 });

  const files = await upload(db, storage, ['id_front', 'id_back', 'selfie']);
  const details = { subject: 'person', idType: 'national_id', legalName: '  Achieng   Otieno ', consent: true };
  await assert.rejects(verification.submitApplication(db, storage, 'H1', { ...details, files: { id_front: files.id_front, selfie: files.selfie } }), { status: 400 }, 'the back of the ID is missing');
  await assert.rejects(verification.submitApplication(db, storage, 'H1', { ...details, consent: false, files }), { status: 400 });

  const application = await verification.submitApplication(db, storage, 'H1', { ...details, files });
  assert.equal(application.status, 'submitted');
  assert.equal(db.tables.host_verifications[0].legal_name, 'Achieng Otieno');
  for (const file of db.tables.host_verification_files) {
    assert.equal(file.verification_id, application.id);
    assert.equal(file.status, 'ready');
    assert.match(file.storage_key, /^host-verifications\/test\/H1\/[0-9a-f-]+\/file\.jpg$/);
  }
  assert.ok(Object.keys(storage.objects).every((key) => key.includes('/file.')), 'the upload-link keys are gone');

  const again = await upload(db, storage, ['id_front', 'id_back', 'selfie']);
  await assert.rejects(verification.submitApplication(db, storage, 'H1', { ...details, files: again }), { status: 409 });
  await assert.rejects(verification.submitApplication(db, storage, 'H1', { ...details, files }), { status: 400 }, 'files already sent cannot be reused');

  const status = await verification.verificationStatus(db, 'H1');
  assert.deepEqual([status.eligible, status.verified, status.application.status], [true, false, 'submitted']);
});

test('a file whose bytes are not what it claims is refused and removed', async () => {
  const db = fakeSupabase({ profiles: [host()] });
  const storage = fakeStorage();
  const files = await upload(db, storage, ['id_front', 'selfie']);
  const selfie = db.tables.host_verification_files.find((file) => file.id === files.selfie);
  storage.objects[selfie.storage_key] = { bytes: Buffer.from('<html>hi</html>'), type: 'image/jpeg' };
  await assert.rejects(verification.submitApplication(db, storage, 'H1', { subject: 'person', idType: 'passport', legalName: 'Ann Wanjiru', consent: true, files }), { status: 422 });
  assert.equal((db.tables.host_verifications || []).length, 0, "nothing was sent");
  assert.ok(!Object.keys(storage.objects).some((key) => key.startsWith(selfie.storage_key.replace('/incoming.jpg', '/file.'))));
});

test('the routes: signed-in only, the account itself', async () => {
  const db = fakeSupabase({ profiles: [host(), { id: 'C1', role: 'client', verified: false }] });
  db.auth.getUser = async (token) => ({ data: { user: token === 'host-token' ? { id: 'H1' } : token === 'client-token' ? { id: 'C1' } : null }, error: null });
  const app = express();
  app.use(express.json());
  app.use('/api', createHostVerificationRoutes({ db, storage: fakeStorage(), canAct: async (id) => id !== 'SUSPENDED' }));
  const server = app.listen(0);
  const call = (method, path, token, body) => fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body),
  });
  try {
    assert.equal((await call('GET', '/host-verification')).status, 401);
    assert.deepEqual(await (await call('GET', '/host-verification', 'host-token')).json(), { eligible: true, verified: false, holds: [], application: null, listings: [] });
    const reserved = await call('POST', '/host-verification/files', 'host-token', { kind: 'id_front', mimeType: 'image/png', fileSize: 2048 });
    assert.equal(reserved.status, 200);
    assert.match((await reserved.json()).uploadUrl, /^https:\/\/r2\.example\/host-verifications\/test\/H1\//);
    assert.equal((await call('POST', '/host-verification/files', 'client-token', { kind: 'id_front', mimeType: 'image/png', fileSize: 2048 })).status, 403);
  } finally { server.close(); }
});

test('admins decide: approve gives the seal, reject tells the host why; each once', async () => {
  const db = fakeSupabase({
    admins: [{ id: 'A1', name: 'Ada', email: 'ada@varoom.co.ke', role: 'super_admin' }, { id: 'A2', name: 'Sam', email: 'sam@varoom.co.ke', role: 'read_only' }],
    profiles: [host(), host({ id: 'H2' })],
    host_verifications: [
      { id: 'V1', host_id: 'H1', subject: 'person', legal_name: 'Achieng Otieno', id_type: 'national_id', status: 'submitted', submitted_at: '2026-11-29T08:00:00Z' },
      { id: 'V2', host_id: 'H2', subject: 'business', legal_name: 'Ann W', business_name: 'Coast Events Ltd', id_type: 'passport', status: 'submitted', submitted_at: '2026-11-29T09:00:00Z' },
    ],
    host_verification_files: [{ id: 'F1', host_id: 'H1', verification_id: 'V1', kind: 'id_front', mime_type: 'image/jpeg', status: 'ready', storage_key: 'k' }],
  });
  const app = express();
  app.use(express.json());
  app.use('/admin', createAdminRoutes(db));
  const server = app.listen(0);
  const session = (id) => {
    const expires = Math.floor(Date.now() / 1000) + 600;
    return `varoom_admin_session=${id}.${expires}.${crypto.createHmac('sha256', process.env.ADMIN_SESSION_SECRET).update(`${id}.${expires}`).digest('hex')}`;
  };
  const call = (method, path, body, as = 'A1') => fetch(`http://127.0.0.1:${server.address().port}/admin${path}`, {
    method, headers: { 'Content-Type': 'application/json', Cookie: session(as) }, body: body && JSON.stringify(body),
  });
  try {
    const queue = await (await call('GET', '/verifications')).json();
    assert.deepEqual(queue.applications.map((a) => a.id), ['V1', 'V2'], 'oldest first');
    assert.deepEqual(queue.applications[0].files, [{ id: 'F1', kind: 'id_front', mime_type: 'image/jpeg' }]);
    assert.equal(queue.applications[0].host.id, 'H1');

    assert.equal((await call('POST', '/verifications/V1/decision', { decision: 'approve', reason: 'ID matches' }, 'A2')).status, 403, 'read-only admins cannot decide');
    assert.equal((await call('POST', '/verifications/V1/decision', { decision: 'approve' })).status, 400, 'a reason is required');
    assert.equal((await call('POST', '/verifications/V1/decision', { decision: 'approve', reason: 'ID matches the selfie' })).status, 200);
    assert.equal(db.tables.profiles[0].verified, true);
    assert.equal(db.tables.host_verifications[0].status, 'approved');
    assert.equal(db.tables.host_verifications[0].reviewed_by, 'A1');
    assert.equal((await call('POST', '/verifications/V1/decision', { decision: 'reject', reason: 'x' })).status, 409, 'decided once');

    assert.equal((await call('POST', '/verifications/V2/decision', { decision: 'reject', reason: 'The ID photo is blurred' })).status, 200);
    assert.equal(db.tables.profiles[1].verified, false);
    const notice = db.tables.notifications.find((n) => n.type === 'host_verification_rejected');
    assert.equal(notice.recipient_user_id, 'H2');
    assert.equal(notice.related_entity_type, 'verification');
    assert.match(notice.message, /The ID photo is blurred\. You can fix this/);
    assert.deepEqual(db.tables.admin_activity.map((a) => a.action), ['host_verified', 'host_verification_rejected']);
  } finally { server.close(); }
});

test('the cleanup job: unsent files after a day, decided ones after 90 days, orphans always', async () => {
  const now = Date.parse('2026-12-01T00:00:00Z');
  const iso = (ms) => new Date(ms).toISOString();
  const key = (host, id) => `host-verifications/test/${host}/${id}/file.jpg`;
  const db = fakeSupabase({
    host_verifications: [
      { id: 'OLD', status: 'approved', decided_at: iso(now - 91 * DAY), files_deleted_at: null },
      { id: 'NEW', status: 'rejected', decided_at: iso(now - 5 * DAY), files_deleted_at: null },
      { id: 'WAIT', status: 'submitted', decided_at: null, files_deleted_at: null },
    ],
    host_verification_files: [
      { id: 'f-old', verification_id: 'OLD', storage_key: key('H1', 'f-old'), created_at: iso(now - 100 * DAY) },
      { id: 'f-new', verification_id: 'NEW', storage_key: key('H2', 'f-new'), created_at: iso(now - 10 * DAY) },
      { id: 'f-wait', verification_id: 'WAIT', storage_key: key('H3', 'f-wait'), created_at: iso(now - 200 * DAY) },
      { id: 'f-unsent', verification_id: null, storage_key: key('H4', 'f-unsent'), created_at: iso(now - 2 * DAY) },
      { id: 'f-fresh', verification_id: null, storage_key: key('H4', 'f-fresh'), created_at: iso(now - 60 * 1000) },
    ],
  });
  const objects = Object.fromEntries(db.tables.host_verification_files.map((file) => [file.storage_key, { bytes: JPEG }]));
  objects[key('GONE', 'f-orphan')] = { bytes: JPEG };
  objects['listing-documents/test/x.pdf'] = { bytes: JPEG };
  const result = await verification.cleanVerificationFiles(db, fakeStorage(objects), now);
  assert.deepEqual(result, { objects: 3, applications: 1 });
  assert.deepEqual(Object.keys(objects).sort(), [key('H2', 'f-new'), key('H3', 'f-wait'), key('H4', 'f-fresh'), 'listing-documents/test/x.pdf'].sort());
  assert.deepEqual(db.tables.host_verification_files.map((file) => file.id).sort(), ['f-fresh', 'f-new', 'f-wait']);
  assert.equal(db.tables.host_verifications[0].files_deleted_at, iso(now));
  assert.equal(db.tables.host_verifications[1].files_deleted_at, null);
});
