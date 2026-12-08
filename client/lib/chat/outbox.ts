import { openChatDatabase, STORE_OUTBOX, type ChatMessage } from '../chatCache';
import { messagesUrl, sentMessages } from './thread';
import type { ChatApi } from './chatMedia';

// The composer's outbox: a typed message is kept here until the server has it,
// so a poor connection, a closed tab or a reload no longer loses it. Before
// this, a failed send showed "Message not sent. Please try again." and the text
// was all that survived, in the composer.
//
// Every entry carries the `clientKey` it is sent with. The server stores that
// key on the message (migration 20261208_000117) and returns the message it
// already has if the same key arrives again, so sending again is never sending
// twice — which is what makes retrying safe at all.
//
// Entries are kept per user, so one account's unsent message is never sent
// from another's session.

/** A message waiting to reach the server. */
export interface OutboxEntry {
  /** Sent with the message; the server's idempotency key and this store's key. */
  clientKey: string;
  userId: string;
  conversationId: string;
  /** The composer's HTML (desktop) or text (phone), as the send posts it. */
  content: string;
  replyToMessageId?: string;
  listingId?: string;
  createdAt: number;
  attempts: number;
  /** Why the last attempt failed, for the thread's failed state. */
  lastError?: string;
  /** The server refused it outright, so trying again cannot help. */
  permanent?: boolean;
}

/** Entries this tab holds when IndexedDB is unavailable (private window, blocked storage). */
const memoryOutbox = new Map<string, OutboxEntry>();

const BASE_RETRY_MS = 2_000;
const MAX_RETRY_MS = 60_000;

/** How long to wait before another attempt: 2s doubling to a minute. */
export function retryDelay(attempts: number): number {
  return Math.min(MAX_RETRY_MS, BASE_RETRY_MS * 2 ** Math.max(0, attempts - 1));
}

/** A status the server will not change its mind about, so the entry stops retrying. */
export function isPermanent(status: number | undefined): boolean {
  if (!status) return false;
  // 408 and 429 are worth another try; the other 4xx are the sender's own fault.
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest, fallback: T): Promise<T> {
  return openChatDatabase().then((db) => {
    if (!db) return fallback;
    return new Promise<T>((resolve) => {
      try {
        const request = run(db.transaction(STORE_OUTBOX, mode).objectStore(STORE_OUTBOX));
        request.onsuccess = () => resolve(request.result as T);
        request.onerror = () => resolve(fallback);
      } catch {
        resolve(fallback);
      }
    });
  }).catch(() => fallback);
}

/** Keeps a message to send. Resolves once it is stored, so a reload still has it. */
export async function addToOutbox(entry: OutboxEntry): Promise<void> {
  memoryOutbox.set(entry.clientKey, entry);
  await withStore('readwrite', (store) => store.put(entry), undefined);
}

/** Drops an entry: the server has the message, or the sender gave up on it. */
export async function removeFromOutbox(clientKey: string): Promise<void> {
  memoryOutbox.delete(clientKey);
  await withStore('readwrite', (store) => store.delete(clientKey), undefined);
}

/** Records a failed attempt, so the next one waits longer. */
export async function noteFailure(entry: OutboxEntry, lastError: string, permanent: boolean): Promise<OutboxEntry> {
  const updated = { ...entry, attempts: entry.attempts + 1, lastError, permanent };
  memoryOutbox.set(updated.clientKey, updated);
  await withStore('readwrite', (store) => store.put(updated), undefined);
  return updated;
}

/** This user's waiting messages, oldest first. */
export async function readOutbox(userId: string): Promise<OutboxEntry[]> {
  const stored = await withStore<OutboxEntry[]>('readonly', (store) => store.getAll(), []);
  const entries = stored && stored.length ? stored : Array.from(memoryOutbox.values());
  return entries
    .filter((entry) => entry && entry.userId === userId)
    .sort((left, right) => left.createdAt - right.createdAt);
}

/** The optimistic row a waiting message shows in the thread. */
export function outboxMessage(entry: OutboxEntry, body: string): ChatMessage {
  return {
    id: entry.clientKey,
    conversation_id: entry.conversationId,
    sender_id: entry.userId,
    body,
    created_at: new Date(entry.createdAt).toISOString(),
    message_type: 'text',
    reply_to_message_id: entry.replyToMessageId || null,
    listing_id: entry.listingId || null,
  } as ChatMessage;
}

export interface DrainResult {
  sent: number;
  failed: number;
  /** Still waiting: offline, or not yet due another attempt. */
  waiting: number;
}

/**
 * Sends what is waiting, oldest first and one at a time, so a conversation's
 * messages arrive in the order they were typed. A network failure stops the
 * run — the next one picks up where it left off — while a message the server
 * refuses is dropped after `onFailed`, because retrying cannot help.
 */
export async function drainOutbox({ api, userId, now = Date.now(), isOnline = true, onSent, onFailed }: {
  api: ChatApi;
  userId: string;
  now?: number;
  isOnline?: boolean;
  onSent?: (entry: OutboxEntry, messages: ChatMessage[]) => void;
  onFailed?: (entry: OutboxEntry) => void;
}): Promise<DrainResult> {
  const result: DrainResult = { sent: 0, failed: 0, waiting: 0 };
  if (!userId || !isOnline) {
    result.waiting = (await readOutbox(userId)).length;
    return result;
  }

  for (const entry of await readOutbox(userId)) {
    if (entry.permanent) { result.waiting += 1; continue; }
    // Not yet due: its last attempt failed and the wait has not passed.
    if (entry.attempts > 0 && now - entry.createdAt < retryDelay(entry.attempts)) {
      result.waiting += 1;
      continue;
    }
    try {
      const response = await api<{ message?: ChatMessage; messages?: ChatMessage[] }>(messagesUrl(entry.conversationId), {
        method: 'POST',
        body: JSON.stringify({
          content: entry.content,
          messageType: 'text',
          replyToMessageId: entry.replyToMessageId || undefined,
          listingId: entry.listingId || undefined,
          clientKey: entry.clientKey,
        }),
      });
      await removeFromOutbox(entry.clientKey);
      result.sent += 1;
      if (onSent) onSent(entry, sentMessages(response));
    } catch (error) {
      const status = (error as { status?: number }).status;
      const message = (error as { message?: string }).message || 'Message not sent';
      const permanent = isPermanent(status);
      const updated = await noteFailure(entry, message, permanent);
      if (permanent) {
        result.failed += 1;
        if (onFailed) onFailed(updated);
        await removeFromOutbox(entry.clientKey);
        continue;
      }
      // The network, not the message: stop here and keep the order.
      result.waiting += 1;
      break;
    }
  }
  return result;
}

/** Forgets this tab's copies (sign-out, account switch). The stored rows stay keyed by user. */
export function forgetOutboxMemory(): void {
  memoryOutbox.clear();
}
