const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

const root = path.join(__dirname, '..');
const links = loadTs(path.join(root, 'lib', 'propertyNews', 'newsLinks.ts'));
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');
const ID = 'cfa7e8fd-bf8d-4546-8cc7-4c83ac6506de';

test('a story address is its short id and headline words', () => {
  assert.equal(
    links.newsHref({ id: ID, title: "Appeal court declines to halt sale of KANU's Nanyuki commercial property" }),
    '/property-news/cfa7e8fd-appeal-court-declines-to-halt-sale-of-kanus-nanyuki',
  );
  assert.equal(links.newsHref({ id: ID, title: '' }), '/property-news/cfa7e8fd');
  assert.equal(links.newsHref({ id: ID.toUpperCase(), title: 'Café — Sh4.4bn!' }), '/property-news/cfa7e8fd-cafe-sh4-4bn');
  // Long headlines stop at a whole word, within 60 characters.
  const slug = links.slugifyTitle('word '.repeat(40));
  assert.ok(slug.length <= 60 && !slug.endsWith('-') && slug.split('-').every((w) => w === 'word'));
});

test('story links are read back, old whole-id links included; anything else is not a story', () => {
  assert.deepEqual({ ...links.parseNewsRef('cfa7e8fd-appeal-court') }, { shortId: 'cfa7e8fd', slug: 'appeal-court', fullId: null });
  assert.deepEqual({ ...links.parseNewsRef('cfa7e8fd') }, { shortId: 'cfa7e8fd', slug: '', fullId: null });
  assert.deepEqual({ ...links.parseNewsRef(ID.toUpperCase()) }, { shortId: 'cfa7e8fd', slug: '', fullId: ID });
  const href = links.newsHref({ id: ID, title: 'Nairobi land rates' });
  assert.equal(links.parseNewsRef(href.split('/').pop()).slug, 'nairobi-land-rates');
  for (const bad of ['guides', 'cfa7e8f', 'zzzzzzzz-x', 'cfa7e8fd_x', '', [ID], undefined]) assert.equal(links.parseNewsRef(bad), null, String(bad));
});

test('stories are built on the server with share previews, and old links redirect', () => {
  const page = read('pages', 'property-news', '[story].tsx');
  assert.match(page, /fallback: 'blocking'/);
  assert.match(page, /revalidate: 300/);
  assert.match(page, /export default PropertyNewsPage;/, 'the same component as the front page keeps its state');
  const frame = read('components', 'propertyNews', 'NewsFrame.tsx');
  for (const tag of ['og:title', 'og:description', 'og:image', 'og:url', 'twitter:card']) assert.ok(frame.includes(tag), tag);
  assert.match(frame, /rel="canonical"/);
  const news = read('pages', 'property-news.tsx');
  assert.match(news, /path: newsHref\(detailItem\), image: detailItem\.image_url \|\| FRONT_PAGE_IMAGE/);
  assert.match(news, /router\.replace\(href, undefined, \{ shallow: true, scroll: false \}\)/);
  assert.match(read('pages', 'property-news', 'guides', '[slug].tsx'), /image: `\/assets\/guides\/\$\{slug\}-share\.jpg`/);
  for (const slug of ['spot-rental-scams', 'host-playbook', 'buying-land-due-diligence', 'tenant-landlord-rights']) {
    assert.ok(fs.existsSync(path.join(root, 'public', 'assets', 'guides', `${slug}-share.jpg`)), slug);
  }
  const config = require(path.join(root, 'next.config.js'));
  return config.redirects().then((redirects) => {
    const old = redirects.find((r) => r.source === '/property-news');
    assert.equal(old.destination, '/property-news/:id');
    assert.ok(new RegExp(`^${old.has[0].value}$`).test(ID));
  });
});

test('every story link in the app uses the short address', () => {
  for (const file of [['pages', 'property-news.tsx'], ['pages', 'client-home.tsx'], ['components', 'hostHome', 'HostRail.tsx'], ['pages', 'property-news', 'guides', '[slug].tsx']]) {
    const source = read(...file);
    assert.doesNotMatch(source, /property-news\?id=/, file.join('/'));
    assert.match(source, /newsHref\(/, file.join('/'));
  }
});
