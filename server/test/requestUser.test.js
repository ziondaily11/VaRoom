'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createClient } = require('@supabase/supabase-js');
const { bearerToken, tokenUser, accountUser } = require('../lib/requestUser');

// A project key like Supabase's (ES256), and tokens signed with it.
const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const KID = 'test-key';
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: KID, alg: 'ES256', use: 'sig' };
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
function sign(claims, { kid = KID, key = privateKey } = {}) {
  const head = `${b64({ alg: 'ES256', typ: 'JWT', kid })}.${b64(claims)}`;
  return `${head}.${crypto.sign('sha256', Buffer.from(head), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}
const now = () => Math.floor(Date.now() / 1000);
const CLAIMS = { sub: 'u1', role: 'authenticated', aud: 'authenticated', email: 'z@example.com', user_metadata: { full_name: 'Z' }, app_metadata: { providers: ['google'] }, exp: now() + 3600 };

// The real Supabase client; only the network is faked, and every call is recorded.
function project() {
  const calls = [];
  const fetch = async (url) => {
    calls.push(String(url));
    if (String(url).endsWith('/.well-known/jwks.json')) return new Response(JSON.stringify({ keys: [jwk] }), { status: 200, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify({ msg: 'Invalid token' }), { status: 401, headers: { 'content-type': 'application/json' } });
  };
  const admin = createClient('https://project.supabase.co', 'service-role-key', { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch } });
  return { admin, calls };
}

test('the token is read from Authorization: Bearer only', () => {
  assert.equal(bearerToken({ headers: { authorization: 'Bearer abc' } }), 'abc');
  for (const authorization of [undefined, '', 'Basic abc', 'bearer abc']) assert.equal(bearerToken({ headers: { authorization } }), null, String(authorization));
  assert.equal(bearerToken(undefined), null);
});

test('a signed-in token is checked on the server: the signing key is fetched once, Supabase is not asked per request', async () => {
  const { admin, calls } = project();
  const token = sign(CLAIMS);
  const expected = { id: 'u1', email: 'z@example.com', phone: '', user_metadata: { full_name: 'Z' }, app_metadata: { providers: ['google'] } };
  assert.deepEqual(await tokenUser(token, admin), expected);
  assert.deepEqual(await tokenUser(token, admin), expected);
  assert.deepEqual(await tokenUser(sign({ ...CLAIMS, sub: 'u2' }), admin).then((u) => u.id), 'u2');
  assert.deepEqual(calls, ['https://project.supabase.co/auth/v1/.well-known/jwks.json'], 'one key fetch, no /user calls');
});

test('forged, altered, expired and non-user tokens are refused', async () => {
  const { admin } = project();
  const stranger = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
  const good = sign(CLAIMS);
  const [head, , signature] = good.split('.');
  const refused = {
    'signed with another key': sign(CLAIMS, { key: stranger }),
    'claims changed after signing': `${head}.${b64({ ...CLAIMS, sub: 'someone-else' })}.${signature}`,
    expired: sign({ ...CLAIMS, exp: now() - 10 }),
    'the anon key': sign({ ...CLAIMS, role: 'anon', sub: undefined }),
    'the service role': sign({ ...CLAIMS, role: 'service_role' }),
    'no user id': sign({ ...CLAIMS, sub: undefined }),
    'not a token': 'good',
    'unknown key id (asks Supabase, which refuses)': sign(CLAIMS, { kid: 'other' }),
    'no token': null,
  };
  for (const [name, token] of Object.entries(refused)) assert.equal(await tokenUser(token, admin), null, name);
});

test('the full check asks Supabase and refuses what it refuses', async () => {
  const user = { id: 'u1', email: 'z@example.com' };
  const admin = { auth: { getUser: async (token) => (token === 'live' ? { data: { user }, error: null } : { data: { user: null }, error: { message: 'Session not found' } }) } };
  assert.equal(await accountUser('live', admin), user);
  assert.equal(await accountUser('signed-out', admin), null);
  assert.equal(await accountUser(null, admin), null);
  assert.equal(await accountUser('x', { auth: { getUser: async () => { throw new Error('network'); } } }), null);
});

test('money, identity and account routes keep the full check; everyday routes use the token check', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  for (const file of ['routes/billingRoutes.js', 'routes/vcoinRoutes.js', 'routes/accountRoutes.js', 'routes/accountGroupRoutes.js', 'routes/hostVerificationRoutes.js']) {
    assert.match(read(file), /accountUser\(/, file);
    assert.doesNotMatch(read(file), /tokenUser\(/, file);
  }
  assert.match(read('server.js'), /async function getAuthenticatedUser\(req\) \{\n?\r?\n?\s*return accountUser\(bearerToken\(req\)\);/, 'Google verification');
  for (const file of ['routes/chatRoutes.js', 'routes/chatAttachmentRoutes.js', 'routes/listingRoutes.js', 'routes/photoRoutes.js', 'routes/videoRoutes.js', 'routes/profileRoutes.js', 'routes/reviewRoutes.js', 'routes/bookingRoutes.js', 'routes/calendarSyncRoutes.js', 'routes/elieHostRoutes.js', 'routes/hotelReservationRoutes.js', 'routes/listingDocumentRoutes.js']) {
    assert.match(read(file), /tokenUser\(/, file);
    assert.doesNotMatch(read(file), /auth\.getUser\(/, file);
  }
});
