const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');

// Working as a company is kept in sessionStorage, which outlives both a
// sign-out and an account switch in the same tab. team.ts patches fetch to add
// X-VaRoom-Host, so a choice left behind by a previous account must never ride
// along on the next account's requests.

const WORKSPACE = { userId: 'account-a', hostId: 'company-1', name: 'Palm View Realty', roles: ['manager', 'messaging', 'finance'] };

/** A fresh team.ts over a fake tab, with the requests its fetch patch saw. */
function tab(stored = null) {
  const items = new Map(stored ? [['varoom_workspace', JSON.stringify(stored)]] : []);
  const sent = [];
  const window = {
    location: { origin: 'https://varoom.co.ke' },
    sessionStorage: {
      getItem: (key) => (items.has(key) ? items.get(key) : null),
      setItem: (key, value) => { items.set(key, value); },
      removeItem: (key) => { items.delete(key); },
    },
    fetch: (input, init) => { sent.push({ input, init }); return Promise.resolve({ ok: true }); },
  };
  const team = loadTs(path.join(root, 'lib', 'team', 'team.ts'), {
    globals: { window },
    mocks: { react: { useSyncExternalStore: (_subscribe, snapshot) => snapshot() } },
  });
  const call = async (url, init) => { await window.fetch(url, init); return sent[sent.length - 1]; };
  const headerOf = (request) => (request.init && request.init.headers ? request.init.headers.get('X-VaRoom-Host') : null);
  return { team, call, headerOf, items };
}

test('the company rides along only for the account that chose it', async () => {
  const { team, call, headerOf } = tab(WORKSPACE);
  team.setSignedInUser('account-a');
  assert.equal(headerOf(await call('/api/bookings')), 'company-1');
  assert.equal(team.workspaceHostWith('finance'), 'company-1');
  assert.equal(team.actingHostFor('account-a', 'messaging'), 'company-1');
});

test('switching to another account in the same tab drops the company, and the stored choice with it', async () => {
  const { team, call, headerOf, items } = tab(WORKSPACE);
  team.setSignedInUser('account-a');
  assert.equal(headerOf(await call('/api/chat/conversations')), 'company-1');

  team.setSignedInUser('account-b');
  assert.equal(headerOf(await call('/api/chat/conversations')), null, 'account B does not act as account A\'s company');
  assert.equal(items.get('varoom_workspace'), undefined, 'the choice is cleared, not just ignored');
  assert.equal(team.workspaceHostWith('finance'), null);
  assert.equal(team.actingHostFor('account-b', 'messaging'), 'account-b', 'account B works as itself');
});

test('signing out drops it too, so the next account on the tab starts clean', async () => {
  const { team, call, headerOf, items } = tab(WORKSPACE);
  team.setSignedInUser('account-a');
  team.setSignedInUser(null);
  assert.equal(items.get('varoom_workspace'), undefined);
  assert.equal(headerOf(await call('/api/billing/subscription')), null);
});

test('until the session is confirmed, no request claims a company', async () => {
  const { team, call, headerOf } = tab(WORKSPACE);
  assert.equal(headerOf(await call('/api/bookings')), null, 'a stored choice alone is not enough');
  assert.equal(team.workspaceHostWith('manager'), null);
  assert.equal(team.actingHostFor('account-a', 'manager'), 'account-a');
});

test('clearWorkspace removes the stored choice', () => {
  const { team, items } = tab(WORKSPACE);
  team.setSignedInUser('account-a');
  team.clearWorkspace();
  assert.equal(items.get('varoom_workspace'), undefined);
  assert.equal(team.workspaceHostWith('manager'), null);
});

test('the header goes on VaRoom\'s own API only, and never replaces one the caller set', async () => {
  const { team, call, headerOf } = tab(WORKSPACE);
  team.setSignedInUser('account-a');
  assert.equal(headerOf(await call('https://maps.example/search')), null, 'another service is never told');
  assert.equal(headerOf(await call('https://varoom.co.ke/api/bookings')), 'company-1', 'the absolute own-origin form too');
  assert.equal(headerOf(await call('/api/host/table-reservations/1', { headers: { 'X-VaRoom-Host': 'company-2' } })), 'company-2',
    'a caller that names the host keeps it');
});

test('a role the account does not hold is not claimed', async () => {
  const { team } = tab({ ...WORKSPACE, roles: ['messaging'] });
  team.setSignedInUser('account-a');
  assert.equal(team.workspaceHostWith('finance'), null, 'no Finance role: no company analytics');
  assert.equal(team.actingHostFor('account-a', 'manager'), 'account-a');
  assert.equal(team.workspaceHostWith('messaging'), 'company-1');
});

test('wiring: AuthProvider names the account, the sign-out clean-up forgets the company', () => {
  const auth = read('lib', 'auth', 'AuthProvider.tsx');
  assert.match(auth, /import \{ setSignedInUser \} from '\.\.\/team\/team';/);
  assert.match(auth, /setSignedInUser\(userId\);/);
  assert.ok(auth.indexOf('setSignedInUser(userId);') < auth.indexOf('if (!user) {'),
    'the account is named before any state is published or any page fetches');

  const clear = read('lib', 'auth', 'clearUserData.ts');
  assert.match(clear, /import \{ clearWorkspace \} from '\.\.\/team\/team';/);
  assert.match(clear, /^\s*clearWorkspace\(\);$/m);

  // The banner's own mismatch check was a patch over the missing clean-up.
  const banner = read('components', 'shell', 'WorkspaceBanner.tsx');
  assert.doesNotMatch(banner, /sessionStorage/, 'the banner no longer reads storage behind team.ts');
  assert.doesNotMatch(banner, /useEffect/, 'nothing left to repair after render');

  // Ownership is checked on every read, so no consumer can be the one that forgets.
  const lib = read('lib', 'team', 'team.ts');
  assert.match(lib, /return workspace && workspace\.userId === signedIn \? workspace : null;/);
});
