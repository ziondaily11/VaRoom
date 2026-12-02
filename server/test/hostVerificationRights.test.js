'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');

process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'http://localhost:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test';
process.env.ADMIN_SESSION_SECRET = 'admin-test-secret';

const verification = require('../lib/hostVerification');
const { createAdminRoutes } = require('../routes/adminRoutes');
const { fakeSupabase } = require('./helpers/fakeSupabase');

// Host verification, step 2: the right to list (docs/host-verification/PLAN.md).

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const DAY = 24 * 60 * 60 * 1000;
const host = (extra = {}) => ({ id: 'H1', role: 'host', verified: true, listing_categories: ['venue', 'airbnb'], ...extra });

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

async function upload(db, storage, hostId, kinds) {
  const files = {};
  for (const kind of kinds) {
    const { id } = await verification.reserveFile(db, storage, hostId, { kind, mimeType: 'image/jpeg', fileSize: JPEG.length });
    storage.objects[db.tables.host_verification_files.find((file) => file.id === id).storage_key] = { bytes: JPEG, type: 'image/jpeg' };
    files[kind] = id;
  }
  return files;
}

test('step 2 is for verified hosts: owners and tenants send different proof; venues add the permit', async () => {
  assert.equal(verification.canProveRights(host()), true);
  assert.equal(verification.canProveRights(host({ verified: false })), false, 'step 1 first');
  assert.deepEqual(verification.rightsKinds('airbnb', 'owner'), ['title_document', 'utility_bill']);
  assert.deepEqual(verification.rightsKinds('venue', 'tenant'), ['lease_agreement', 'owner_consent', 'business_permit']);

  const db = fakeSupabase({
    profiles: [host(), host({ id: 'H2', verified: false })],
    listings: [
      { id: 'L1', host_id: 'H1', category: 'venue', location_text: 'Nyali, Mombasa', publication_state: 'published', rights_verified: false },
      { id: 'L2', host_id: 'OTHER', category: 'airbnb', location_text: 'Kilimani', publication_state: 'published', rights_verified: false },
      { id: 'L3', host_id: 'H1', category: 'property', location_text: 'Karen', publication_state: 'published', rights_verified: false },
    ],
  }, { unique: { listing_rights_checks: ['listing_id'] } });
  const storage = fakeStorage();
  await assert.rejects(verification.reserveFile(db, storage, 'H2', { kind: 'title_document', mimeType: 'application/pdf', fileSize: 10 }), { status: 403 }, 'not verified yet');
  await assert.rejects(verification.reserveFile(db, storage, 'H1', { kind: 'id_front', mimeType: 'image/jpeg', fileSize: 10 }), { status: 403 }, 'step 1 is closed once verified');

  const files = await upload(db, storage, 'H1', ['lease_agreement', 'owner_consent', 'business_permit']);
  const body = { listingId: 'L1', holding: 'tenant', consent: true, files };
  await assert.rejects(verification.submitRightsCheck(db, storage, 'H1', { ...body, listingId: 'L2' }), { status: 404 }, 'another host’s listing');
  await assert.rejects(verification.submitRightsCheck(db, storage, 'H1', { ...body, listingId: 'L3' }), { status: 404 }, 'a niche verification does not cover');
  await assert.rejects(verification.submitRightsCheck(db, storage, 'H1', { ...body, holding: 'owner' }), { status: 400 }, 'an owner sends a title and a bill');
  const check = await verification.submitRightsCheck(db, storage, 'H1', body);
  assert.equal(check.status, 'submitted');
  assert.equal(db.tables.listing_rights_checks[0].location_text, 'Nyali, Mombasa', 'the address the proof was for');
  assert.ok(db.tables.host_verification_files.every((file) => file.rights_check_id === check.id && file.status === 'ready'));

  const again = await upload(db, storage, 'H1', ['lease_agreement', 'owner_consent', 'business_permit']);
  await assert.rejects(verification.submitRightsCheck(db, storage, 'H1', { ...body, files: again }), { status: 409 }, 'one check waiting per listing');

  const status = await verification.verificationStatus(db, 'H1');
  assert.deepEqual(status.listings.map((l) => [l.id, l.check && l.check.status]), [['L1', 'submitted']], 'only its Airbnb and Venue listings');
  assert.deepEqual((await verification.verificationStatus(db, 'H2')).listings, [], 'unverified hosts get no listings');
});

test('admins decide step 2: approval puts the roof on that listing, unless its address moved', async () => {
  const db = fakeSupabase({
    admins: [{ id: 'A1', name: 'Ada', email: 'ada@varoom.co.ke', role: 'super_admin' }],
    profiles: [host()],
    listings: [
      { id: 'L1', host_id: 'H1', title: 'Sea View Loft', category: 'airbnb', location_text: 'Nyali', rights_verified: false },
      { id: 'L2', host_id: 'H1', title: 'Garden Hall', category: 'venue', location_text: 'Karen (moved)', rights_verified: false },
      { id: 'L3', host_id: 'H1', title: 'Westlands Suite', category: 'airbnb', location_text: 'Westlands', rights_verified: false },
    ],
    listing_rights_checks: [
      { id: 'C1', listing_id: 'L1', host_id: 'H1', holding: 'owner', location_text: 'Nyali', status: 'submitted', submitted_at: '2026-11-29T08:00:00Z' },
      { id: 'C2', listing_id: 'L2', host_id: 'H1', holding: 'tenant', location_text: 'Karen', status: 'submitted', submitted_at: '2026-11-29T09:00:00Z' },
      { id: 'C3', listing_id: 'L3', host_id: 'H1', holding: 'owner', location_text: 'Westlands', status: 'submitted', submitted_at: '2026-11-29T10:00:00Z' },
    ],
    // L1 was pinned before its proof was sent; L3's pin moved after.
    listing_locations: [
      { listing_id: 'L1', latitude: -4.03, longitude: 39.72, updated_at: '2026-11-28T07:00:00Z' },
      { listing_id: 'L3', latitude: -1.265, longitude: 36.802, updated_at: '2026-11-30T10:00:00Z' },
    ],
    host_verification_files: [{ id: 'F1', host_id: 'H1', rights_check_id: 'C1', kind: 'title_document', mime_type: 'application/pdf', status: 'ready', storage_key: 'k' }],
  });
  const app = express();
  app.use(express.json());
  app.use('/admin', createAdminRoutes(db));
  const server = app.listen(0);
  const expires = Math.floor(Date.now() / 1000) + 600;
  const cookie = `varoom_admin_session=A1.${expires}.${crypto.createHmac('sha256', process.env.ADMIN_SESSION_SECRET).update(`A1.${expires}`).digest('hex')}`;
  const call = (method, path, body) => fetch(`http://127.0.0.1:${server.address().port}/admin${path}`, {
    method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body),
  });
  const last = () => db.tables.notifications[db.tables.notifications.length - 1];
  try {
    const queue = (await (await call('GET', '/rights-checks')).json()).checks;
    assert.deepEqual(queue.map((c) => [c.id, c.listing.title, c.files.length]),
      [['C1', 'Sea View Loft', 1], ['C2', 'Garden Hall', 0], ['C3', 'Westlands Suite', 0]]);

    // Its pin was already there when the proof was sent, so it approves.
    assert.equal((await call('POST', '/rights-checks/C1/decision', { decision: 'approve', reason: 'Title deed in her name' })).status, 200);
    assert.equal(db.tables.listings[0].rights_verified, true);
    assert.equal(last().type, 'listing_rights_verified');
    assert.match(last().message, /“Sea View Loft”/);

    const moved = await call('POST', '/rights-checks/C2/decision', { decision: 'approve', reason: 'Lease checked' });
    assert.equal(moved.status, 409, 'the proof was for the old address');
    assert.equal(db.tables.listings[1].rights_verified, false);
    assert.equal(db.tables.listing_rights_checks[1].status, 'submitted', 'put back to decide again');
    assert.equal((await call('POST', '/rights-checks/C2/decision', { decision: 'reject', reason: 'Send the lease for the new address' })).status, 200);
    assert.equal(last().type, 'listing_rights_rejected');
    assert.equal(last().related_entity_type, 'verification');
    assert.match(last().message, /“Garden Hall”: Send the lease for the new address\. You can fix this/);
    assert.deepEqual(db.tables.admin_activity.map((a) => a.action), ['listing_rights_verified', 'listing_rights_rejected']);

    // The address text never changed, but the pin moved after the proof was sent.
    const pinMoved = await call('POST', '/rights-checks/C3/decision', { decision: 'approve', reason: 'Title deed seen' });
    assert.equal(pinMoved.status, 409);
    assert.match((await pinMoved.json()).error, /moved after this proof was sent/i);
    assert.equal(db.tables.listings[2].rights_verified, false);
    assert.equal(db.tables.listing_rights_checks[2].status, 'submitted', 'put back to decide again');
  } finally { server.close(); }
});

test('the cleanup job also deletes step 2 files 90 days after the decision', async () => {
  const now = Date.parse('2026-12-01T00:00:00Z');
  const key = 'host-verifications/test/H1/f-r/file.pdf';
  const db = fakeSupabase({
    listing_rights_checks: [{ id: 'C1', status: 'approved', decided_at: new Date(now - 91 * DAY).toISOString(), files_deleted_at: null }],
    host_verification_files: [{ id: 'f-r', verification_id: null, rights_check_id: 'C1', storage_key: key, created_at: new Date(now - 100 * DAY).toISOString() }],
  });
  const objects = { [key]: { bytes: JPEG } };
  assert.deepEqual(await verification.cleanVerificationFiles(db, fakeStorage(objects), now), { objects: 1, applications: 1 });
  assert.deepEqual(Object.keys(objects), []);
  assert.ok(db.tables.listing_rights_checks[0].files_deleted_at);
});
