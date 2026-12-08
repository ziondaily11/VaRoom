-- A sent message carries the key the browser gave it, so sending it again is
-- not sending it twice.
--
-- The Chats composer is getting an outbox (client/lib/chat/outbox.ts): a
-- message typed on a poor connection is kept and sent again instead of being
-- lost to "Message not sent". A retry has to be safe, and today nothing links
-- a second attempt to the first — the same message would simply be posted
-- twice. This is what links them, the way notifications.event_key and
-- support_ticket_replies.idempotency_key already do for their own writes.
--
-- The index is on (sender_id, client_key), not on client_key alone, so one
-- person's key can never collide with another's. The send route reads an
-- existing row back only within the sender and the conversation, so a key
-- somebody else has used returns nothing rather than their message.
--
-- Nothing is required: a message sent without a key, which is every message
-- sent before this, keeps a null client_key and is unaffected.
--
-- Check before running (read only; the column must not exist yet, and the
-- second query must return no rows, or the new index would be refused):
--   select column_name from information_schema.columns
--   where table_schema = 'public' and table_name = 'messages' and column_name = 'client_key';
--   select sender_id, client_key, count(*) from public.messages
--   where client_key is not null group by 1, 2 having count(*) > 1;

alter table public.messages
  add column if not exists client_key uuid;

comment on column public.messages.client_key is
  'The key the sending browser gave this message, from its outbox. Lets a send that is retried return the message already stored instead of posting a second one. Null for a message sent without one.';

create unique index if not exists messages_sender_client_key_idx
  on public.messages (sender_id, client_key)
  where client_key is not null;
