const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

const root = path.join(__dirname, '..');
const dev = loadTs(path.join(root, 'lib', 'devStatus.ts'));
const mkt = loadTs(path.join(root, 'lib', 'marketplace', 'marketplace.ts'));
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');

const search = (over = {}) => ({ q: '', category: 'all', guests: '', path: [], ...over });

test('the chip says how long since the last change, and says nothing it cannot stand behind', () => {
  const now = new Date('2026-12-02T09:00:00Z');
  assert.equal(dev.sinceLabel('2026-12-02', now), 'today');
  assert.equal(dev.sinceLabel('2026-12-01', now), 'yesterday');
  assert.equal(dev.sinceLabel('2026-11-29', now), '3 days ago');
  assert.equal(dev.sinceLabel('2026-11-25', now), 'last week');
  assert.equal(dev.sinceLabel('2026-11-18', now), '2 weeks ago');

  // A date it cannot read, or one in the future, prints no clause at all
  // rather than something false: the point of the chip is that it is true.
  assert.equal(dev.sinceLabel('not a date', now), '');
  assert.equal(dev.sinceLabel('2026-12-09', now), '');
  assert.equal(dev.sinceLabel('', now), '');

  // The date in the file is a real one, so the chip means something.
  assert.match(dev.DEV_STATUS.updated, /^\d{4}-\d{2}-\d{2}$/);
  assert.notEqual(dev.sinceLabel(dev.DEV_STATUS.updated, new Date('2030-01-01')), '');
});

test('only an empty shelf says VaRoom is still being built, never a search that found nothing', () => {
  // A guest's own words matching nothing is not evidence that anything is
  // unfinished, so that one keeps the plain empty state.
  assert.equal(mkt.emptyMessage(search({ q: 'xyzzy' })).building, undefined);
  assert.equal(mkt.emptyMessage(search({ q: 'xyzzy', category: 'shop' })).building, undefined);

  // Nothing listed in the whole Marketplace, in a category, or down a trail
  // is something VaRoom is still filling in.
  assert.equal(mkt.emptyMessage(search()).building, true);
  assert.equal(mkt.emptyMessage(search({ category: 'shop' })).building, true);
  assert.equal(mkt.emptyMessage(search({ guests: '4' })).building, true);
  assert.equal(mkt.emptyMessage(search({ category: 'property', path: ['buy'] })).building, true);

  // The words themselves are unchanged by any of this.
  assert.equal(mkt.emptyMessage(search()).title, 'No places listed yet');
  assert.match(mkt.emptyMessage(search({ q: 'xyzzy' })).title, /No places found/);
});

test('the build state is Elie working, and one switch turns every one of them off', () => {
  const page = read('components', 'marketplace', 'MarketplacePage.tsx');
  // Shown only for the building cases, and never over a "nothing nearby" result.
  assert.match(page, /empty\.building && !near && isBuilding\(\)/);
  assert.match(page, /<BuildState title=\{empty\.title\} text=\{empty\.text\}>/);
  // The plain state is still there for every other case.
  assert.match(page, /<h2>\{empty\.title\}<\/h2><p>\{empty\.text\}<\/p>/);

  const component = read('components', 'BuildState.tsx');
  // Elie, already hopping and spinning, is the build signal: no new artwork.
  assert.match(component, /state="working"/);
  assert.match(component, /from '\.\/ElieIcon'/);
  assert.ok(!/hard.?hat/i.test(component), 'no drawn hat over a canvas that hops and spins');
  // It must not read as a loading skeleton: the outline is drawn in dashes.
  assert.match(component, /stroke-dasharray/);
  assert.match(component, /prefers-reduced-motion/);

  // One flag, in one file, turns the treatment off everywhere at launch.
  assert.equal(typeof dev.DEV_STATUS.building, 'boolean');
  assert.match(component, /export const isBuilding = \(\): boolean => DEV_STATUS\.building;/);
  const users = ['components/marketplace/MarketplacePage.tsx'];
  users.forEach((file) => assert.match(read(...file.split('/')), /isBuilding\(\)/, `${file} honours the switch`));
});

test('the build state never appears where it would frighten someone', () => {
  // Not beside real money or a host's own listings, and never a page banner.
  const forbidden = ['pages/transactions.tsx', 'pages/pricing.tsx', 'pages/host-home.tsx', 'pages/_app.js', 'pages/_app.tsx'];
  forbidden.forEach((file) => {
    const full = path.join(root, ...file.split('/'));
    if (!fs.existsSync(full)) return;
    assert.ok(!/BuildState/.test(fs.readFileSync(full, 'utf8')), `${file} must not carry the build state`);
  });
});
