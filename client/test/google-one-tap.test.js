// Google One Tap (lib/auth/googleOneTap.ts): the card's nonce, the sign-in,
// and where each kind of account goes (lib/auth/authCallback.ts settleGoogleAccount).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

const root = path.join(__dirname, '..');

function fakeGoogle() {
  const calls = { initialize: [], prompt: 0, cancel: 0 };
  const window = { google: { accounts: { id: {
    initialize: (config) => calls.initialize.push(config),
    prompt: () => { calls.prompt += 1; },
    cancel: () => { calls.cancel += 1; },
  } } } };
  const oneTap = loadTs(path.join(root, 'lib', 'auth', 'googleOneTap.ts'), {
    globals: { window, document: {}, crypto: crypto.webcrypto, TextEncoder },
  });
  return { calls, oneTap };
}

// A client whose ID-token sign-in answers `signIn` and whose profile row is `profile`.
function fakeClient({ signIn = { data: { user: { id: 'u1', email: 'z@example.com', user_metadata: { full_name: 'Z' } } }, error: null }, profile = null } = {}) {
  const calls = { signIn: [], upsert: [] };
  return {
    calls,
    auth: { signInWithIdToken: async (input) => { calls.signIn.push(input); return signIn; } },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: profile, error: null }) }) }),
      upsert: async (row) => { calls.upsert.push(row); return { error: null }; },
    }),
  };
}

test('the card asks Google for a hashed one-time nonce and hands back the raw one with the token', async () => {
  const { calls, oneTap } = fakeGoogle();
  const received = [];
  await oneTap.showOneTap((credential, nonce) => received.push({ credential, nonce }));
  assert.equal(calls.prompt, 1);
  const config = calls.initialize[0];
  assert.equal(config.use_fedcm_for_prompt, true);
  assert.equal(config.auto_select, false);
  config.callback({ credential: 'id-token' });
  assert.equal(received[0].credential, 'id-token');
  assert.equal(crypto.createHash('sha256').update(received[0].nonce).digest('hex'), config.nonce, 'Google gets the hash; Supabase checks the raw nonce');
  config.callback({});
  assert.equal(received.length, 1, 'no token, no sign-in');
});

test('a card cancelled while Google loads is never shown', async () => {
  const { calls, oneTap } = fakeGoogle();
  const pending = oneTap.showOneTap(() => {});
  oneTap.cancelOneTap();
  await pending;
  assert.equal(calls.prompt, 0);
  assert.equal(calls.cancel, 1);
});

test('a Google account with no VaRoom account is not given one', async () => {
  const { oneTap } = fakeGoogle();
  const client = fakeClient({ profile: { role: null, onboarding_completed: false } });
  const result = await oneTap.signInWithOneTap(client, 'id-token', 'raw-nonce', '/marketplace');
  assert.deepEqual(client.calls.signIn, [{ provider: 'google', token: 'id-token', nonce: 'raw-nonce' }]);
  assert.deepEqual(result, { kind: 'no-account' });
  assert.deepEqual(client.calls.upsert, [], 'no account type is chosen for them');
});

test('an existing account stays on the page, finishes onboarding first, or goes home from the landing page', async () => {
  const { oneTap } = fakeGoogle();
  const host = { role: 'host', onboarding_completed: true, start_page: null };
  let result = await oneTap.signInWithOneTap(fakeClient({ profile: host }), 't', 'n', '/jane');
  // The row it read comes back with the destination: the caller keeps it, so the
  // page One Tap opens has the account already and asks for nothing.
  assert.deepEqual(result, { kind: 'ready', destination: '/jane', created: false, profile: host });
  result = await oneTap.signInWithOneTap(fakeClient({ profile: host }), 't', 'n', '');
  assert.equal(result.destination, '/host-home');
  result = await oneTap.signInWithOneTap(fakeClient({ profile: { role: 'client', onboarding_completed: false } }), 't', 'n', '/marketplace');
  assert.match(result.destination, /setup=interests&redirect=%2Fmarketplace/, 'client onboarding, then back to the page');
});

test('a rejected token is an error and nothing else happens', async () => {
  const { oneTap } = fakeGoogle();
  const client = fakeClient({ signIn: { data: { user: null }, error: new Error('bad token') } });
  const result = await oneTap.signInWithOneTap(client, 't', 'n', '/marketplace');
  assert.equal(result.kind, 'error');
  assert.deepEqual(client.calls.upsert, []);
});

test('choosing the account type on the sign-up panel sets up the signed-in Google account', async () => {
  const { settleGoogleAccount, googleSignupPath } = loadTs(path.join(root, 'lib', 'auth', 'authCallback.ts'));
  const client = fakeClient({ profile: { role: null } });
  const user = { id: 'u1', email: 'z@example.com', user_metadata: { full_name: 'Z' } };
  const result = await settleGoogleAccount(client, user, 'host', '/jane', async () => null);
  assert.deepEqual(client.calls.upsert, [{ id: 'u1', role: 'host', full_name: 'Z' }]);
  assert.equal(result.created, true);
  assert.match(result.destination, /^\/onboarding/);
  assert.equal(googleSignupPath('/jane'), '/?auth=signup&method=google&redirect=%2Fjane');
  assert.equal(googleSignupPath(''), '/?auth=signup&method=google');
});

test('One Tap shows only to signed-out visitors on pages anyone can open, and the sign-up panel opens on the account type', () => {
  const lazy = fs.readFileSync(path.join(root, 'components', 'auth', 'LazyGoogleOneTap.tsx'), 'utf8');
  assert.match(lazy, /status === 'signed-out'/);
  assert.match(lazy, /^\s*const \{ pathname \} = useRouter\(\);\s*$/m);
  for (const page of ['/', '/marketplace', '/[username]', '/host/[hostId]', '/property-news']) assert.ok(lazy.includes(`'${page}'`), page);
  assert.ok(!lazy.includes("'/onboarding'") && !lazy.includes("'/auth-callback'"));
  const signup = fs.readFileSync(path.join(root, 'components', 'landing', 'SignupForm.tsx'), 'utf8');
  assert.match(signup, /useState<SignupStep>\(googleChosen \? 'role' : 'start'\)/);
  assert.match(fs.readFileSync(path.join(root, 'pages', '_app.tsx'), 'utf8'), /<LazyGoogleOneTap \/>/);
});
