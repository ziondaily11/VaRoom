'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'http://localhost:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test';
process.env.ADMIN_SESSION_SECRET = 'admin-invite-test-secret';
process.env.PUBLIC_BASE_URL = 'https://varoom.co.ke';

// The mailer is stubbed before adminRoutes loads, so the invite email is
// captured instead of sent.
const letters = [];
const emailModule = require.resolve(path.join(__dirname, '..', 'lib', 'email'));
require.cache[emailModule] = {
  id: emailModule,
  filename: emailModule,
  loaded: true,
  exports: {
    SECURITY_EMAIL_FROM: 'VaRoom <otp@varoom.co.ke>',
    sendEmail: async (message) => { letters.push(message); return { id: `resend-${letters.length}` }; },
    fetchReceivedEmail: async () => ({}),
  },
};

const { createAdminRoutes, hashPassword } = require('../routes/adminRoutes');
const { fakeSupabase } = require('./helpers/fakeSupabase');

// Inviting an admin: the emailed link sets a password. The invite token must
// never also BE the password - it used to be hashed into password_hash, so the
// link in the invite email signed in on its own, with no forced change and
// outliving invite_expires_at (which only gates /admin/set-password).
//
// Passwords are scrypt-hashed, which is deliberately slow, so one server and
// one signed-in super admin are shared by the whole file and every password
// call below is one the behaviour actually needs.

const HOUR = 3600 * 1000;
let shared = null;

async function fixture() {
  if (shared) return shared;
  const db = fakeSupabase({
    admins: [{
      id: 'A1', name: 'Zion', email: 'zion@varoom.co.ke', role: 'super_admin',
      password_hash: await hashPassword('owner-password-1'),
      password_set_at: new Date(Date.now() - 48 * HOUR).toISOString(), must_change_password: false,
    }],
  });
  const app = express();
  app.use(express.json());
  app.use('/admin', createAdminRoutes(db));
  const server = app.listen(0);
  // A fetch Response body can only be read once, so each call returns the
  // status, the parsed body and the cookie together.
  const call = async (method, route, { cookie, body } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/admin${route}`, {
      method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body && JSON.stringify(body),
    });
    const text = await response.text();
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { /* an HTML page or an empty body */ }
    return { status: response.status, text, body: parsed, setCookie: response.headers.get('set-cookie') };
  };
  const signIn = await call('POST', '/login', { body: { email: 'zion@varoom.co.ke', password: 'owner-password-1' } });
  assert.equal(signIn.status, 200, signIn.text);
  shared = { db, server, call, cookie: signIn.setCookie.split(';')[0] };
  return shared;
}

after(() => { if (shared) shared.server.close(); });

/** Invites an admin and returns the token from the link in their email. */
async function invite(call, cookie, email) {
  const response = await call('POST', '/admins', { cookie, body: { name: 'Ada', email, role: 'support' } });
  assert.equal(response.status, 201, response.text);
  const link = /\/admin\/set-password\?token=([a-f0-9]+)/.exec(letters[letters.length - 1].html);
  assert.ok(link, 'the invite email carries a set-password link');
  return link[1];
}

test('the invite token cannot sign in, but still sets a password once', async () => {
  const { db, call, cookie } = await fixture();
  const token = await invite(call, cookie, 'ada@varoom.co.ke');
  const invited = () => db.tables.admins.find((row) => row.email === 'ada@varoom.co.ke');
  assert.ok(invited().invite_token_hash, 'the invite is recorded as a hash');
  assert.ok(invited().invite_expires_at, 'and it expires');
  // Stored, but a hash of something nobody has: unusable rather than absent,
  // so the sign-in path has no special case.
  assert.match(invited().password_hash, /^[0-9a-f]{32}:[0-9a-f]{128}$/);

  const withToken = await call('POST', '/login', { body: { email: 'ada@varoom.co.ke', password: token } });
  assert.equal(withToken.status, 401, 'the emailed link is not a password');
  assert.equal(withToken.setCookie, null, 'and no session is issued');

  // The invite itself still works, and is spent by using it.
  const set = await call('POST', '/set-password', { body: { token, password: 'her-own-password-1' } });
  assert.equal(set.status, 200, set.text);
  assert.equal(invited().invite_token_hash, null, 'the invite is spent');
  assert.equal(invited().invite_expires_at, null);
  assert.equal((await call('POST', '/set-password', { body: { token, password: 'another-password-1' } })).status, 400, 'and cannot be used twice');

  const ok = await call('POST', '/login', { body: { email: 'ada@varoom.co.ke', password: 'her-own-password-1' } });
  assert.equal(ok.status, 200, ok.text);
  assert.ok(ok.setCookie, 'a session is issued');
  assert.deepEqual([ok.body.admin.role, ok.body.admin.must_change_password], ['support', false], 'nothing more to do before working');
});

test('an invite that is never used leaves no way in, until a super admin gives a temporary password', async () => {
  const { db, call, cookie } = await fixture();
  await invite(call, cookie, 'sam@varoom.co.ke');
  const invited = db.tables.admins.find((row) => row.email === 'sam@varoom.co.ke');
  assert.equal(invited.must_change_password, undefined, 'the invite path sets its own password, so nothing is forced');

  const temporary = await call('POST', `/admins/${invited.id}/temporary-password`, { cookie, body: { reason: 'The invite expired' } });
  assert.equal(temporary.status, 200, temporary.text);
  const { password, expiresAt } = temporary.body;
  assert.ok(password && expiresAt, 'shown once to the super admin');

  const recovered = await call('POST', '/login', { body: { email: 'sam@varoom.co.ke', password } });
  assert.equal(recovered.status, 200, recovered.text);
  assert.equal(recovered.body.admin.must_change_password, true, 'and that one must be replaced at once');
});

test('the invite token is never hashed into the password column', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'routes', 'adminRoutes.js'), 'utf8');
  assert.doesNotMatch(source, /hashPassword\(inviteToken\)/, 'that made the emailed link a permanent password');
  assert.match(source, /password_hash: unusablePassword/);
});
