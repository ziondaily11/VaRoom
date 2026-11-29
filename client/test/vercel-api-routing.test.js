const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToRegexp } = require('next/dist/compiled/path-to-regexp');

// vercel.json's /api catch-all proxies to the Express server on Render. On
// Vercel it is checked before dynamic routes (pages/api/**/[param].ts), so a
// dynamic route it matches is never reached: /api/news/<id> went to Render
// (slow, and failing while Render woke up) and /api/calendar/<secret>.ics
// was a 404. Every dynamic API route must be excluded from the catch-all.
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

const rewrites = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8')).rewrites;
const catchAll = rewrites.find((rule) => rule.source.startsWith('/api/:path'));
const sendsToRender = (url) => pathToRegexp(catchAll.source, [], {}).test(url);

test('every dynamic API route is served by Vercel, not the Render catch-all', () => {
  for (const route of dynamicApiRoutes()) {
    const sample = SAMPLE_PATHS[route];
    assert.ok(sample, `add a sample path for pages/api/${route} and exclude it from the vercel.json /api catch-all`);
    assert.equal(sendsToRender(sample), false, `${sample} must reach pages/api/${route}`);
  }
});

test('the catch-all still sends the Express API to Render', () => {
  for (const url of ['/api/account-status', '/api/calendar/feeds/42/sync', '/api/newsletter', '/api/notifications/a/b', '/api/photos/x.jpg']) {
    assert.equal(sendsToRender(url), true, url);
  }
  assert.equal(catchAll.destination, 'https://server-4jlx.onrender.com/api/:path*');
});
