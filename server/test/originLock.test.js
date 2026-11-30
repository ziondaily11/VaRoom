'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { originLock } = require('../lib/originLock');

// The origin lock (lib/originLock.js): with VERCEL_ORIGIN_SECRET set, only
// requests carrying it (added by Vercel, client/proxy.ts) are answered, except
// the health check, photo redirects and the signed webhooks.

async function serve(secret) {
  const app = express();
  app.use(originLock(secret));
  app.use((req, res) => res.json({ reached: req.path }));
  const server = app.listen(0);
  const call = (method, url, headers = {}) => fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers });
  return { server, call };
}

test('without a secret set, the lock is off', async () => {
  const { server, call } = await serve(undefined);
  try {
    assert.equal((await call('GET', '/api/account-status')).status, 200);
  } finally { server.close(); }
});

test('with the secret set, only requests that came through Vercel are answered', async () => {
  const { server, call } = await serve('the-secret');
  try {
    const direct = await call('GET', '/api/account-status', { 'x-real-ip': '1.2.3.4' });
    assert.equal(direct.status, 403);
    assert.deepEqual(await direct.json(), { error: 'Open VaRoom at https://varoom.co.ke.', code: 'FORBIDDEN' });
    assert.equal((await call('POST', '/admin/login', { 'x-origin-secret': 'wrong' })).status, 403);
    assert.equal((await call('GET', '/support/tickets')).status, 403, 'every path, not only /api');
    assert.equal((await call('GET', '/api/account-status', { 'x-origin-secret': 'the-secret' })).status, 200);
    assert.equal((await call('POST', '/admin/login', { 'x-origin-secret': 'the-secret' })).status, 200);

    for (const [method, url] of [['GET', '/api/health'], ['GET', '/api/photos/listing-photos/x.jpg'], ['HEAD', '/api/photos/x.jpg'],
      ['POST', '/api/billing/paystack/webhook'], ['POST', '/api/support/inbound-email']]) {
      assert.equal((await call(method, url)).status, 200, `${method} ${url} stays open`);
    }
    assert.equal((await call('POST', '/api/photos/upload')).status, 403, 'only reading photos is open');
    assert.equal((await call('GET', '/api/healthz')).status, 403);
  } finally { server.close(); }
});

test('server.js applies the lock before everything else', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const lock = server.indexOf('app.use(originLock());');
  assert.ok(lock > 0);
  assert.ok(lock < server.indexOf("app.use('/api/billing/paystack/webhook'"));
  assert.ok(lock < server.indexOf('app.use(express.json('));
});
