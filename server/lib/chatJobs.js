'use strict';

// The chat work a send hands to the job queue instead of waiting for it or
// losing it (lib/jobQueue.js). Registered once from server.js.
//
// Payloads name rows, never message text: a message body lives encrypted
// (lib/messageEncryptionService.js) and the handler that needs it reads the row
// and decrypts it here, so job_queue never holds a plaintext copy of a chat.
//
// Every handler must be idempotent, because the queue is at-least-once. The
// notification's own `event_key` is that boundary for `chat:notify`; the
// enforcement rules record hits keyed by message and conversation; and
// removing an attachment that has already gone does nothing.

const { decryptMessage } = require('./messageEncryptionService');
const { notifyNewMessage } = require('./chatNotifications');
const { removeChatAttachment } = require('./chatAttachmentCleanup');
const enforcement = require('./enforcement');

const NOTIFY = 'chat:notify';
const ENFORCE_MESSAGE = 'chat:enforce-message';
const ENFORCE_REPORTS = 'chat:enforce-reports';
const ENFORCE_CONVERSATION = 'chat:enforce-conversation';
const ATTACHMENT_CLEANUP = 'chat:attachment-cleanup';

/** The sender's name for the notification line, or a stand-in. */
async function senderName(admin, senderId) {
  const { data, error } = await admin.from('profiles').select('full_name').eq('id', senderId).maybeSingle();
  if (error) throw error;
  return (data && data.full_name) || 'Someone';
}

/**
 * "X sent you a message" for the recipient. The sender's name and the
 * recipient's notification setting are both read here, so the send request no
 * longer waits for either.
 */
async function runNotify(admin, { conversationId, messageId, senderId, recipientUserId, listingId, listingTitle }) {
  if (!recipientUserId || recipientUserId === senderId) return;
  const name = await senderName(admin, senderId);
  const message = listingTitle
    ? `${name} sent you a message about ${listingTitle}.`
    : `${name} sent you a message.`;
  await notifyNewMessage({
    // `admin` reads the recipient's setting; `supabase` is the client the
    // notification itself is written through (lib/notifications.js).
    admin,
    supabase: admin,
    recipientUserId,
    actorUserId: senderId,
    message,
    relatedEntityType: 'conversation',
    relatedEntityId: conversationId,
    metadata: {
      conversation_id: conversationId,
      sender_id: senderId,
      message_id: messageId,
      listing_id: listingId || null,
      listing_title: listingTitle || null,
    },
    // The unique index on this key is why running twice sends one notification.
    eventKey: `message:${conversationId}:${messageId}`,
  });
}

/**
 * The scam-message rule. The text is read back from the message and decrypted
 * here rather than carried in the payload. A message deleted before its turn
 * has nothing left to check.
 */
async function runEnforceMessage(admin, { senderId, messageId }) {
  const { data, error } = await admin.from('messages')
    .select('id,ciphertext,iv,key_version,deleted_at').eq('id', messageId).maybeSingle();
  if (error) throw error;
  // Deleted before its turn, or gone: there is nothing left to check.
  if (!data || data.deleted_at) return;
  let body;
  try {
    body = decryptMessage(data.ciphertext, data.iv, data.key_version);
  } catch (decryptError) {
    // Not something a retry can mend, so this is the end of the job, not a
    // failure of it. The rule simply does not see this message.
    console.error(JSON.stringify({ event: 'chat_enforce_message_unreadable', message_id: messageId, error: decryptError.message }));
    return;
  }
  if (!body) return;
  await enforcement.checkMessage.raw(admin, senderId, messageId, body);
}

/** Registers every chat handler on the queue. Called once, from server.js. */
function registerChatJobs(queue, admin, storage) {
  queue.registerHandler(NOTIFY, (payload) => runNotify(admin, payload));
  queue.registerHandler(ENFORCE_MESSAGE, (payload) => runEnforceMessage(admin, payload));
  queue.registerHandler(ENFORCE_REPORTS, ({ reportedUserId }) => enforcement.checkAccountReports.raw(admin, reportedUserId));
  queue.registerHandler(ENFORCE_CONVERSATION, ({ userId, conversationId }) => enforcement.noteConversationStarted.raw(admin, userId, conversationId));
  queue.registerHandler(ATTACHMENT_CLEANUP, ({ attachmentId }) => removeChatAttachment(admin, storage, attachmentId));
}

module.exports = {
  registerChatJobs,
  NOTIFY,
  ENFORCE_MESSAGE,
  ENFORCE_REPORTS,
  ENFORCE_CONVERSATION,
  ATTACHMENT_CLEANUP,
  _runNotify: runNotify,
  _runEnforceMessage: runEnforceMessage,
};
