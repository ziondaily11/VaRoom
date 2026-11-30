'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');

process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'http://localhost:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test';
process.env.ADMIN_SESSION_SECRET = 'admin-test-secret';

const { createAdminRoutes, hashPassword } = require('../routes/adminRoutes');
const { fakeSupabase } = require('./helpers/fakeSupabase');

// Admin passwords: a super admin gives a locked-out admin a temporary
// password; it works for one sign-in, which can only set a new password.
// Signed-in admins change their own; a password change ends other sessions.

const HOUR = 3600 * 1000;
/** A session cookie for this admin, signed as if issued `ago` seconds ago. */
const cookieFor = (id, ago = 0) => {
  const expires = Math.floor(Date.now() / 1000) - ago + 8 * 3600;
  return `varoom_admin_session=${id}.${expires}.${crypto.createHmac('sha256', process.env.ADMIN_SESSION_SECRET).update(`${id}.${expires}`).digest('hex')}`;
};

async function setup() {
  const db = fakeSupabase({
    admins: [
      { id: 'A1', name: 'Zion', email: 'zion@varoom.co.ke', role: 'super_admin', password_hash: await hashPassword('owner-password-1'), password_set_at: new Date(Date.now() - 48 * HOUR).toISOString(), must_change_password: false },
      { id: 'A2', name: 'Elvis', email: 'elvis@varoom.co.ke', role: 'support', password_hash: await hashPassword('forgotten-password'), password_set_at: new Date(Date.now() - 48 * HOUR).toISOString(), must_change_password: false, failed_logins: 4 },
    ],
  });
  const app = express();
  app.use(express.json());
  app.use('/admin', createAdminRoutes(db));
  const server = app.listen(0);
  const call = (method, path, { cookie, body } = {}) => fetch(`http://127.0.0.1:${server.address().port}/admin${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body && JSON.stringify(body),
  });
  const cookieOf = (response) => response.headers.get('set-cookie').split(';')[0];
  return { db, server, call, cookieOf };
}

test('a temporary password: given by a super admin, works once, and the first thing is a new password', async () => {
  const { db, server, call, cookieOf } = await setup();
  const elvisOldSession = cookieFor('A2', 120);
  try {
    assert.equal((await call('POST', '/admins/A1/temporary-password', { cookie: cookieFor('A2') })).status, 403, 'support admins cannot');
    assert.equal((await call('POST', '/admins/A1/temporary-password', { cookie: cookieFor('A1'), body: {} })).status, 400, 'not for yourself');

    const given = await call('POST', '/admins/A2/temporary-password', { cookie: cookieFor('A1'), body: { reason: 'Forgot it' } });
    assert.equal(given.status, 200);
    assert.equal(given.headers.get('cache-control'), 'private, no-store');
    const { password, expiresAt } = await given.json();
    assert.match(password, /^[A-HJ-NP-Za-km-z2-9]{5}(-[A-HJ-NP-Za-km-z2-9]{5}){3}$/);
    assert.ok(Math.abs(new Date(expiresAt) - Date.now() - 24 * HOUR) < 60000);
    const elvis = db.tables.admins[1];
    assert.equal(elvis.must_change_password, true);
    assert.equal(elvis.failed_logins, 0);
    assert.deepEqual([db.tables.admin_activity.at(-1).action, db.tables.admin_activity.at(-1).reason], ['admin_temporary_password', 'Forgot it']);
    assert.equal((await call('GET', '/admins', { cookie: elvisOldSession })).status, 401, 'sessions from before end');
    assert.equal((await call('POST', '/login', { body: { email: 'elvis@varoom.co.ke', password: 'forgotten-password' } })).status, 401, 'the old password stops working');

    const login = await call('POST', '/login', { body: { email: 'elvis@varoom.co.ke', password } });
    assert.equal(login.status, 200);
    assert.equal((await login.json()).admin.must_change_password, true);
    const session = cookieOf(login);
    assert.equal((await call('POST', '/login', { body: { email: 'elvis@varoom.co.ke', password } })).status, 401, 'it works once');
    assert.equal(elvis.temp_password_expires_at, null);

    const blocked = await call('GET', '/admins', { cookie: session });
    assert.equal(blocked.status, 403);
    assert.equal((await blocked.json()).password_change_required, true);
    assert.equal((await (await call('GET', '/session', { cookie: session })).json()).admin.must_change_password, true);
    assert.equal((await call('POST', '/me/password', { cookie: session, body: { newPassword: 'too-short' } })).status, 400);
    const changed = await call('POST', '/me/password', { cookie: session, body: { newPassword: 'elvis-own-password' } });
    assert.equal(changed.status, 200, 'no current password after a temporary one');
    assert.equal(elvis.must_change_password, false);
    assert.equal((await call('GET', '/admins', { cookie: cookieOf(changed) })).status, 200, 'the page opens');
    assert.equal((await call('POST', '/login', { body: { email: 'elvis@varoom.co.ke', password: 'elvis-own-password' } })).status, 200);
  } finally {
    server.close();
  }
});

test('a temporary password not used within 24 hours stops working', async () => {
  const { db, server, call } = await setup();
  try {
    const { password } = await (await call('POST', '/admins/A2/temporary-password', { cookie: cookieFor('A1'), body: {} })).json();
    db.tables.admins[1].temp_password_expires_at = new Date(Date.now() - 1000).toISOString();
    const login = await call('POST', '/login', { body: { email: 'elvis@varoom.co.ke', password } });
    assert.equal(login.status, 401);
    assert.match((await login.json()).error, /expired\. Ask a super admin for a new one/);
  } finally {
    server.close();
  }
});

test('a signed-in admin changes their password with the current one; other sessions end', async () => {
  const { server, call, cookieOf } = await setup();
  const elsewhere = cookieFor('A1', 300);
  const here = cookieFor('A1', 60);
  try {
    assert.equal((await call('POST', '/me/password', { cookie: here, body: { currentPassword: 'wrong', newPassword: 'a-brand-new-password' } })).status, 400);
    assert.equal((await call('POST', '/me/password', { cookie: here, body: { currentPassword: 'owner-password-1', newPassword: 'owner-password-1' } })).status, 400, 'must differ');
    const changed = await call('POST', '/me/password', { cookie: here, body: { currentPassword: 'owner-password-1', newPassword: 'a-brand-new-password' } });
    assert.equal(changed.status, 200);
    assert.equal((await call('GET', '/session', { cookie: cookieOf(changed) })).status, 200, 'this session goes on with its new cookie');
    assert.equal((await call('GET', '/session', { cookie: elsewhere })).status, 401, 'other sessions end');
    assert.equal((await call('POST', '/login', { body: { email: 'zion@varoom.co.ke', password: 'a-brand-new-password' } })).status, 200);
  } finally {
    server.close();
  }
});
