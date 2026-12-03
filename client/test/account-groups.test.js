'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../public/js/account-switcher.js'), 'utf8');

function createAccount(id) {
  return {
    id,
    email: id + '@example.test',
    full_name: id.toUpperCase(),
    username: id,
    role: 'client',
    access_token: 'access-' + id,
    refresh_token: 'refresh-' + id,
    expires_at: 2_000_000_000
  };
}

function createSession(id) {
  return {
    user: { id, email: id + '@example.test', user_metadata: {} },
    access_token: 'access-' + id,
    refresh_token: 'refresh-' + id,
    expires_at: 2_000_000_000
  };
}

function createContext({ groupByUser, storage = new Map(), failLink = false, failRemove = false }) {
  const localStorage = {
    getItem(key) { return storage.has(key) ? storage.get(key) : null; },
    setItem(key, value) { storage.set(key, String(value)); },
    removeItem(key) { storage.delete(key); }
  };
  const requests = [];
  const window = {
    localStorage,
    dispatchEvent() {},
    async fetch(url, options = {}) {
      requests.push({ url, options });
      const authToken = (options.headers && options.headers.Authorization || '').replace(/^Bearer /, '');
      const userId = authToken.replace(/^access-/, '');
      if (url === '/api/account-groups/current') {
        const members = groupByUser[userId] || [userId];
        return { ok: true, async json() { return { current_user_id: userId, members: members.map((id) => ({ id, full_name: id.toUpperCase(), username: id, email: id === userId ? id + '@example.test' : '' })) }; } };
      }
      if (url === '/api/account-groups/link') {
        if (failLink) return { ok: false, status: 409, async json() { return { error: 'Account limit reached (3/3).' }; } };
        const additionalToken = JSON.parse(options.body).additional_access_token;
        const additionalId = additionalToken.replace(/^access-/, '');
        const members = Array.from(new Set([...(groupByUser[userId] || [userId]), additionalId]));
        groupByUser[userId] = members;
        groupByUser[additionalId] = members;
        return { ok: true, async json() { return { current_user_id: userId, members: members.map((id) => ({ id, full_name: id.toUpperCase(), username: id, email: id === userId ? id + '@example.test' : '' })) }; } };
      }
      if (url.startsWith('/api/account-groups/') && options.method === 'DELETE') {
        if (failRemove) return { ok: false, status: 409, async json() { return { error: 'This account is no longer linked. Refresh and try again.' }; } };
        const removedId = decodeURIComponent(url.slice('/api/account-groups/'.length));
        const members = groupByUser[userId] || [userId];
        if (!members.includes(removedId)) return { ok: false, status: 409, async json() { return { error: 'This account is no longer linked. Refresh and try again.' }; } };
        const remaining = members.filter((id) => id !== removedId);
        remaining.forEach((id) => { groupByUser[id] = remaining; });
        groupByUser[removedId] = [removedId];
        return { ok: true, async json() { return { current_user_id: userId, members: remaining.map((id) => ({ id, full_name: id.toUpperCase(), username: id, email: id === userId ? id + '@example.test' : '' })) }; } };
      }
      throw new Error('Unexpected account-group endpoint: ' + url);
    }
  };
  const events = [];
  vm.runInNewContext(source, {
    window,
    localStorage,
    document: {},
    alert() {},
    CustomEvent: class CustomEvent { constructor(type, options) { this.type = type; this.detail = options.detail; } }
  });
  return { api: window.VaRoomAccountSwitcher, storage, localStorage, requests, events };
}

function createClient(session) {
  let currentSession = session;
  return {
    auth: {
      async getSession() { return { data: { session: currentSession }, error: null }; },
      async setSession(tokens) {
        if (tokens.refresh_token !== currentSession.refresh_token) return { data: { session: null }, error: new Error('Invalid Refresh Token') };
        return { data: { session: currentSession }, error: null };
      }
    },
    from() {
      return { select() { return this; }, eq() { return this; }, async maybeSingle() { return { data: null, error: null }; } };
    },
    setSession(next) { currentSession = next; }
  };
}

test('X, Y, and Z resolve the same group; each browser lists only the members signed in on it', async () => {
  const groupByUser = { x: ['x', 'y', 'z'], y: ['x', 'y', 'z'], z: ['x', 'y', 'z'] };
  const fresh = [];
  const signedIn = [];
  for (const id of ['x', 'y', 'z']) {
    const alone = createContext({ groupByUser });
    await alone.api.loadLinkedAccounts(createClient(createSession(id)), createSession(id));
    fresh.push(alone.api.getLinkedAccounts().map((member) => member.id).join(','));
    const storage = new Map([['varoom_linked_accounts', JSON.stringify(['x', 'y', 'z'].map(createAccount))]]);
    const all = createContext({ groupByUser, storage });
    await all.api.loadLinkedAccounts(createClient(createSession(id)), createSession(id));
    signedIn.push(all.api.getLinkedAccounts().map((member) => member.id).join(','));
  }
  assert.deepEqual(fresh, ['x', 'y', 'z'], 'a link made elsewhere is not shown here');
  assert.deepEqual(signedIn, ['x,y,z', 'x,y,z', 'x,y,z']);
});

test('members not signed in here still count toward the limit; signing one in here saves only its sign-in', async () => {
  const context = createContext({ groupByUser: { x: ['x', 'y', 'z'] } });
  const client = createClient(createSession('x'));
  await context.api.loadLinkedAccounts(client, createSession('x'));
  assert.deepEqual(context.api.getLinkedAccounts().map((member) => member.id), ['x']);
  assert.equal(context.api.canAddAccount(), true);
  await assert.rejects(context.api.linkAdditionalSession(client, createSession('k')), /limit reached \(3\/3\), counting linked accounts not signed in on this browser/i);
  const result = await context.api.linkAdditionalSession(client, createSession('y'));
  assert.equal(result.session_cached, true);
  assert.deepEqual(context.api.getLinkedAccounts().map((member) => member.id), ['x', 'y']);
  assert.equal(context.requests.some((request) => request.url === '/api/account-groups/link'), false, 'already linked: no new link');
  await assert.rejects(context.api.linkAdditionalSession(client, createSession('y')), /already linked/i);
});

test('unrelated account F sees only F and old browser-only account tokens are not imported', async () => {
  const storage = new Map([['varoom_linked_accounts', JSON.stringify([createAccount('x'), createAccount('y'), createAccount('z')])]]);
  const context = createContext({ groupByUser: { f: ['f'] }, storage });
  await context.api.loadLinkedAccounts(createClient(createSession('f')), createSession('f'));
  assert.deepEqual(context.api.getLinkedAccounts().map((member) => member.id), ['f']);
  const cached = JSON.parse(storage.get('varoom_linked_accounts'));
  assert.deepEqual(cached, []);
});

test('explicitly adding Y links through the authenticated API and keeps X as the active session', async () => {
  const context = createContext({ groupByUser: { x: ['x'] } });
  const client = createClient(createSession('x'));
  await context.api.loadLinkedAccounts(client, createSession('x'));
  const result = await context.api.linkAdditionalSession(client, createSession('y'));
  assert.equal(result.session_cached, true);
  assert.deepEqual(context.api.getLinkedAccounts().map((member) => member.id), ['x', 'y']);
  assert.equal(context.api.getLinkedAccounts().find((member) => member.id === 'y').refresh_token, 'refresh-y');
  assert.equal((await client.auth.getSession()).data.session.user.id, 'x');
  const linkRequest = context.requests.find((request) => request.url === '/api/account-groups/link');
  assert.equal(linkRequest.options.headers.Authorization, 'Bearer access-x');
  assert.deepEqual(JSON.parse(linkRequest.options.body), { additional_access_token: 'access-y' });
  assert.equal(linkRequest.options.body.includes('refresh-y'), false);
});

test('a rejected membership operation does not add the account to the displayed group or local session cache', async () => {
  const context = createContext({ groupByUser: { x: ['x'] }, failLink: true });
  const client = createClient(createSession('x'));
  await context.api.loadLinkedAccounts(client, createSession('x'));
  await assert.rejects(context.api.linkAdditionalSession(client, createSession('y')), /limit reached/i);
  assert.deepEqual(context.api.getLinkedAccounts().map((member) => member.id), ['x']);
  assert.deepEqual(JSON.parse(context.storage.get('varoom_linked_accounts')), []);
});

test('removing a saved non-current account updates the authorized group and only clears its local credentials', async () => {
  const groupByUser = { x: ['x', 'y', 'z'], y: ['x', 'y', 'z'], z: ['x', 'y', 'z'], f: ['f'] };
  const context = createContext({ groupByUser });
  const client = createClient(createSession('x'));
  await context.api.loadLinkedAccounts(client, createSession('x'));
  context.api.upsertAccount(createAccount('x'));
  context.api.upsertAccount(createAccount('y'));
  context.api.upsertAccount(createAccount('z'));

  const removal = context.api.removeLinkedAccount(client, 'y');
  assert.deepEqual(context.api.getLinkedAccounts().map((member) => member.id), ['x', 'z']);
  assert.equal(JSON.parse(context.storage.get('varoom_linked_accounts')).some((account) => account.id === 'y'), false);
  const remaining = await removal;
  assert.deepEqual(remaining.map((member) => member.id), ['x', 'z']);
  assert.deepEqual(context.api.getLinkedAccounts().map((member) => member.id), ['x', 'z']);
  assert.equal((await client.auth.getSession()).data.session.user.id, 'x');
  assert.equal(JSON.parse(context.storage.get('varoom_linked_accounts')).some((account) => account.id === 'y'), false);
  assert.deepEqual(groupByUser.y, ['y']);
  assert.deepEqual(groupByUser.f, ['f']);
  const removeRequest = context.requests.find((request) => request.url === '/api/account-groups/y');
  assert.equal(removeRequest.options.method, 'DELETE');
  assert.equal(removeRequest.options.headers.Authorization, 'Bearer access-x');

  await context.api.linkAdditionalSession(client, createSession('a'));
  assert.deepEqual(context.api.getLinkedAccounts().map((member) => member.id), ['x', 'z', 'a']);
});

test('a failed saved-account removal preserves the displayed group, local credentials, and current session', async () => {
  const context = createContext({ groupByUser: { x: ['x', 'y'], y: ['x', 'y'] }, failRemove: true });
  const client = createClient(createSession('x'));
  await context.api.loadLinkedAccounts(client, createSession('x'));
  context.api.upsertAccount(createAccount('x'));
  context.api.upsertAccount(createAccount('y'));

  const removal = context.api.removeLinkedAccount(client, 'y');
  assert.deepEqual(context.api.getLinkedAccounts().map((member) => member.id), ['x']);
  assert.equal(JSON.parse(context.storage.get('varoom_linked_accounts')).some((account) => account.id === 'y'), false);
  await assert.rejects(removal, /no longer linked/i);
  assert.deepEqual(context.api.getLinkedAccounts().map((member) => member.id), ['x', 'y']);
  assert.equal(JSON.parse(context.storage.get('varoom_linked_accounts')).some((account) => account.id === 'y'), true);
  assert.equal((await client.auth.getSession()).data.session.user.id, 'x');
});

test('a storage failure after authorized removal keeps the removed account out of the current tab', async () => {
  const context = createContext({ groupByUser: { x: ['x', 'y'], y: ['x', 'y'] } });
  const client = createClient(createSession('x'));
  await context.api.loadLinkedAccounts(client, createSession('x'));
  context.api.upsertAccount(createAccount('x'));
  context.api.upsertAccount(createAccount('y'));
  const originalSetItem = context.localStorage.setItem;
  context.localStorage.setItem = (key, value) => {
    if (key === 'varoom_linked_accounts' && !String(value).includes('"id":"y"')) {
      throw new Error('storage unavailable');
    }
    originalSetItem(key, value);
  };

  let error;
  try {
    await context.api.removeLinkedAccount(client, 'y');
  } catch (caught) {
    error = caught;
  }
  assert.ok(error);
  assert.equal(error.removalSucceeded, true);
  assert.match(error.message, /was removed/i);
  assert.deepEqual(context.api.getLinkedAccounts().map((member) => member.id), ['x']);
  assert.equal((await client.auth.getSession()).data.session.user.id, 'x');
});

test('the current account cannot be removed through the saved-account operation', async () => {
  const context = createContext({ groupByUser: { x: ['x', 'y'], y: ['x', 'y'] } });
  const client = createClient(createSession('x'));
  await context.api.loadLinkedAccounts(client, createSession('x'));
  await assert.rejects(context.api.removeLinkedAccount(client, 'x'), /switch accounts/i);
});

test('a second browser lists neither the other members nor their sign-ins', async () => {
  const context = createContext({ groupByUser: { x: ['x', 'y', 'z'] } });
  await context.api.loadLinkedAccounts(createClient(createSession('x')), createSession('x'));
  assert.deepEqual(context.api.getLinkedAccounts().map((member) => member.id), ['x']);
  assert.deepEqual(JSON.parse(context.storage.get('varoom_linked_accounts')), []);
});
