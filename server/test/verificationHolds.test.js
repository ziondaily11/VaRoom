'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');

process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'http://localhost:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test';
process.env.ADMIN_SESSION_SECRET = 'admin-test-secret';

const holds = require('../lib/verificationHolds');
const verification = require('../lib/hostVerification');
const enforcement = require('../lib/enforcement');
const { createAdminRoutes } = require('../routes/adminRoutes');
const { fakeSupabase } = require('./helpers/fakeSupabase');

// Host verification, step 3: a clean record (docs/host-verification/PLAN.md).

const DAY = 24 * 60 * 60 * 1000;
const host = (extra = {}) => ({ id: 'H1', role: 'host', verified: true, listing_categories: ['airbnb'], ...extra });
const types = (db) => db.tables.notifications.map((n) => n.type);
const active = (db) => db.tables.verification_holds.filter((h) => !h.lifted_at);

test('a hold pauses a verified host once per cause and source; the last one ending brings the marks back', async () => {
  const db = fakeSupabase({ profiles: [host(), host({ id: 'H2', verified: false })] });
  const first = await holds.reportUpheld(db, { hostId: 'H1', reportId: 'R1', reason: 'misleading_info', about: 'listing' });
  assert.equal(db.tables.profiles[0].verified, false, 'the seal and roofs hide');
  assert.equal(first.cause, 'report');
  assert.ok(Math.abs(new Date(first.until) - Date.now() - 90 * DAY) < 60000, '90 days');
  assert.equal(await holds.reportUpheld(db, { hostId: 'H1', reportId: 'R1', reason: 'misleading_info', about: 'listing' }), null, 'the same report holds once');
  const scam = await holds.reportUpheld(db, { hostId: 'H1', reportId: 'R2', reason: 'Spam or scam', about: 'person' });
  assert.equal(scam.cause, 'scam_report');
  assert.equal(scam.until, null, 'until an admin lifts it');
  assert.equal(scam.reason, 'A fraud or scam report about you was upheld.');
  assert.deepEqual(types(db), ['verification_paused', 'verification_paused']);
  assert.match(db.tables.notifications[0].message, /hidden until \d+ \w+ \d{4}\./);
  assert.match(db.tables.notifications[1].message, /hidden until our team reviews it\./);
  assert.equal(await holds.reportUpheld(db, { hostId: 'H2', reportId: 'R3', reason: 'other', about: 'listing' }), null, 'only verified hosts');

  const status = await verification.verificationStatus(db, 'H1');
  assert.equal(status.eligible, false, 'a paused host cannot apply again');
  assert.deepEqual(status.holds.map((h) => h.cause), ['scam_report', 'report']);

  await holds.lift(db, [first], { reason: 'test' });
  assert.equal(db.tables.profiles[0].verified, false, 'another hold is still on');
  await holds.liftHold(db, scam.id, { adminId: 'A1', reason: 'Checked: not a scam' });
  assert.equal(db.tables.profiles[0].verified, true);
  assert.equal(types(db).at(-1), 'verification_restored');
  await assert.rejects(holds.liftHold(db, scam.id, { adminId: 'A1', reason: 'again' }), { status: 409 });
});

test('3 or more reviews averaging below 4.0 pause the marks until the average recovers', async () => {
  const reviews = [4, 3, 4].map((rating, i) => ({ id: `V${i}`, host_id: 'H1', rating, status: 'published' }));
  const db = fakeSupabase({ profiles: [host()], reviews: reviews.slice(0, 2) });
  await holds.checkRating(db, 'H1');
  assert.equal(db.tables.profiles[0].verified, true, 'fewer than 3 reviews never pause');
  db.tables.reviews.push(reviews[2]);
  await holds.checkRating(db, 'H1');
  assert.equal(db.tables.profiles[0].verified, false);
  assert.equal(active(db)[0].reason, 'Your reviews average 3.7 stars, below 4.0.');
  await holds.checkRating(db, 'H1');
  assert.equal(active(db).length, 1, 'no second hold');
  db.tables.reviews[1].status = 'removed';
  await holds.checkRating(db, 'H1');
  assert.equal(db.tables.profiles[0].verified, true);
  assert.equal(active(db).length, 0);
});

test('a suspended or disabled account pauses the marks until it is restored; timed holds end on their own', async () => {
  const db = fakeSupabase({ profiles: [host()] });
  await enforcement.applyAction(db, { userId: 'H1', action: 'warning', reason: 'Late replies' });
  assert.equal(db.tables.profiles[0].verified, true, 'a warning does not pause');
  await enforcement.applyAction(db, { userId: 'H1', action: 'suspended', days: 7, reason: 'Abuse' });
  assert.equal(db.tables.profiles[0].verified, false);
  assert.equal(active(db)[0].cause, 'account');
  await enforcement.applyAction(db, { userId: 'H1', action: 'restored', reason: 'Appeal' });
  assert.equal(db.tables.profiles[0].verified, true);

  db.tables.verification_holds.push({ id: 'X1', host_id: 'H1', cause: 'report', reason: 'r', until: new Date(Date.now() - 1000).toISOString(), lifted_at: null });
  db.tables.profiles[0].verified = false;
  assert.equal(await holds.liftEndedHolds(db), 1);
  assert.equal(db.tables.profiles[0].verified, true);
  assert.equal(db.tables.verification_holds.find((h) => h.id === 'X1').lift_reason, 'The pause ended.');
});

test('admins: upholding a report pauses the host; the Clean record list; lifting; removing verification ends pauses', async () => {
  const db = fakeSupabase({
    admins: [{ id: 'A1', name: 'Ada', email: 'ada@varoom.co.ke', role: 'super_admin' }],
    profiles: [host({ full_name: 'Wanjiru', username: 'wanjiru' })],
    listings: [{ id: 'L1', host_id: 'H1', title: 'Sea View Loft', moderation_status: 'active' }],
    listing_reports: [{ id: 'R1', listing_id: 'L1', reporter_user_id: 'U1', reason: 'fraudulent', status: 'pending' }],
    chat_user_reports: [{ id: 'R2', reporter_user_id: 'U1', reported_user_id: 'H1', reason: 'Harassment', status: 'pending' }],
    reviews: [{ id: 'V1', host_id: 'H1', rating: 2, status: 'published' }],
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
  try {
    assert.equal((await call('PATCH', '/reports/R1', { status: 'dismissed' })).status, 200);
    assert.equal(db.tables.profiles[0].verified, true, 'a dismissed report is not upheld');
    assert.equal((await call('PATCH', '/reports/R1', { action: 'hide_listing', reason: 'Fake photos' })).status, 200);
    assert.equal(db.tables.profiles[0].verified, false);
    assert.equal(active(db)[0].cause, 'scam_report');
    assert.equal((await call('PATCH', '/user-reports/R2', { action: 'warn', reason: 'Rude messages' })).status, 200);
    assert.deepEqual(active(db).map((h) => [h.cause, h.source_id]), [['scam_report', 'R1'], ['report', 'R2']]);

    const list = (await (await call('GET', '/verification-holds')).json()).holds;
    assert.deepEqual(list.map((h) => [h.cause, h.host.full_name]), [['report', 'Wanjiru'], ['scam_report', 'Wanjiru']]);
    assert.equal((await call('POST', `/verification-holds/${list[1].id}/lift`, {})).status, 400, 'a reason is required');
    assert.equal((await call('POST', `/verification-holds/${list[1].id}/lift`, { reason: 'Photos checked on a call' })).status, 200);
    assert.equal(db.tables.profiles[0].verified, false, 'the other report still holds');
    assert.equal(db.tables.admin_activity.at(-1).action, 'verification_hold_lifted');
    assert.deepEqual((await (await call('GET', '/verification-holds?status=ended')).json()).holds.map((h) => h.cause), ['scam_report']);

    // Hiding a review re-checks the average (1 review: never pauses).
    assert.equal((await call('PATCH', '/listing-reviews/V1', { status: 'removed', reason: 'Spam' })).status, 200);
    assert.equal(active(db).length, 1);

    assert.equal((await call('POST', '/users/H1/verified', { verified: false, reason: 'Fake ID' })).status, 200);
    assert.equal(active(db).length, 0, 'removing verification ends the pauses');
    assert.equal(db.tables.profiles[0].verified, false, 'without restoring the seal');
  } finally {
    server.close();
  }
});
