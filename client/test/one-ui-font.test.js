const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const clientRoot = path.resolve(__dirname, '..');

/**
 * VaRoom draws every in-app page in one UI typeface. It used to be defined in
 * eleven places at once, each page with a different stack, so the font changed
 * as you navigated: the home pages rendered in Segoe UI while Marketplace,
 * Bookings, Settings and Profile rendered in Arial and Support in Inter. These
 * tests keep that from coming back.
 */

/** Files allowed their own typeface, and why. */
const EXEMPT = [
  'styles/landing.module.css',            // deleted; guarded below
  'components/propertyNews/',             // the editorial faces (Fraunces, Newsreader, Inter)
  'components/legal/legalStyles.ts',      // the legal documents' Georgia body
  'pages/index.tsx',                      // the landing page's self-hosted next/font faces
  'components/landing/',
  'styles/admin.css',                     // the admin brand mark
];

function sourceFiles() {
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(path.join(clientRoot, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '.next') continue;
        walk(rel);
      } else if (/\.(tsx?|jsx?|css)$/.test(entry.name)) {
        out.push(rel);
      }
    }
  };
  ['pages', 'components', 'lib', 'styles'].forEach(walk);
  return out.filter((rel) => !EXEMPT.some((prefix) => rel.startsWith(prefix)));
}

const read = (rel) => fs.readFileSync(path.join(clientRoot, rel), 'utf8');

test('the UI typeface is defined once, in the global :root', () => {
  const app = read('pages/_app.tsx');
  assert.match(app, /--font-body: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;/,
    'the one UI stack belongs in :root in _app.tsx');
  assert.match(app, /--font-display: var\(--font-body\);/, '--font-display follows the body face');
  assert.match(app, /--font-brand: 'Fraunces', Georgia, serif;/, '--font-brand is the brand face');
  assert.doesNotMatch(app, /Plus Jakarta Sans/,
    "Plus Jakarta Sans is downloaded by nothing, so naming it first made every page fall back silently");
});

test('no page or component redefines the UI typeface tokens', () => {
  const offenders = sourceFiles()
    .filter((rel) => /--font-(body|display)\s*:/.test(read(rel)))
    .filter((rel) => rel !== 'pages/_app.tsx');
  assert.deepEqual(offenders, [],
    'these redefine --font-body/--font-display, so their pages drift from the rest of the app');
});

test('no page or component hardcodes a body font stack', () => {
  // A stack naming a face the app does not download, or one of the system
  // aliases, means that page renders in something of its own.
  const banned = /font(-family)?\s*:[^;'"`]*(-apple-system|BlinkMacSystemFont|Helvetica Neue|Plus Jakarta Sans|Segoe UI)/;
  const offenders = sourceFiles().filter((rel) => banned.test(read(rel)));
  assert.deepEqual(offenders, [], 'these should use var(--font-body)');
});

test('Inter is not named outside Property News', () => {
  // Only Property News downloads Inter; naming it elsewhere rendered that text
  // in Inter on the pages that happened to load it and in Segoe UI on the rest.
  const offenders = sourceFiles().filter((rel) => /font[^;]*\bInter\b/.test(read(rel)));
  assert.deepEqual(offenders, [], 'these should use var(--font-body)');
});

test('the dead Plus Jakarta Sans stylesheet is gone', () => {
  assert.equal(fs.existsSync(path.join(clientRoot, 'styles', 'landing.module.css')), false,
    'styles/landing.module.css was imported by nothing and was the only thing naming Plus Jakarta Sans');
});

test('every page loads the brand face through the shared BrandFont component', () => {
  // One href under one set of <Head> keys, so Next.js keeps the stylesheet in
  // place across a client-side navigation instead of removing the old page's
  // and adding the new one's, which repainted the logo in the fallback serif.
  const brandFont = read('components/BrandFont.tsx');
  assert.match(brandFont, /key="brand-font"/);
  assert.match(brandFont, /BRAND_FONT_HREF/);

  const offenders = sourceFiles()
    .filter((rel) => rel !== 'lib/brandFont.ts' && rel !== 'components/BrandFont.tsx')
    .filter((rel) => /fonts\.googleapis\.com/.test(read(rel)));
  assert.deepEqual(offenders, [], 'these request fonts themselves instead of rendering <BrandFont />');
});

test('the pages that show the logo outside the app shell render BrandFont', () => {
  for (const rel of ['pages/pricing.tsx', 'pages/map.tsx', 'pages/support.tsx', 'pages/onboarding.tsx',
    'pages/admin.tsx', 'pages/auth-callback.tsx', 'components/shell/AppShell.tsx']) {
    assert.match(read(rel), /<BrandFont \/>/, `${rel} draws the brand face, so it must load it`);
  }
});
