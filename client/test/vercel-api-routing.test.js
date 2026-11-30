const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToRegexp } = require('next/dist/compiled/path-to-regexp');
const { loadTs } = require('./helpers/loadTs');

// proxy.ts forwards the Express API to Render with the origin secret
// (server/lib/originLock.js). Every dynamic API route of this app must be
// left out of its matcher, or it is never reached: /api/news/<id> went to
// Render (slow, failing while Render woke up) and /api/calendar/<secret>.ics
// was a 404. Photo redirects keep the vercel.json rewrite (Vercel's CDN
// caches them); the /admin dashboard page is not the API.
const root = path.join(__dirname, '..');
const SAMPLE_PATHS = {
  'news/[id]': '/api/news/f7f03663-0b33-4a42-891a-2944bd9091fa',
  'calendar/[token]': `/api/calendar/${'0123456789abcdef'.repeat(4)}.ics`,
};

function dynamicApiRoutes(dir = path.join(root, 'pages', 'api'), prefix = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const name = prefix + entry.name;
    if (entry.isDirectory()) return dynamicApiRoutes(path.join(dir, entry.name), `${name}/`);
    return name.includes('[') ? [name.replace(/\.(t|j)sx?$/, '')] : [];
  });
}

function loadProxy(env = {}) {
  const calls = [];
  const NextResponse = {
    next: () => ({ kind: 'next' }),
    rewrite: (url, init) => { calls.push({ url: String(url), headers: init.request.headers }); return { kind: 'rewrite' }; },
  };
  const mod = loadTs(path.join(root, 'proxy.ts'), { mocks: { 'next/server': { NextResponse } }, globals: { process: { env } } });
  return { mod, calls };
}

const { mod: proxyModule } = loadProxy();
const forwards = (url) => proxyModule.config.matcher.some((source) => pathToRegexp(source, [], {}).test(url));

test('every dynamic API route is served by this app, not forwarded to Render', () => {
  for (const route of dynamicApiRoutes()) {
    const sample = SAMPLE_PATHS[route];
    assert.ok(sample, `add a sample path for pages/api/${route} and leave it out of the proxy.ts matcher`);
    assert.equal(forwards(sample), false, `${sample} must reach pages/api/${route}`);
  }
  assert.equal(forwards('/api/news'), false);
  assert.equal(forwards('/api/news/latest'), false);
});

test('the Express API and admin API are forwarded; photos keep the cached rewrite; the dashboard page stays', () => {
  for (const url of ['/api/account-status', '/api/calendar/feeds/42/sync', '/api/listings/abc', '/api/newsletter', '/api/photos/upload-init', '/api/photos/upload-complete', '/admin/session', '/admin/support/tickets/1']) {
    assert.equal(forwards(url), true, url);
  }
  assert.equal(forwards('/admin'), false, 'the dashboard page');
  assert.equal(forwards('/api/photos/x.jpg'), false);
  const rewrites = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8')).rewrites;
  assert.deepEqual(rewrites, [{ source: '/api/photos/:path((?!upload-).*)', destination: 'https://server-4jlx.onrender.com/api/photos/:path*' }]);
  const photoRewrite = (url) => pathToRegexp(rewrites[0].source, [], {}).test(url);
  assert.equal(photoRewrite('/api/photos/listing-photos/x.jpg'), true);
  assert.equal(photoRewrite('/api/photos/upload-init'), false, 'uploads go through the proxy, with the secret');
  assert.equal(proxyModule.API_ORIGIN, 'https://server-4jlx.onrender.com');
});

test('on Vercel the request is forwarded with the origin secret, replacing any the visitor sent', () => {
  const request = (headers = {}) => ({ headers: new Headers(headers), nextUrl: { pathname: '/api/listings/1', search: '?a=1' } });
  const { mod, calls } = loadProxy({ VERCEL: '1', VERCEL_ORIGIN_SECRET: 'the-secret' });
  assert.deepEqual(mod.proxy(request({ 'x-origin-secret': 'fake', 'x-real-ip': '41.90.1.1' })), { kind: 'rewrite' });
  assert.equal(calls[0].url, 'https://server-4jlx.onrender.com/api/listings/1?a=1');
  assert.equal(calls[0].headers.get('x-origin-secret'), 'the-secret');
  assert.equal(calls[0].headers.get('x-real-ip'), '41.90.1.1');

  const withoutSecret = loadProxy({ VERCEL: '1' });
  withoutSecret.mod.proxy(request({ 'x-origin-secret': 'fake' }));
  assert.equal(withoutSecret.calls[0].headers.get('x-origin-secret'), null, 'a visitor can never supply it');

  assert.deepEqual(loadProxy({}).mod.proxy(request()), { kind: 'next' }, 'off Vercel nothing is forwarded');
});
