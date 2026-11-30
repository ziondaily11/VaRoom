'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { RULES, createLimiter, createTokenReader, createRateLimits } = require('../lib/rateLimit');

// Rate limits (lib/rateLimit.js): a token bucket per rule and key, accounts
// known from their verified session token, and 429s with Retry-After.

const clock = (start = 1_000_000) => { let t = start; const now = () => t; now.add = (ms) => { t += ms; }; return now; };

test('a bucket: the full allowance at once, then one per windowMs / limit; check never counts', () => {
  const now = clock();
  const limiter = createLimiter(now);
  const rule = { name: 'r', limit: 3, windowMs: 60000 };
  assert.deepEqual([1, 2, 3].map(() => limiter.take(rule, 'k')), [0, 0, 0]);
  assert.equal(limiter.take(rule, 'k'), 20, 'one more in 20 seconds');
  assert.equal(limiter.take(rule, 'other'), 0, 'keys are separate');
  now.add(20000);
  assert.equal(limiter.check(rule, 'k'), 0);
  assert.equal(limiter.check(rule, 'k'), 0, 'checking does not use it up');
  assert.equal(limiter.take(rule, 'k'), 0);
  assert.equal(limiter.take(rule, 'k'), 20);
  now.add(120000);
  limiter.prune();
  assert.equal(limiter.size(), 0, 'idle keys are dropped');
});

test('one a minute is an exact cooldown', () => {
  const now = clock();
  const limiter = createLimiter(now);
  assert.equal(limiter.take(RULES.authEmail, 'a@b.co'), 0);
  now.add(59000);
  assert.equal(limiter.check(RULES.authEmail, 'a@b.co'), 1);
  now.add(1000);
  assert.equal(limiter.take(RULES.authEmail, 'a@b.co'), 0);
});

function signer() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'key-1', alg: 'ES256' };
  const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const sign = (payload, { kid = 'key-1', alg = 'ES256', key = privateKey } = {}) => {
    const body = `${part({ alg, kid, typ: 'JWT' })}.${part(payload)}`;
    return `${body}.${crypto.sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
  };
  let fetches = 0;
  const fetchImpl = async (url) => { fetches += 1; assert.equal(url, 'https://project.supabase.co/auth/v1/.well-known/jwks.json'); return { ok: true, json: async () => ({ keys: [jwk] }) }; };
  return { sign, fetchImpl, fetches: () => fetches };
}

test('a session token names its account only when Supabase signed it and it has not expired', async () => {
  const keys = signer();
  const now = clock(Date.now());
  const accountOf = createTokenReader({ supabaseUrl: 'https://project.supabase.co/', fetchImpl: keys.fetchImpl, now });
  const exp = Math.floor(now() / 1000) + 3600;
  assert.equal(await accountOf(keys.sign({ sub: 'user-1', exp })), 'user-1');
  assert.equal(await accountOf(keys.sign({ sub: 'user-1', exp: Math.floor(now() / 1000) - 1 })), null, 'expired');
  const forged = keys.sign({ sub: 'user-1', exp }, { key: crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey });
  assert.equal(await accountOf(forged), null, 'signed by someone else');
  assert.equal(await accountOf(keys.sign({ sub: 'user-1', exp }, { alg: 'HS256' })), null);
  assert.equal(await accountOf('not-a-token'), null);
  assert.equal(await accountOf(null), null);
  assert.equal(await accountOf(keys.sign({ sub: 'user-1', exp }, { kid: 'unknown' })), null);
  assert.equal(keys.fetches(), 1, 'an unknown key id does not fetch again within 5 minutes');
});

test('the /api limit: each signed-in account has its own allowance; visitors share their address', async () => {
  const keys = signer();
  const accountOf = createTokenReader({ supabaseUrl: 'https://project.supabase.co', fetchImpl: keys.fetchImpl });
  const limits = createRateLimits({ accountOf });
  const app = express();
  app.use('/api', limits.perRequester({ name: 'v', limit: 2, windowMs: 60000 }, { name: 'a', limit: 3, windowMs: 60000 }, (req) => req.path.startsWith('/photos/')));
  app.use('/api', (_req, res) => res.json({ ok: true }));
  const server = app.listen(0);
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const call = (pathname, token, ip = '41.90.1.1') => fetch(`http://127.0.0.1:${server.address().port}${pathname}`, {
    headers: { 'x-real-ip': ip, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  try {
    const statuses = async (n, ...args) => { const out = []; for (let i = 0; i < n; i += 1) out.push((await call(...args)).status); return out; };
    assert.deepEqual(await statuses(3, '/api/feed'), [200, 200, 429], 'visitors: 2 a minute per address');
    const refused = await call('/api/feed');
    assert.equal(refused.headers.get('retry-after'), '30');
    assert.deepEqual(await refused.json(), { error: 'Too many requests. Please wait 30 seconds and try again.', code: 'RATE_LIMITED' });
    assert.deepEqual(await statuses(4, '/api/feed', keys.sign({ sub: 'user-1', exp })), [200, 200, 200, 429], 'an account has its own allowance on the same address');
    assert.deepEqual(await statuses(3, '/api/feed', keys.sign({ sub: 'user-2', exp })), [200, 200, 200], 'and so does the next account');
    assert.deepEqual(await statuses(2, '/api/feed', null, '41.90.2.2'), [200, 200], 'another address');
    assert.deepEqual(await statuses(5, '/api/photos/x.jpg'), [200, 200, 200, 200, 200], 'photos are not counted');
  } finally {
    server.close();
  }
});

test('server.js: stricter limits where email is sent or records are created, and on the admin page', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  for (const line of [
    "app.post(['/api/auth/forgot-password', '/api/auth/sign-up', '/api/auth/resend-confirmation'], rateLimits.perAddress(RULES.authAddress));",
    "app.post(['/support/tickets', '/api/support/tickets'], rateLimits.perRequester(RULES.supportTicket));",
    "app.post(['/api/listing-reports', '/api/chat/reports', '/api/bookings/:bookingId/review'], rateLimits.perRequester(RULES.report));",
    "app.use('/admin', rateLimits.perAddress(RULES.adminAddress));",
    "app.post('/admin/login', rateLimits.perAddress(RULES.adminLogin));",
  ]) assert.ok(server.includes(line), line);
  // Before the routes they protect.
  assert.ok(server.indexOf("rateLimits.perAddress(RULES.adminAddress)") < server.indexOf("app.use('/admin', createAdminRoutes("));
  assert.ok(server.indexOf('rateLimits.perRequester(RULES.report)') < server.indexOf("app.use('/api', chatRoutes);"));
  assert.match(server, /emailWait\(RULES\.resetEmail, normalizedEmail\)/);
  assert.equal((server.match(/emailWait\(RULES\.authEmail, normalizedEmail\)/g) || []).length, 2, 'sign-up and resend');
  assert.deepEqual([RULES.apiAccount.limit, RULES.apiVisitor.limit, RULES.authAddress.limit, RULES.supportTicket.limit, RULES.report.limit, RULES.adminLogin.limit], [300, 120, 10, 5, 20, 20]);
});
