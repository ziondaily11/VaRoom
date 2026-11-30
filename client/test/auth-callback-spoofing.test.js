const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createClient } = require('@supabase/supabase-js');
const { loadTs } = require('./helpers/loadTs');

// Nobody can sign a visitor into another account with a crafted link: every
// browser client uses PKCE, so only a sign-in this browser started can finish.

const root = path.join(__dirname, '..');
const { PRIMARY_CLIENT_OPTIONS } = loadTs(path.join(root, 'lib', 'supabase', 'client.ts'), { mocks: { '@supabase/supabase-js': {} } });

function memoryStorage() {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
}

test('the main client and the add-account clients use PKCE', () => {
  assert.equal(PRIMARY_CLIENT_OPTIONS.auth.flowType, 'pkce');
  const window = { localStorage: memoryStorage() };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'public', 'js', 'account-auth.js'), 'utf8'), { window });
  const flowId = window.VaRoomAccountAuth.createFlowId();
  assert.equal(window.VaRoomAccountAuth.clientOptions({ usesRedirect: true, flowId }).auth.flowType, 'pkce');
  assert.equal(window.VaRoomAccountAuth.clientOptions({ usesRedirect: true, isCallback: true, flowId }).auth.flowType, 'pkce');
  assert.equal(window.VaRoomAccountAuth.clientOptions({ usesRedirect: false }).auth.flowType, 'pkce');
  // The add-account callback's fallback (no flow id) never reads the URL.
  assert.match(fs.readFileSync(path.join(root, 'lib', 'supabase', 'client.ts'), 'utf8'), /storageKey: 'varoom-invalid-add-account-callback'/);
});

test('a PKCE client refuses session tokens put in a link, and a code this browser did not start', async () => {
  const client = createClient('https://example.supabase.co', 'anon', {
    auth: { ...PRIMARY_CLIENT_OPTIONS.auth, storage: memoryStorage(), detectSessionInUrl: false, autoRefreshToken: false },
  });
  // auth-js only reads callback URLs in a browser (set after the client exists, so it starts no browser timers).
  global.window = { location: { href: 'https://varoom.example/auth-callback' }, history: { replaceState() {} } };
  global.document = {};
  try {
    const crafted = { access_token: 'attacker-access', refresh_token: 'attacker-refresh', expires_in: '3600', token_type: 'bearer' };
    const { data, error } = await client.auth._getSessionFromURL(crafted, 'implicit');
    assert.equal(data.session, null);
    assert.match(String(error && error.message), /Not a valid PKCE flow url/);
    // A ?code= from someone else's sign-in: no verifier here, so it is not a callback at all.
    assert.equal(await client.auth._isPKCECallback({ code: 'attacker-code' }), false);
  } finally {
    delete global.window;
    delete global.document;
  }
});
