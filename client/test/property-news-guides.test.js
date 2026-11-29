const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { loadTs } = require('./helpers/loadTs');

const root = path.join(__dirname, '..');
const guides = loadTs(path.join(root, 'lib', 'propertyNews', 'guides.ts'));
const { GUIDE_BODIES } = loadTs(path.join(root, 'lib', 'propertyNews', 'guideArticles.ts'));
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');

// Pixel size of a WebP file from its header (lossy "VP8 " or extended "VP8X").
function webpSize(file) {
  const b = fs.readFileSync(file);
  assert.equal(b.toString('ascii', 0, 4), 'RIFF', file);
  assert.equal(b.toString('ascii', 8, 12), 'WEBP', file);
  const chunk = b.toString('ascii', 12, 16);
  if (chunk === 'VP8X') return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
  if (chunk === 'VP8 ') return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  if (chunk === 'VP8L') {
    const bits = b.readUInt32LE(21);
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
  }
  throw new Error(`${file}: unknown WebP chunk ${chunk}`);
}

test('the four VaRoom Guides: unique slugs, a full article each, and an honest disclaimer', () => {
  assert.deepEqual(guides.GUIDES.map((g) => g.slug), ['spot-rental-scams', 'host-playbook', 'buying-land-due-diligence', 'tenant-landlord-rights']);
  assert.deepEqual(Object.keys(GUIDE_BODIES).sort(), guides.GUIDES.map((g) => g.slug).sort());
  for (const guide of guides.GUIDES) {
    assert.equal(guides.findGuide(guide.slug), guide);
    assert.equal(guides.guideHref(guide.slug), `/property-news/guides/${guide.slug}`);
    for (const field of ['title', 'kicker', 'summary', 'audience']) assert.ok(guide[field].trim(), `${guide.slug} ${field}`);
    assert.match(guide.reviewed, /^\d{4}-\d{2}-\d{2}$/);
    const body = GUIDE_BODIES[guide.slug].trim();
    assert.ok(body.split(/\s+/).length >= 900, `${guide.slug} is a full article`);
    assert.ok((body.match(/^## /gm) || []).length >= 4, `${guide.slug} has sections`);
    assert.match(body.split('\n').pop(), /not legal(, tax or financial)? advice/, `${guide.slug} ends with its disclaimer`);
  }
  assert.equal(guides.findGuide('nope'), undefined);
});

test('guides stay evergreen: no amounts, rates or dated figures in the text', () => {
  for (const [slug, body] of Object.entries(GUIDE_BODIES)) {
    assert.doesNotMatch(body, /\b(KES|Ksh|Kshs|shillings? \d)|\d+\s*%|\b20\d\d\b/i, slug);
  }
});

test('every guide photo is a small WebP in public/assets/guides with its true size, alt text and credit', () => {
  for (const guide of guides.GUIDES) {
    for (const [role, photo] of [['hero', guide.hero], ['support', guide.support]]) {
      assert.equal(photo.src, `/assets/guides/${guide.slug}-${role}.webp`);
      const file = path.join(root, 'public', photo.src);
      assert.ok(fs.existsSync(file), `${photo.src} exists`);
      assert.ok(fs.statSync(file).size < 250 * 1024, `${photo.src} stays under 250 KB`);
      assert.deepEqual(webpSize(file), { width: photo.width, height: photo.height }, photo.src);
      for (const field of ['alt', 'caption', 'credit']) assert.ok(photo[field].trim(), `${photo.src} ${field}`);
      assert.match(photo.credit, /\/ (Unsplash|Pexels)$/, `${photo.src} credits its photographer and library`);
    }
  }
});

test('reading time and the reviewed date', () => {
  assert.equal(guides.readingMinutes('word '.repeat(200)), 1);
  assert.equal(guides.readingMinutes('word '.repeat(201)), 2);
  assert.equal(guides.formatReviewed('2026-11-29'), 'November 2026');
});

test('the guides row renders a card per guide, linking to its page', () => {
  const Link = ({ href, children, ...rest }) => React.createElement('a', { href, ...rest }, children);
  const { default: GuideShelf } = loadTs(path.join(root, 'components', 'propertyNews', 'GuideShelf.tsx'), { mocks: { 'next/link': { __esModule: true, default: Link } } });
  const html = renderToStaticMarkup(React.createElement(GuideShelf));
  assert.match(html, /VaRoom Guides/);
  assert.equal((html.match(/class="guide-card"/g) || []).length, 4);
  for (const guide of guides.GUIDES) assert.ok(html.includes(`href="/property-news/guides/${guide.slug}"`), guide.slug);
  assert.equal(renderToStaticMarkup(React.createElement(GuideShelf, { guides: [] })), '');
});

test('guides are on the front page in every state, and each guide page is built at deploy', () => {
  const front = read('pages', 'property-news.tsx');
  assert.equal((front.match(/<GuideShelf onOpen=\{handleArticleClick\} \/>/g) || []).length, 3, 'loaded, error and empty front pages');
  const page = read('pages', 'property-news', 'guides', '[slug].tsx');
  assert.match(page, /export const getStaticPaths/);
  assert.match(page, /fallback: false/);
  assert.match(page, /export const getStaticProps/);
  // Search engines find each guide.
  const sitemap = read('public', 'sitemap.xml');
  for (const guide of guides.GUIDES) assert.ok(sitemap.includes(`<loc>https://varoom.co.ke${guides.guideHref(guide.slug)}</loc>`), guide.slug);
  // The article text is read at build time only; the front page never imports it.
  assert.doesNotMatch(front, /from '[^']*guideArticles'/);
  assert.doesNotMatch(read('components', 'propertyNews', 'GuideShelf.tsx'), /from '[^']*guideArticles'/);
  assert.doesNotMatch(read('lib', 'propertyNews', 'guides.ts'), /from '[^']*guideArticles'/);
});
