'use strict';

// The composer's outbox (lib/chat/outbox): a typed message is kept until the
// server has it, retried in order, and sent with the key that makes a retry
// safe.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');

// No IndexedDB here, which is also a real browser case (a private window, or
// blocked site data): the module falls back to this tab's own copies, with the
// same ordering and retry behaviour.
const outbox = loadTs(path.join(root, 'lib', 'chat', 'outbox.ts'), {
  mocks: { '../chatCache': { openChatDatabase: () => Promise.resolve(null), STORE_OUTBOX: 'outbox' } },
});

const entry = (overrides = {}) => ({
  clientKey: 'k1', userId: 'U1', conversationId: 'C1', content: 'Hello',
  createdAt: 1000, attempts: 0, ...overrides,
});

function recordingApi(respond = () => ({ message: { id: 'M1' } })) {
  const calls = [];
  const api = async (url, init = {}) => {
    calls.push({ url, body: init.body ? JSON.parse(init.body) : undefined });
    return respond(url, init);
  };
  return { api, calls };
}

/** An error shaped like lib/api.ts ApiError. */
function apiError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

test.beforeEach(() => outbox.forgetOutboxMemory());

test('a waiting message is sent with its key, then dropped from the outbox', async () => {
  await outbox.addToOutbox(entry());
  assert.equal((await outbox.readOutbox('U1')).length, 1);

  const { api, calls } = recordingApi();
  const sent = [];
  const result = await outbox.drainOutbox({ api, userId: 'U1', onSent: (e, messages) => sent.push([e.clientKey, messages]) });

  assert.deepEqual(result, { sent: 1, failed: 0, waiting: 0 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/api/chat/conversations/C1/messages');
  // The key is what lets the server recognise a second attempt.
  assert.equal(calls[0].body.clientKey, 'k1');
  assert.equal(calls[0].body.messageType, 'text');
  assert.equal(calls[0].body.content, 'Hello');
  assert.deepEqual(sent, [['k1', [{ id: 'M1' }]]]);
  assert.deepEqual(await outbox.readOutbox('U1'), [], 'it is no longer waiting');
});

test('a reply and a listing question keep what they are about', async () => {
  await outbox.addToOutbox(entry({ replyToMessageId: 'M9', listingId: 'L9' }));
  const { api, calls } = recordingApi();
  await outbox.drainOutbox({ api, userId: 'U1' });
  assert.equal(calls[0].body.replyToMessageId, 'M9');
  assert.equal(calls[0].body.listingId, 'L9');
});

test('messages go in the order they were typed, oldest first', async () => {
  await outbox.addToOutbox(entry({ clientKey: 'k2', createdAt: 2000, content: 'second' }));
  await outbox.addToOutbox(entry({ clientKey: 'k1', createdAt: 1000, content: 'first' }));
  await outbox.addToOutbox(entry({ clientKey: 'k3', createdAt: 3000, content: 'third' }));

  const { api, calls } = recordingApi();
  await outbox.drainOutbox({ api, userId: 'U1' });
  assert.deepEqual(calls.map((call) => call.body.content), ['first', 'second', 'third']);
});

test('a network failure stops the run and keeps the message, so the order holds', async () => {
  await outbox.addToOutbox(entry({ clientKey: 'k1', createdAt: 1000, content: 'first' }));
  await outbox.addToOutbox(entry({ clientKey: 'k2', createdAt: 2000, content: 'second' }));

  const { api, calls } = recordingApi(() => { throw new Error('Failed to fetch'); });
  const result = await outbox.drainOutbox({ api, userId: 'U1' });

  assert.equal(calls.length, 1, 'the second is not sent ahead of the first');
  assert.deepEqual(result, { sent: 0, failed: 0, waiting: 1 });
  const waiting = await outbox.readOutbox('U1');
  assert.equal(waiting.length, 2, 'both are still waiting');
  assert.equal(waiting[0].attempts, 1);
  assert.equal(waiting[0].lastError, 'Failed to fetch');
});

test('a message the server refuses is reported and dropped, not retried for ever', async () => {
  await outbox.addToOutbox(entry());
  const { api, calls } = recordingApi(() => { throw apiError('Conversation access denied', 403); });
  const failed = [];
  const result = await outbox.drainOutbox({ api, userId: 'U1', onFailed: (e) => failed.push(e.lastError) });

  assert.deepEqual(result, { sent: 0, failed: 1, waiting: 0 });
  assert.deepEqual(failed, ['Conversation access denied']);
  assert.deepEqual(await outbox.readOutbox('U1'), [], 'it stops asking');
  assert.equal(calls.length, 1);
});

test('a refusal worth another try is kept', async () => {
  await outbox.addToOutbox(entry());
  const { api } = recordingApi(() => { throw apiError('Too many requests', 429); });
  const result = await outbox.drainOutbox({ api, userId: 'U1' });
  assert.deepEqual(result, { sent: 0, failed: 0, waiting: 1 });
  assert.equal((await outbox.readOutbox('U1')).length, 1);
});

test('a server error is kept and tried again', async () => {
  await outbox.addToOutbox(entry());
  const { api } = recordingApi(() => { throw apiError('Unable to send message', 502); });
  assert.deepEqual(await outbox.drainOutbox({ api, userId: 'U1' }), { sent: 0, failed: 0, waiting: 1 });
  assert.equal((await outbox.readOutbox('U1')).length, 1);
});

test('nothing is sent while the browser is offline', async () => {
  await outbox.addToOutbox(entry());
  const { api, calls } = recordingApi();
  const result = await outbox.drainOutbox({ api, userId: 'U1', isOnline: false });
  assert.equal(calls.length, 0);
  assert.deepEqual(result, { sent: 0, failed: 0, waiting: 1 });
});

test('a failed message waits before its next attempt, then goes', async () => {
  await outbox.addToOutbox(entry({ createdAt: 1000, attempts: 1 }));
  const { api, calls } = recordingApi();

  // 2s after it was typed is too soon for a second attempt.
  await outbox.drainOutbox({ api, userId: 'U1', now: 2500 });
  assert.equal(calls.length, 0);

  await outbox.drainOutbox({ api, userId: 'U1', now: 10_000 });
  assert.equal(calls.length, 1, 'once the wait has passed it is sent');
});

test('the wait grows to a minute and stops there', () => {
  assert.equal(outbox.retryDelay(1), 2_000);
  assert.equal(outbox.retryDelay(2), 4_000);
  assert.equal(outbox.retryDelay(3), 8_000);
  assert.equal(outbox.retryDelay(30), 60_000);
  assert.equal(outbox.retryDelay(0), 2_000);
});

test('only the sender decides what is worth another try', () => {
  for (const status of [400, 401, 403, 404, 413]) assert.equal(outbox.isPermanent(status), true, `${status} is final`);
  for (const status of [408, 429, 500, 502, 503, undefined]) assert.equal(outbox.isPermanent(status), false, `${status} is worth retrying`);
});

test('one account never sends another account’s waiting message', async () => {
  await outbox.addToOutbox(entry({ clientKey: 'mine', userId: 'U1' }));
  await outbox.addToOutbox(entry({ clientKey: 'theirs', userId: 'U2' }));

  const { api, calls } = recordingApi();
  await outbox.drainOutbox({ api, userId: 'U1' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.clientKey, 'mine');
  assert.equal((await outbox.readOutbox('U2')).length, 1, "the other account's message is untouched");
});

test('a waiting message shows in the thread as its own row', () => {
  const row = outbox.outboxMessage(entry({ replyToMessageId: 'M9' }), 'Hello');
  assert.equal(row.id, 'k1', 'keyed by its clientKey, so the server copy can replace it');
  assert.equal(row.conversation_id, 'C1');
  assert.equal(row.sender_id, 'U1');
  assert.equal(row.body, 'Hello');
  assert.equal(row.message_type, 'text');
  assert.equal(row.reply_to_message_id, 'M9');
  assert.equal(row.created_at, new Date(1000).toISOString());
});

test('the store is versioned and keyed so a message is queued once', () => {
  const cache = read('lib', 'chatCache.ts');
  assert.match(cache, /export const DB_VERSION = 3;/);
  assert.match(cache, /export const STORE_OUTBOX = 'outbox';/);
  assert.match(cache, /createObjectStore\(STORE_OUTBOX, \{ keyPath: 'clientKey' \}\)/);
  // The outbox shares the one connection instead of opening a second one.
  assert.match(cache, /export function openChatDatabase\(\)/);
  assert.match(read('lib', 'chat', 'outbox.ts'), /openChatDatabase, STORE_OUTBOX/);
});

test('the server copy replaces the waiting row, keeping its key so the bubble does not remount', () => {
  const optimistic = loadTs(path.join(root, 'lib', 'chat', 'optimisticMessages.ts'));
  const waiting = [{ id: 'k1', _clientKey: 'k1', _optimistic: true, body: 'Hello' }];

  const adopted = optimistic.adoptOutboxMessage(waiting, 'k1', [{ id: 'M1', body: 'Hello' }]);
  assert.equal(adopted.length, 1, 'it took the waiting row’s place rather than being added');
  assert.equal(adopted[0].id, 'M1');
  assert.equal(optimistic.messageKey(adopted[0]), 'k1', 'the React key is unchanged');
  assert.equal(adopted[0]._optimistic, undefined, 'it is no longer sending');

  // A response for a row this thread no longer shows is merged, not dropped.
  assert.equal(optimistic.adoptOutboxMessage([], 'gone', [{ id: 'M2' }]).length, 1);
  assert.deepEqual(optimistic.adoptOutboxMessage(waiting, 'k1', []), waiting, 'nothing to adopt leaves the row alone');
});

test('a refused message is shown as failed, with Dismiss, exactly as a failed upload is', () => {
  const optimistic = loadTs(path.join(root, 'lib', 'chat', 'optimisticMessages.ts'));
  const thread = loadTs(path.join(root, 'lib', 'chat', 'thread.ts'), {
    mocks: { '../chatCache': {}, './chatMedia': { messageStatus: (m, sending) => (sending ? 'sending' : 'sent') } },
  });
  const waiting = [{ id: 'k1', _clientKey: 'k1', _optimistic: true, body: 'Hello' }];

  assert.equal(thread.uploadSending(waiting[0]), true, 'it shows the sending clock while it waits');
  const failed = optimistic.markOutboxFailed(waiting, 'k1');
  assert.equal(thread.uploadFailed(failed[0]), true, 'Failed / Dismiss, the existing UI');
  assert.equal(thread.uploadSending(failed[0]), false);
  assert.equal(thread.bubbleStatus(failed[0], { isOut: true, isDeleted: false, sending: false }), null, 'no ticks on a failed message');
});

test('the page sends plain text through the outbox and leaves files and @reply alone', () => {
  const page = read('pages', 'chats.tsx');
  assert.match(page, /if \(!fileToSend && !isReplyCommand && userId\) \{/);
  assert.match(page, /clientKey: crypto\.randomUUID\(\)/);
  assert.match(page, /await addToOutbox\(waiting\);\s*void drainSends\(\);/);
  // The composer clears at once now, not only once the server has accepted it.
  assert.match(page, /setMessagesState\(\(prev\) => \[\.\.\.prev, row\]\);\s*if \(currentEnquiry\) dropEnquiry\(\);\s*setComposerText\(''\);/);
  // Anything a closed tab left, and anything typed offline, goes on reconnect.
  assert.match(page, /window\.addEventListener\('online', onOnline\)/);
  assert.match(page, /adoptOutboxMessage\(prev, waiting\.clientKey, messages\)/);
  assert.match(page, /markOutboxFailed\(prev, waiting\.clientKey\)/);
});

test('the server stores the key and returns the message it already has', () => {
  const routes = read('..', 'server', 'routes', 'chatRoutes.js');
  assert.match(routes, /'albumId', 'clientKey'\]\)/);
  assert.match(routes, /const clientKey = req\.body\.clientKey === undefined \? null : uuid\(req\.body\.clientKey, 'clientKey'\)/);
  assert.match(routes, /client_key: clientKey,/);
  assert.match(routes, /error\.code === '23505' && clientKey/);
  // Read back within this sender and conversation, so a key someone else used
  // never returns their message.
  assert.match(routes, /\.eq\('sender_id', senderId\)\s*\.eq\('client_key', clientKey\)/);

  const migration = read('..', 'server', 'migrations', '20261208_000117_chat_client_keys.sql');
  assert.match(migration, /add column if not exists client_key uuid/);
  assert.match(migration, /create unique index if not exists messages_sender_client_key_idx\s+on public\.messages \(sender_id, client_key\)\s+where client_key is not null/);
});
