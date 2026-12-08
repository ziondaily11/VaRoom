'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.VA_ROOM_ENCRYPTION_KEY = process.env.VA_ROOM_ENCRYPTION_KEY || require('crypto').randomBytes(32).toString('base64');

const chatJobs = require('../lib/chatJobs');
const enforcement = require('../lib/enforcement');
const { encryptMessage } = require('../lib/messageEncryptionService');
const { fakeSupabase } = require('./helpers/fakeSupabase');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('the notification job reads the sender name and setting itself, and names no message body', async () => {
  const db = fakeSupabase({
    profiles: [{ id: 'S1', full_name: 'Ada Host', message_notifications: true }],
    notifications: [],
  });
  await chatJobs._runNotify(db, {
    conversationId: 'C1', messageId: 'M1', senderId: 'S1', recipientUserId: 'R1',
    listingId: 'L1', listingTitle: 'Kilimani studio',
  });

  assert.equal(db.tables.notifications.length, 1);
  const notification = db.tables.notifications[0];
  assert.equal(notification.message, 'Ada Host sent you a message about Kilimani studio.');
  assert.equal(notification.event_key, 'message:C1:M1');
  assert.equal(notification.metadata.message_id, 'M1');
  // The payload and the notification both name the row, never its text.
  assert.equal(Object.hasOwn(notification.metadata, 'body'), false);
});

test('the notification job names no listing when the message is not about one', async () => {
  const db = fakeSupabase({ profiles: [{ id: 'S1', full_name: 'Ada Host' }], notifications: [] });
  await chatJobs._runNotify(db, { conversationId: 'C1', messageId: 'M1', senderId: 'S1', recipientUserId: 'R1' });
  assert.equal(db.tables.notifications[0].message, 'Ada Host sent you a message.');
});

test('a sender with no name still notifies', async () => {
  const db = fakeSupabase({ profiles: [{ id: 'S1', full_name: null }], notifications: [] });
  await chatJobs._runNotify(db, { conversationId: 'C1', messageId: 'M1', senderId: 'S1', recipientUserId: 'R1' });
  assert.equal(db.tables.notifications[0].message, 'Someone sent you a message.');
});

test('nobody is notified about their own message, or when there is no recipient', async () => {
  const db = fakeSupabase({ profiles: [{ id: 'S1', full_name: 'Ada' }], notifications: [] });
  await chatJobs._runNotify(db, { conversationId: 'C1', messageId: 'M1', senderId: 'S1', recipientUserId: 'S1' });
  await chatJobs._runNotify(db, { conversationId: 'C1', messageId: 'M2', senderId: 'S1', recipientUserId: null });
  assert.equal(db.tables.notifications.length, 0);
});

test('a failing notification throws, so the queue retries it', async () => {
  const db = fakeSupabase({ profiles: [], notifications: [] });
  db.from = () => ({
    select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: { message: 'profiles unreachable' } }) }) }),
  });
  // A Supabase error is a plain object, not an Error; the queue reads its
  // message either way (lib/jobQueue.js recordFailure).
  await assert.rejects(
    chatJobs._runNotify(db, { conversationId: 'C1', messageId: 'M1', senderId: 'S1', recipientUserId: 'R1' }),
    (thrown) => thrown.message === 'profiles unreachable',
  );
});

test('the scam-message job reads the body back from the row and decrypts it', async () => {
  const scam = 'Send the deposit by M-Pesa before any viewing and we can talk off VaRoom.';
  const db = fakeSupabase({
    messages: [{ id: 'M1', deleted_at: null, ...encryptMessage(scam) }],
    moderation_rules: [{ key: 'scam_messages', mode: 'enforce', threshold: 99, window_hours: 24 }],
    moderation_rule_hits: [],
    account_controls: [],
  });
  await chatJobs._runEnforceMessage(db, { senderId: 'U1', messageId: 'M1' });
  assert.equal(db.tables.moderation_rule_hits.length, 1, 'the scam text was seen');
  assert.equal(db.tables.moderation_rule_hits[0].metadata.message_id, 'M1');
});

test('a message deleted or gone before its turn is nothing to check', async () => {
  const deleted = fakeSupabase({
    messages: [{ id: 'M1', deleted_at: new Date().toISOString(), ...encryptMessage('anything') }],
    moderation_rules: [{ key: 'scam_messages', mode: 'enforce', threshold: 1, window_hours: 24 }],
    moderation_rule_hits: [],
  });
  await chatJobs._runEnforceMessage(deleted, { senderId: 'U1', messageId: 'M1' });
  assert.equal(deleted.tables.moderation_rule_hits.length, 0);

  const missing = fakeSupabase({ messages: [], moderation_rule_hits: [] });
  await chatJobs._runEnforceMessage(missing, { senderId: 'U1', messageId: 'GONE' });
  assert.equal(missing.tables.moderation_rule_hits.length, 0);
});

test('an unreadable message ends the job instead of retrying for ever', async () => {
  const db = fakeSupabase({
    messages: [{ id: 'M1', deleted_at: null, ciphertext: 'not base64 at all', iv: null, key_version: null }],
    moderation_rules: [{ key: 'scam_messages', mode: 'enforce', threshold: 1, window_hours: 24 }],
    moderation_rule_hits: [],
  });
  await chatJobs._runEnforceMessage(db, { senderId: 'U1', messageId: 'M1' });
  assert.equal(db.tables.moderation_rule_hits.length, 0);
});

test('a failing lookup in the scam-message job throws, so the queue retries it', async () => {
  const db = fakeSupabase({ messages: [] });
  db.from = () => ({
    select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: { message: 'messages unreachable' } }) }) }),
  });
  await assert.rejects(
    chatJobs._runEnforceMessage(db, { senderId: 'U1', messageId: 'M1' }),
    (thrown) => thrown.message === 'messages unreachable',
  );
});

test('enforcement rules keep swallowing failures for callers, and report them through .raw', async () => {
  const broken = { from: () => { throw new Error('rules unreachable'); } };
  // The guarded call never breaks the request that triggered it.
  await enforcement.checkAccountReports(broken, 'U1');
  // The queue needs the failure, or a retry would look like success.
  await assert.rejects(enforcement.checkAccountReports.raw(broken, 'U1'), /rules unreachable/);
  for (const check of ['checkMessage', 'checkAccountReports', 'noteConversationStarted']) {
    assert.equal(typeof enforcement[check].raw, 'function', `${check} exposes its unguarded form`);
  }
});

test('every chat kind is registered on the queue', () => {
  const registered = [];
  chatJobs.registerChatJobs({ registerHandler: (kind) => registered.push(kind) }, {}, {});
  assert.deepEqual(registered.sort(), [
    chatJobs.ATTACHMENT_CLEANUP, chatJobs.ENFORCE_CONVERSATION,
    chatJobs.ENFORCE_MESSAGE, chatJobs.ENFORCE_REPORTS, chatJobs.NOTIFY,
  ].sort());
  assert.match(read('server.js'), /registerChatJobs\(jobQueue, supabaseAdmin, require\('\.\/lib\/mediaStorageService'\)\)/);
});

test('the send route queues its follow-up work instead of waiting for it', () => {
  const routes = read('routes/chatRoutes.js');
  // The three round trips that used to sit between the insert and the 201.
  assert.doesNotMatch(routes, /await notifyNewMessage/);
  assert.doesNotMatch(routes, /select\('full_name'\)/);
  assert.doesNotMatch(routes, /void enforcement\./, 'no enforcement work is left to be dropped');
  assert.match(routes, /notification: \{ queued: notificationQueued \}/);
  // One job per message, so a request that runs twice notifies once.
  assert.match(routes, /chatJobs\.NOTIFY, \{\s*key: `message:\$\{data\.id\}`/);
  assert.match(routes, /chatJobs\.ENFORCE_MESSAGE, \{\s*key: `message:\$\{data\.id\}`/);
  // Both go at once, so the send waits for one round trip, not two.
  assert.match(routes, /await Promise\.all\(\[\s*albumSoFar \? true : jobQueue\.enqueue/);
  assert.match(routes, /chatJobs\.ENFORCE_REPORTS, \{\s*key: `report:\$\{data\.id\}`/);
  assert.match(routes, /chatJobs\.ENFORCE_CONVERSATION, \{\s*key: `conversation:\$\{conversationId\}`/);
  // The payload names the message; the body is never copied into the queue.
  assert.doesNotMatch(routes, /payload: \{[^}]*content/);
});

test('an album notifies once, for its first photo', () => {
  // A later photo in the album queues nothing and still reports the
  // notification as handled, as it did before the queue.
  assert.match(read('routes/chatRoutes.js'), /albumSoFar \? true : jobQueue\.enqueue\(supabaseAdmin, chatJobs\.NOTIFY,/);
});

test('opening a chat no longer waits for the delivery receipt', () => {
  const routes = read('routes/chatRoutes.js');
  // It is started before the thread query and not awaited with it.
  assert.doesNotMatch(routes, /Promise\.all\(\[\s*query,[\s\S]{0,400}?markDelivered/);
  assert.match(routes, /markDelivered\(supabaseAdmin, user\.id, \[conversationId\]\)\s*\.catch\(/);
});
