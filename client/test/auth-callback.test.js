const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

const root = path.join(__dirname, '..');
const cb = loadTs(path.join(root, 'lib', 'auth', 'authCallback.ts'));
const ORIGIN = 'https://varoom.example';

const user = (over = {}) => ({ id: 'u1', email: 'zion@example.com', user_metadata: { full_name: 'Zion Daily' }, ...over });
const session = (over = {}) => ({ access_token: 'access', refresh_token: 'refresh', expires_at: 99, user: user(), ...over });

// A recording client: getSession answers `sessionResult`; profile reads and
// writes answer `profile` / `upsertError`.
function fakeClient({ sessionResult = { data: { session: session() }, error: null }, profile = null, profileError = null, upsertError = null } = {}) {
  const calls = { signOut: [], upsert: [], select: 0 };
  return {
    calls,
    auth: {
      getSession: async () => sessionResult,
      signOut: async (options) => { calls.signOut.push(options); return { error: null }; },
    },
    from(table) {
      assert.equal(table, 'profiles');
      return {
        select() { calls.select += 1; return { eq() { return { maybeSingle: async () => ({ data: profile, error: profileError }) }; } }; },
        upsert: async (row, options) => { calls.upsert.push({ row, options }); return { error: upsertError }; },
      };
    },
  };
}

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return { map, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
}

async function run(search, options = {}) {
  const log = { replaced: [], closed: 0, broadcast: [], posted: [], linked: [], cleared: [], refreshed: 0 };
  const opener = options.opener === undefined ? null : {
    closed: false,
    postMessage: (message, origin) => { if (options.openerThrows) throw new Error('blocked'); log.posted.push({ message, origin }); },
  };
  const client = options.client || fakeClient();
  const env = {
    search,
    origin: ORIGIN,
    client,
    createPrimaryClient: () => ({ primary: true }),
    accountAuth: options.accountAuth === null ? null : {
      refreshAccountAddSession: async (c, s) => {
        log.refreshed += 1;
        if (options.refreshFails) throw new Error('signed in again');
        return session({ access_token: 'added-access', user: user({ id: 'added' }) });
      },
      clearTemporarySession: (flowId) => log.cleared.push(flowId),
    },
    accountSwitcher: {
      linkAdditionalSession: async (primary, s) => {
        if (options.linkFails) throw new Error('This account is already linked.');
        log.linked.push({ primary, s });
        return { session_cached: options.cached !== false };
      },
    },
    storage: options.storage || memoryStorage(),
    opener: options.opener === undefined ? null : opener,
    broadcast: (message) => { log.broadcast.push(message); return options.broadcast !== false; },
    replace: (url) => log.replaced.push(url),
    close: () => { log.closed += 1; },
    now: () => 1000,
    isDrawnPicture: async () => (options.drawn === undefined ? false : options.drawn),
  };
  await cb.runAuthCallback(env);
  return { log, client, storage: env.storage };
}

test('a signed-in user with a profile goes to onboarding until done, then to the safe redirect or their home', async () => {
  // A client picks interests on the real Marketplace (the card over it), keeping the link to return to.
  let r = await run('?redirect=%2Fbookings', { client: fakeClient({ profile: { role: 'client', onboarding_completed: false } }) });
  assert.deepEqual(r.log.replaced, ['/marketplace?setup=interests&redirect=%2Fbookings']);
  r = await run('', { client: fakeClient({ profile: { role: 'client', onboarding_completed: null } }) });
  assert.deepEqual(r.log.replaced, ['/marketplace?setup=interests'], 'not set means not done');
  r = await run('?redirect=%2Fbookings', { client: fakeClient({ profile: { role: 'host', onboarding_completed: false } }) });
  assert.deepEqual(r.log.replaced, ['/onboarding?redirect=%2Fbookings'], 'hosts keep their onboarding page');
  r = await run('?redirect=%2Fbookings', { client: fakeClient({ profile: { role: 'client', onboarding_completed: true } }) });
  assert.deepEqual(r.log.replaced, ['/bookings']);
  r = await run('', { client: fakeClient({ profile: { role: 'host', onboarding_completed: true } }) });
  assert.deepEqual(r.log.replaced, ['/host-home']);
  r = await run('', { client: fakeClient({ profile: { role: 'client', onboarding_completed: true } }) });
  assert.deepEqual(r.log.replaced, ['/marketplace']);
});

test("a host's pinned start page opens after Google sign-in; a requested page and onboarding still come first", async () => {
  const host = (start_page, onboarding_completed = true) => fakeClient({ profile: { role: 'host', onboarding_completed, start_page } });
  let r = await run('', { client: host('/bookings') });
  assert.deepEqual(r.log.replaced, ['/bookings']);
  r = await run('', { client: host('/host-home?view=my-listings') });
  assert.deepEqual(r.log.replaced, ['/host-home?view=my-listings']);
  r = await run('?redirect=%2Fchats', { client: host('/bookings') });
  assert.deepEqual(r.log.replaced, ['/chats'], 'an explicit redirect wins');
  r = await run('', { client: host('/bookings', false) });
  assert.deepEqual(r.log.replaced, ['/onboarding'], 'onboarding first');
  for (const bad of ['https://evil.example', '//evil.example', '/list', '/admin', '']) {
    r = await run('', { client: host(bad) });
    assert.deepEqual(r.log.replaced, ['/host-home'], `ignored: ${bad}`);
  }
  r = await run('', { client: fakeClient({ profile: { role: 'client', onboarding_completed: true, start_page: '/bookings' } }) });
  assert.deepEqual(r.log.replaced, ['/marketplace'], 'clients have no start page: they start on Marketplace');
});

test('redirects to another origin are never followed', async () => {
  for (const evil of ['https://evil.example/x', '//evil.example/x', '/\\evil.example', 'javascript:alert(1)']) {
    const r = await run(`?redirect=${encodeURIComponent(evil)}`, { client: fakeClient({ profile: { role: 'host', onboarding_completed: true } }) });
    assert.deepEqual(r.log.replaced, ['/host-home'], evil);
  }
});

test('a crafted ?type=recovery never opens the new-password step; there is no special account any more', async () => {
  // Recovery is by emailed code only: a link must not let a signed-in browser set a password without it.
  let r = await run('?type=recovery', { client: fakeClient({ profile: { role: 'host', onboarding_completed: true } }) });
  assert.deepEqual(r.log.replaced, ['/host-home']);
  const admin = fakeClient({ sessionResult: { data: { session: session({ user: user({ email: 'varoonhq@gmail.com' }) }) }, error: null }, profile: { role: 'host', onboarding_completed: true } });
  r = await run('', { client: admin });
  assert.deepEqual(r.log.replaced, ['/host-home'], 'varoonhq@gmail.com is treated as a normal user');
});

test('first Google sign-in creates the profile with the role chosen at sign-up', async () => {
  const storage = memoryStorage({ varoom_intended_role: 'host' });
  const client = fakeClient();
  const r = await run('', { client, storage });
  assert.deepEqual(client.calls.upsert, [{ row: { id: 'u1', role: 'host', full_name: 'Zion Daily' }, options: { onConflict: 'id' } }]);
  assert.equal(storage.map.has('varoom_intended_role'), false);
  assert.deepEqual(r.log.replaced, ['/onboarding']);
  const noRole = await run('', { client: fakeClient() });
  assert.deepEqual(noRole.log.replaced, ['/?auth=signup&method=google']);
  assert.equal(noRole.client.calls.upsert.length, 0);
  const metaRole = await run('', { client: fakeClient({ sessionResult: { data: { session: session({ user: user({ user_metadata: { role: 'client', name: 'Z' } }) }) }, error: null } }) });
  assert.equal(metaRole.client.calls.upsert[0].row.role, 'client');
  assert.equal(metaRole.client.calls.upsert[0].row.full_name, 'Z');
  const injected = await run('', { client: fakeClient(), storage: memoryStorage({ varoom_intended_role: 'admin' }) });
  assert.deepEqual(injected.log.replaced, ['/?auth=signup&method=google'], 'only host or client');
});

test('an unnamed host starts with no name, so onboarding is not prefilled with the email; a client keeps the email', async () => {
  const unnamed = (role) => fakeClient({ sessionResult: { data: { session: session({ user: user({ user_metadata: { role } }) }) }, error: null } });
  const host = await run('', { client: unnamed('host') });
  assert.equal(host.client.calls.upsert[0].row.full_name, '');
  const client = await run('', { client: unnamed('client') });
  assert.equal(client.client.calls.upsert[0].row.full_name, 'zion@example.com');
});

test('email sign-up asks only a client for a full name', () => {
  const form = fs.readFileSync(path.join(root, 'components', 'landing', 'SignupForm.tsx'), 'utf8');
  assert.match(form, /const asksName = role === 'client';/);
  assert.match(form, /\{asksName && <div>\s*<label htmlFor="signup-fullname"/);
  assert.match(form, /fullName: asksName && fullName\.trim\(\)\.length < 2/);
  assert.match(form, /\.\.\.\(asksName \? \{ fullName: fullName\.trim\(\) \} : \{\}\)/);
});

test('failures go to sign-in (keeping a safe redirect); no session, profile or setup errors', async () => {
  let r = await run('?redirect=%2Fpricing', { client: fakeClient({ sessionResult: { data: { session: null }, error: null } }) });
  assert.deepEqual(r.log.replaced, ['/?auth=login&redirect=%2Fpricing']);
  r = await run('', { client: fakeClient({ profileError: { message: 'down' } }) });
  assert.deepEqual(r.log.replaced, ['/?auth=login']);
  r = await run('', { client: fakeClient(), storage: memoryStorage({ varoom_intended_role: 'client' }), });
  assert.deepEqual(r.log.replaced, ['/marketplace?setup=interests'], 'a new client goes straight to the interests card on Marketplace');
  r = await run('', { client: fakeClient({ upsertError: { message: 'denied' } }), storage: memoryStorage({ varoom_intended_role: 'client' }) });
  assert.deepEqual(r.log.replaced, ['/?auth=login']);
});

test('popup sign-in returns the destination (or the error) to the opener with the request id, then closes', async () => {
  // The row the popup read travels with the destination: its own cache dies
  // when it closes, so the opener keeps it for the page it is about to open.
  const clientRow = { role: 'client', onboarding_completed: true };
  let r = await run('?auth_popup=1&auth_popup_id=req1', { opener: {}, client: fakeClient({ profile: clientRow }) });
  assert.deepEqual(r.log.broadcast, [{ requestId: 'req1', type: 'varoom:google-auth-complete', destination: '/marketplace', profile: clientRow }]);
  assert.deepEqual(r.log.posted, [{ message: { requestId: 'req1', type: 'varoom:google-auth-complete', destination: '/marketplace', profile: clientRow }, origin: ORIGIN }], 'only to this origin');
  assert.equal(r.log.closed, 1);
  assert.deepEqual(r.log.replaced, []);
  r = await run('?auth_popup=1&auth_popup_id=req2', { broadcast: true, client: fakeClient({ sessionResult: { data: { session: null }, error: null } }) });
  assert.equal(r.log.broadcast[0].type, 'varoom:google-auth-error');
  assert.equal(r.log.broadcast[0].message, 'Google sign-in did not finish. Please try again.');
  assert.equal(r.log.closed, 1);
  r = await run('?auth_popup=1', { client: fakeClient({ profile: { role: 'host', onboarding_completed: true } }) });
  assert.deepEqual(r.log.replaced, ['/host-home'], 'no request id: an ordinary redirect');
  r = await run('?auth_popup=1&auth_popup_id=req3', { broadcast: false, client: fakeClient({ profile: { role: 'host', onboarding_completed: true } }) });
  assert.deepEqual(r.log.replaced, ['/host-home'], 'nobody to tell: an ordinary redirect');
});

test('adding an account in a popup hands the refreshed session to the opener; nothing is signed out', async () => {
  const r = await run('?addAccount=true&account_auth_flow=flow1', { opener: {} });
  assert.equal(r.log.refreshed, 1);
  assert.equal(r.log.posted.length, 1);
  assert.equal(r.log.posted[0].message.type, 'VAROOM_ADD_ACCOUNT_SUCCESS');
  assert.equal(r.log.posted[0].message.session.access_token, 'added-access');
  assert.equal(r.log.posted[0].origin, ORIGIN);
  assert.deepEqual(r.log.cleared, ['flow1']);
  assert.equal(r.log.closed, 1);
  assert.deepEqual(r.client.calls.signOut, [], 'the added session stays valid for switching');
  assert.equal(r.client.calls.select, 0, 'no profile lookup for the added account');
});

test('adding an account by redirect links it to the primary session and returns to the starting page', async () => {
  const storage = memoryStorage({ varoom_add_account_redirect: '/settings?tab=accounts' });
  const r = await run('?addAccount=true&account_auth_flow=flow1', { storage });
  assert.equal(r.log.linked.length, 1);
  assert.deepEqual(r.log.linked[0].primary, { primary: true }, 'linked on the primary client, not the temporary one');
  assert.equal(r.log.linked[0].s.access_token, 'added-access');
  assert.deepEqual(r.log.cleared, ['flow1']);
  assert.deepEqual(r.log.replaced, ['/settings?tab=accounts']);
  assert.equal(storage.map.has('varoom_add_account_redirect'), false);
  assert.deepEqual(r.client.calls.signOut, []);
  const fallback = await run('?addAccount=true&account_auth_flow=flow1');
  assert.deepEqual(fallback.log.replaced, ['/profile']);
  const unsafe = await run('?addAccount=true&account_auth_flow=flow1', { storage: memoryStorage({ varoom_add_account_redirect: 'https://evil.example' }) });
  assert.deepEqual(unsafe.log.replaced, ['/profile']);
});

test('a failed account add clears only the temporary session and returns to the starting page with a notice', async () => {
  const storage = memoryStorage({ varoom_add_account_redirect: '/settings' });
  const r = await run('?addAccount=true&account_auth_flow=flow1', { storage, linkFails: true });
  assert.deepEqual(r.client.calls.signOut, [{ scope: 'local' }], 'local sign-out of the temporary client only');
  assert.deepEqual(r.log.cleared, ['flow1']);
  assert.deepEqual(r.log.replaced, ['/settings'], 'back where they started, not the sign-in page');
  assert.equal(cb.takeAddAccountNotice(storage, 2000), cb.ADD_ACCOUNT_FAILED_MESSAGE);
  assert.equal(cb.takeAddAccountNotice(storage, 2000), null, 'shown once');

  const noSession = await run('?addAccount=true&account_auth_flow=flow1', { client: fakeClient({ sessionResult: { data: { session: null }, error: null } }) });
  assert.deepEqual(noSession.client.calls.signOut, []);
  assert.deepEqual(noSession.log.replaced, ['/profile']);

  const popup = await run('?addAccount=true&account_auth_flow=flow1', { opener: {}, refreshFails: true });
  assert.deepEqual(popup.log.posted, [{ message: { type: 'VAROOM_ADD_ACCOUNT_ERROR', message: cb.ADD_ACCOUNT_FAILED_MESSAGE }, origin: ORIGIN }]);
  assert.equal(popup.log.closed, 1);
  assert.deepEqual(popup.log.replaced, []);

  const stale = memoryStorage({ varoom_add_account_notice: JSON.stringify({ message: 'old', at: 0 }) });
  assert.equal(cb.takeAddAccountNotice(stale, 10 * 60 * 1000), null, 'an old notice is dropped');
});

test('page: native, no shell, the VaRoom wordmark; legacy file retired with redirects; never cached or leaked', () => {
  const page = fs.readFileSync(path.join(root, 'pages', 'auth-callback.tsx'), 'utf8');
  assert.match(page, /const WORD = 'VaRoom'\.split\(''\)/);
  assert.match(page, /role="status" aria-label="Signing you in to VaRoom"/);
  assert.match(page, /prefers-reduced-motion: reduce/);
  assert.doesNotMatch(page, /ThinkingOrb/);
  const callbackHeaders = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8')).headers.find((rule) => rule.source === '/auth-callback');
  assert.deepEqual(callbackHeaders.headers, [{ key: 'Cache-Control', value: 'no-store' }, { key: 'Referrer-Policy', value: 'no-referrer' }]);
  assert.match(page, /#090a0f/);
  assert.match(page, /Signing you in — VaRoom/);
  assert.equal(fs.existsSync(path.join(root, 'legacy-pages', 'auth-callback.html')), false);
  assert.match(fs.readFileSync(path.join(root, 'next.config.js'), 'utf8'), /source: '\/auth-callback\.html',\s*destination: '\/auth-callback'/);
  const server = fs.readFileSync(path.join(root, '..', 'server', 'server.js'), 'utf8');
  assert.match(server, /app\.get\(\['\/auth-callback', '\/auth-callback\.html', '\/legacy-pages\/auth-callback\.html'\]/);
  assert.doesNotMatch(server, /'\/auth-callback': 'auth-callback\.html'/);
  const shell = fs.readFileSync(path.join(root, 'components', 'shell', 'AppShell.tsx'), 'utf8');
  assert.match(shell, /<AddAccountNotice \/>/);
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'lib', 'auth', 'authCallback.ts'), 'utf8'), /add_account_callback|varoonhq|varoom-post/);
});

test('after a full-page account add the returned page switches to the added account, once', async () => {
  const storage = memoryStorage({ varoom_add_account_redirect: '/settings' });
  await run('?addAccount=true&account_auth_flow=flow1', { storage });
  assert.equal(cb.takePendingAccountSwitch(storage, 2000), 'added');
  assert.equal(cb.takePendingAccountSwitch(storage, 2000), null, 'only once');
  const notSaved = memoryStorage();
  await run('?addAccount=true&account_auth_flow=flow1', { storage: notSaved, cached: false });
  assert.equal(cb.takePendingAccountSwitch(notSaved, 2000), null, 'no switch without a saved sign-in');
  const stale = memoryStorage({ varoom_add_account_switch: JSON.stringify({ id: 'added', at: 0 }) });
  assert.equal(cb.takePendingAccountSwitch(stale, 10 * 60 * 1000), null);
});

test('the returned page switches to the added account, or shows the one-time notice', async () => {
  const switched = [];
  const shown = [];
  const show = (message) => shown.push(message);
  const pending = memoryStorage({ varoom_add_account_switch: JSON.stringify({ id: 'added', at: Date.now() }), varoom_add_account_notice: JSON.stringify({ message: 'later', at: Date.now() }) });
  cb.resumeAddAccount(pending, async (id) => { switched.push(id); }, show);
  assert.deepEqual(switched, ['added']);
  assert.deepEqual(shown, [], 'a switch reloads the page; no notice on top');
  cb.resumeAddAccount(pending, async (id) => { switched.push(id); }, show);
  assert.deepEqual(switched, ['added'], 'only once');
  assert.deepEqual(shown, ['later'], 'the notice is shown on the next page instead');

  const failing = memoryStorage({ varoom_add_account_switch: JSON.stringify({ id: 'added', at: Date.now() }) });
  cb.resumeAddAccount(failing, async () => { throw new Error('Sign in again.'); }, show);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(shown.at(-1), 'Account added, but switching failed: Sign in again.');

  const notice = memoryStorage({ varoom_add_account_notice: JSON.stringify({ message: cb.ADD_ACCOUNT_FAILED_MESSAGE, at: Date.now() }) });
  cb.resumeAddAccount(notice, async () => assert.fail('nothing to switch to'), show);
  assert.equal(shown.at(-1), cb.ADD_ACCOUNT_FAILED_MESSAGE);
  const nothing = shown.length;
  cb.resumeAddAccount(memoryStorage(), async () => assert.fail('nothing to switch to'), show);
  cb.resumeAddAccount(null, async () => assert.fail('nothing to switch to'), show);
  assert.equal(shown.length, nothing, 'nothing pending, nothing shown (or storage unavailable)');
});

test('a new Google client starts with their Google profile photo; hosts, other links and an existing photo are left alone', async () => {
  const PHOTO = 'https://lh3.googleusercontent.com/a/ACg8ocK=s96-c';
  assert.equal(cb.googlePhoto({ avatar_url: PHOTO }), PHOTO);
  assert.equal(cb.googlePhoto({ picture: PHOTO }), PHOTO, 'Google also sends it as picture');
  for (const bad of ['http://lh3.googleusercontent.com/a/x', 'https://evil.example/a.png', 'https://googleusercontent.com.evil.example/a', 'javascript:alert(1)', 42, null]) {
    assert.equal(cb.googlePhoto({ avatar_url: bad }), null, String(bad));
  }
  const signedUp = (role, profile = null) => fakeClient({ profile, sessionResult: { data: { session: session({ user: user({ user_metadata: { role, name: 'Z', avatar_url: PHOTO } }) }) }, error: null } });
  const client = await run('', { client: signedUp('client') });
  assert.equal(client.client.calls.upsert[0].row.avatar_url, PHOTO);
  const host = await run('', { client: signedUp('host') });
  assert.equal('avatar_url' in host.client.calls.upsert[0].row, false, 'hosts add their own photo in onboarding');
  const kept = await run('', { client: signedUp('client', { role: null, avatar_url: 'photos/production/avatars/u1.jpg' }) });
  assert.equal('avatar_url' in kept.client.calls.upsert[0].row, false, 'never over a photo already there');
  const plain = await run('', { client: fakeClient({ sessionResult: { data: { session: session({ user: user({ user_metadata: { role: 'client', name: 'Z' } }) }) }, error: null } }) });
  assert.equal('avatar_url' in plain.client.calls.upsert[0].row, false, 'no Google photo: the app shows the default picture');
  const letter = await run('', { client: signedUp('client'), drawn: true });
  assert.equal('avatar_url' in letter.client.calls.upsert[0].row, false, 'a letter Google drew is not a photo');
  const unchecked = await run('', { client: signedUp('client'), drawn: null });
  assert.equal('avatar_url' in unchecked.client.calls.upsert[0].row, false, 'a picture that could not be checked is not saved');
});
