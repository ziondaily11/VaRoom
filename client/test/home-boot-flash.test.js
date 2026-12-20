const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

// Opening a home page in a fresh tab (and every Google sign-in, which never
// primes the per-tab profile cache) left AuthProvider with only the cached
// identity in localStorage. That stub carried `onboarding_completed: null`,
// which Host Home read as "not onboarded" and answered with a redirect to
// /onboarding -- a forced-light route. So a dark-mode host saw dark, then
// white, then onboarding for a moment, then dark again. These tests hold the
// rule that fixed it: what the stub has not read is unknown, never false.

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');
const { profileLoaded, needsOnboarding } = loadTs(path.join(root, 'lib', 'types', 'profile.ts'));

test('a cached stub is not evidence: unread fields never answer for the row', () => {
  assert.equal(profileLoaded(null), false, 'no profile yet');
  assert.equal(profileLoaded(undefined), false);
  assert.equal(profileLoaded({ partial: true }), false, 'the cached stub');
  assert.equal(profileLoaded({ id: 'u1' }), true, 'a row that has been read');

  assert.equal(needsOnboarding(null), false, 'nobody is sent to onboarding before the row arrives');
  assert.equal(needsOnboarding({ partial: true, onboarding_completed: null }), false, 'the stub never knows this');
  assert.equal(needsOnboarding({ onboarding_completed: null }), true, 'a read row: null means unfinished');
  assert.equal(needsOnboarding({ onboarding_completed: false }), true);
  assert.equal(needsOnboarding({ onboarding_completed: true }), false);
});

test('the cached identity AuthProvider shows marks itself partial', () => {
  const provider = read('lib', 'auth', 'AuthProvider.tsx');
  assert.match(provider, /function readLegacyCachedProfile/);
  assert.match(provider, /verified: null,\s*(?:\/\/[^\n]*\n\s*)*partial: true,/, 'the stub says it is one');
  assert.match(provider, /const cached = store\.peek\(user\.id\) \|\| readLegacyCachedProfile\(user\.id\);/);
  assert.match(read('lib', 'types', 'profile.ts'), /partial\?: true;/);
});

test('Host Home waits for the row before sending a host to onboarding', () => {
  const page = read('pages', 'host-home.tsx');
  assert.match(page, /import \{ needsOnboarding \} from '\.\.\/lib\/types\/profile';/);
  assert.match(page, /else if \(needsOnboarding\(profile\)\) void router\.replace\('\/onboarding'\);/);
  assert.doesNotMatch(page, /!profile\.onboarding_completed\) void router\.replace/, 'no redirect on an unread field');
  assert.match(page, /if \(profile\.role === 'client'\) void router\.replace\('\/client-home'\);/, 'the role is on the stub, so it still decides');
});

test('/onboarding forces light, which is why guessing at it flashed both modes', () => {
  const theme = loadTs(path.join(root, 'lib', 'theme.ts'));
  assert.ok(theme.FORCED_LIGHT_ROUTES.includes('/onboarding'), '/onboarding has no dark mode');
  assert.equal(theme.resolveTheme('/onboarding', 'dark', true), 'light');
  assert.equal(theme.resolveTheme('/host-home', 'dark', false), 'dark');
  // Every page that can be reached on a guess must guess no more.
  for (const page of ['host-home.tsx', 'marketplace.tsx', 'onboarding.tsx']) {
    assert.match(read('pages', page), /profileLoaded|needsOnboarding/, page);
  }
});

test('the landing page keeps one copy of the theme rules', () => {
  const page = read('pages', 'index.tsx');
  assert.doesNotMatch(page, /setAttribute\('data-theme'/, 'lib/theme.ts decides, through _document and _app');
  assert.doesNotMatch(page, /varoom_theme/, 'and reads the saved choice in one place');
  const theme = loadTs(path.join(root, 'lib', 'theme.ts'));
  assert.equal(theme.resolveTheme('/', 'dark', true), 'light', 'the landing page is still always light');
  assert.equal(theme.isForcedLight('/'), true);
});

test('Marketplace ranks its first page once the account is read, and sets up only a client who has not', () => {
  const page = read('components', 'marketplace', 'MarketplacePage.tsx');
  assert.match(page, /const settingUp = router\.query\.setup === CLIENT_SETUP && role === 'client' && needsOnboarding\(profile\);/);
  assert.match(page, /const accountKnown = status === 'signed-out' \|\| profileLoaded\(profile\) \|\| Boolean\(profileError\);/,
    'the stub has no interests, so waiting on it reshuffled the cards after they landed');
});

test('onboarding and Become a host act on the row, not the stub', () => {
  const onboarding = read('pages', 'onboarding.tsx');
  assert.match(onboarding, /if \(!profile \|\| !role \|\| !profileLoaded\(profile\)\) \{/,
    'a stub is read again once, then falls back to signing in: never a spinner that never ends');
  assert.match(onboarding, /role !== 'host' \|\| !profileLoaded\(profile\) \|\| profile\?\.onboarding_completed\) return undefined;/, 'no needless profile fetch either');
  assert.match(read('components', 'becomeHost', 'BecomeHostOverlay.tsx'),
    /if \(stage !== 'converting' && profileLoaded\(profile\) && !eligible\) close\(\);/);
});
