'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'http://localhost:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test';

const { fakeSupabase } = require('./helpers/fakeSupabase');
const { rejectSuspendedActor, anySuspended, accountCanCreateActivity } = require('../lib/accountAccess');

const reply = () => ({ code: 200, body: null, status(code) { this.code = code; return this; }, json(value) { this.body = value; return this; } });

/** A fake database that also counts how many queries were run. */
function counted(controls) {
  const db = fakeSupabase({ account_controls: controls });
  let queries = 0;
  return { db: { ...db, from: (name) => { queries += 1; return db.from(name); } }, count: () => queries };
}

const suspended = (userId) => ({ user_id: userId, status: 'suspended', suspended_until: null });
const active = (userId) => ({ user_id: userId, status: 'active', suspended_until: null });

// A team member working as a company (lib/team.js actAsHost) arrives as
// { id: <the company>, actorId: <the person> }. Checking only `id` would ask
// about the company and let a suspended person act through it.
const actingAs = (company, person) => ({ id: company, actorId: person });

test('a suspended person cannot act, not even as a company that is in good standing', async () => {
  const { db, count } = counted([suspended('person'), active('company')]);
  const res = reply();
  assert.equal(await rejectSuspendedActor(res, actingAs('company', 'person'), db), true);
  assert.equal(res.code, 403);
  assert.equal(res.body.code, 'ACCOUNT_SUSPENDED');
  assert.equal(count(), 1, 'the person and the company are checked in one query');
});

test('a suspended company cannot be acted for by a person in good standing', async () => {
  const { db } = counted([active('person'), suspended('company')]);
  const res = reply();
  assert.equal(await rejectSuspendedActor(res, actingAs('company', 'person'), db), true);
  assert.equal(res.code, 403);
});

test('both in good standing: the request goes through, and nothing is written to the response', async () => {
  const { db, count } = counted([active('person'), active('company')]);
  const res = reply();
  assert.equal(await rejectSuspendedActor(res, actingAs('company', 'person'), db), false);
  assert.equal(res.code, 200);
  assert.equal(res.body, null);
  assert.equal(count(), 1);
});

test('a plain session (no company) is one query on that account, as before', async () => {
  const { db, count } = counted([suspended('person')]);
  assert.equal(await rejectSuspendedActor(reply(), { id: 'person' }, db), true);
  assert.equal(count(), 1);
  const good = counted([]);
  assert.equal(await rejectSuspendedActor(reply(), { id: 'nobody' }, good.db), false, 'no control row means active');
});

test('a timed suspension that has run out does not stop the account', async () => {
  const past = new Date(Date.now() - 60_000).toISOString();
  const { db } = counted([{ user_id: 'person', status: 'suspended', suspended_until: past }]);
  assert.equal(await rejectSuspendedActor(reply(), { id: 'person' }, db), false);
});

test('an id instead of the acting identity is refused outright, so the old mistake cannot come back', async () => {
  const { db } = counted([suspended('person')]);
  await assert.rejects(() => rejectSuspendedActor(reply(), 'person', db), TypeError);
  await assert.rejects(() => rejectSuspendedActor(reply(), null, db), TypeError);
});

test('anySuspended and accountCanCreateActivity read the same rule', async () => {
  const { db } = counted([suspended('a'), active('b')]);
  assert.equal(await anySuspended(['b', 'a'], db), true);
  assert.equal(await anySuspended(['b'], db), false);
  assert.equal(await anySuspended([null, undefined], db), false, 'nothing to check');
  assert.equal(await accountCanCreateActivity('a', db), false);
  assert.equal(await accountCanCreateActivity('b', db), true);
});

test('every route that can act for a company checks the acting identity, never a bare id', () => {
  const routes = path.join(__dirname, '..', 'routes');
  const sources = fs.readdirSync(routes).filter((file) => file.endsWith('.js'))
    .map((file) => [file, fs.readFileSync(path.join(routes, file), 'utf8')]);

  // The bare-id form is gone from the whole server: it is what checked the
  // company instead of the person on the chat, Elie, photo and document routes.
  sources.forEach(([file, source]) => {
    assert.doesNotMatch(source, /rejectSuspendedActivity/, `${file} still uses the bare-id suspension check`);
    assert.doesNotMatch(source, /rejectSuspendedActor\(res, \w+\.id\)/, `${file} passes an id where the identity is needed`);
  });

  // The routes whose session is already an acted-as identity.
  const expected = {
    'chatRoutes.js': 6,
    'chatAttachmentRoutes.js': 2,
    'elieHostRoutes.js': 1,
    'photoRoutes.js': 1,
    'listingDocumentRoutes.js': 3,
    'listingRoutes.js': 1,
    'bookingRoutes.js': 1,
  };
  Object.entries(expected).forEach(([file, calls]) => {
    const source = sources.find(([name]) => name === file)[1];
    assert.equal((source.match(/await rejectSuspendedActor\(/g) || []).length, calls, `${file} checks suspension at every write`);
  });

  // bookingRoutes resolves the company first so the one check covers both.
  const booking = sources.find(([name]) => name === 'bookingRoutes.js')[1];
  assert.ok(booking.indexOf("actAsHost(req, user, 'manager')") < booking.indexOf('await rejectSuspendedActor('),
    'the company must be resolved before the suspension check');
});
