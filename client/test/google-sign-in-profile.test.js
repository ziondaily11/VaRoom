const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

// A Google sign-in has to read the account's profile row to know where to send
// it. That read used to be thrown away -- four columns, no cache -- so the page
// it opened read the row again, and until it arrived the page had only the
// cached identity to go on. The row now travels with the destination: into this
// window's cache, and (from a popup, whose cache dies with it) to the opener.

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    get length() { return map.size; },
    key: (i) => Array.from(map.keys())[i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    keys: () => Array.from(map.keys()),
  };
}

const ROW = { id: 'u1', full_name: 'Zawadi', username: 'zawadi', avatar_url: null, role: 'host', onboarding_completed: true, interested_categories: null, looking_timeline: null, verified: true, listing_categories: ['airbnb'], deactivated_at: null, start_page: null };

function store(rows = {}) {
  const log = [];
  const client = {
    from: (table) => ({
      select: (columns) => ({
        eq: (_column, id) => ({
          maybeSingle: async () => { log.push({ table, columns, id }); return { data: rows[id] || null, error: null }; },
        }),
      }),
    }),
  };
  const { createProfileStore } = loadTs(path.join(root, 'lib', 'auth', 'profileStore.ts'));
  return { log, store: createProfileStore({ getClient: () => client, getStorage: () => memoryStorage() }) };
}

test('a row read elsewhere is kept, so the next page asks for nothing', async () => {
  const { log, store: s } = store({ u1: { ...ROW, full_name: 'From the database' } });
  s.prime(ROW);
  assert.deepEqual(s.peek('u1'), ROW, 'there at once, before any request');
  const result = await s.get('u1');
  assert.equal(result.data.full_name, 'Zawadi', 'the kept row, not a fresh read');
  assert.deepEqual(log, [], 'no request at all');
});

test('keeping a row tells everyone reading the account', () => {
  const { store: s } = store();
  const seen = [];
  s.subscribe((userId, profile) => seen.push([userId, profile && profile.username]));
  s.prime(ROW);
  assert.deepEqual(seen, [['u1', 'zawadi']], 'AuthProvider subscribes to this');
});

test('nothing without an id is kept', () => {
  const { store: s } = store();
  for (const value of [null, undefined, {}, { id: '' }, { id: 42 }, 'u1']) s.prime(value);
  assert.equal(s.peek('u1'), null);
  assert.equal(s.peek(''), null);
});

test('a kept row still goes stale and is read again', async () => {
  const { log, store: s } = store({ u1: { ...ROW, full_name: 'Newer' } });
  s.prime(ROW);
  s.invalidate('u1');
  const result = await s.get('u1');
  assert.equal(result.data.full_name, 'Newer');
  assert.equal(log.length, 1, 'a write to the profile still refreshes it');
});

test('the Google sign-in reads the whole row, once, and hands it back', () => {
  const callback = read('lib', 'auth', 'authCallback.ts');
  assert.match(callback, /\.select\(PROFILE_COLUMNS\)/, 'a four-column row would be a hole in the cache');
  assert.doesNotMatch(callback, /select\('role, onboarding_completed/);
  assert.match(callback, /created: boolean; profile\?: Profile \| null \}/, 'the outcome carries the row');
  assert.match(callback, /if \(result\.profile\) env\.cacheProfile\?\.\(result\.profile\);/);
  // The row is read through the client it is given, never the shared one: the
  // add-account callback runs on an isolated temporary client.
  assert.doesNotMatch(callback, /profileStore\(\)/, 'no shared-client singleton in here');

  assert.match(read('pages', 'auth-callback.tsx'), /cacheProfile: \(profile\) => profileStore\(\)\.prime\(profile\),/);
  assert.match(read('components', 'auth', 'GoogleOneTap.tsx'), /if \(result\.profile\) profileStore\(\)\.prime\(result\.profile\);/);
  assert.match(read('components', 'landing', 'SignupForm.tsx'), /if \(result\.profile\) profileStore\(\)\.prime\(result\.profile\);/);
});

test('a popup hands the row to the window that navigates', () => {
  const callback = read('lib', 'auth', 'authCallback.ts');
  assert.match(callback, /notifyPopup\(\{ type: 'varoom:google-auth-complete', destination, profile \}\)/);
  // The opener keeps it before it leaves; a popup's own cache goes with it.
  const script = read('public', 'js', 'google-sign-in.js');
  assert.match(script, /root\.VaRoomProfileStore\.prime\(data\.profile\);/);
  assert.ok(script.indexOf('VaRoomProfileStore') < script.indexOf('root.location.assign(destination.href)'),
    'kept before the window leaves, not after');
  assert.match(read('lib', 'auth', 'profileStore.ts'), /prime: \(profile\) => store\.prime\(profile\),/, 'exposed for the legacy script');
  assert.match(read('types', 'global.d.ts'), /VaRoomProfileStore\?: LegacyProfileStoreApi;/);
});
