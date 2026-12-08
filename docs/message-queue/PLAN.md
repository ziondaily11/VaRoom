# Message queues

Two queues, for two different losses.

1. **The server loses work it promised to do.** A chat send hands its
   notification, its email alert and its enforcement check to
   `void handler(...)` or `.catch(console.error)`. A failure or a deploy drops
   that work and nothing records that it was owed.
2. **The browser loses a message the person typed.** A send on a poor
   connection fails, says "Message not sent", and that is the end of it. A
   reload loses anything still in flight.

Stage 1 and 2 fix the first. Stage 3 fixes the second.

## What was already here

Worth knowing before adding anything, because most of the pattern existed:

| Thing | Where | Shape |
|---|---|---|
| Interval jobs | `server/lib/jobHealth.js` | 13 timers, never overlapping, last run and last error in process memory for `GET /admin/health` |
| Durable queue, draft media | `claim_draft_media_cleanup` + `finish_…` + `retry_…` (migration `20261018_000040`) | `status`/`attempts`/`available_at`/`locked_until`/`last_error`, backoff `30s → 1h`, `for update skip locked` |
| Durable queue, video | `claim_due_video_finalization` (migration `20261203_000113`) | lease on the media row, attempts counted on the claim |
| In-memory queue | `server/lib/photoVariants.js` | `queueTail` promise chain; a deploy drops the tail |
| In-memory queue | `server/lib/autoReply.js` | away state in a `Map` with `setTimeout`; a deploy loses the host's reply |
| Optimistic rows | `client/lib/chat/optimisticMessages.ts` | attachments only, `_failed` with no retry |
| Chat cache | `client/lib/chatCache.ts` | already IndexedDB, so the outbox has a home |

The two durable queues are keyed on a **domain row** — one media row is one
job. That is what makes them idempotent, and a generic key cannot express it,
so they stay as they are. The new queue serves work with no row of its own to
hang on, and borrows their columns, their backoff and their locking so this
codebase has one pattern for durable work rather than three.

## Stage 1 — the queue (this PR)

`server/migrations/20261207_000116_job_queue.sql`

- `job_queue`: `kind`, `job_key`, `payload`, `status`, `attempts`,
  `max_attempts`, `available_at`, `locked_until`, `last_error`, `completed_at`.
- `claim_jobs(kinds, batch, lease)` — oldest due first, leased,
  `for update skip locked`, so a second instance is safe. A job whose lease ran
  out is claimed again, which is how work lost to a deploy comes back.
- `finish_job(id)`, `retry_job(id, error)` — backoff `30s` doubling to an hour,
  then `dead`.
- RLS on, `service_role` only, every function with a pinned `search_path`.

`server/lib/jobQueue.js`

- `enqueue(supabase, kind, { key, payload, runAt, maxAttempts })`. Never
  throws: queuing work is not worth failing the request it came from.
- `registerHandler(kind, fn)`; the worker claims registered kinds only, so a
  half-deployed instance does not eat jobs it cannot run.
- `runDueJobs(supabase)` on `scheduleJob('Queued jobs', …)`, every 15s. A
  handler's failure is that job's failure, never the run's.
- Completed rows are pruned after a week. Dead rows stay — they are the record.

**Two properties to hold on to.**

*At-least-once.* A handler that finished but whose `finish_job` did not land
runs again when its lease expires. Every handler must therefore be idempotent.
The guards downstream already are: `notifications.event_key` is described in
`server/lib/notifications.js` as exactly this boundary, and
`support_ticket_replies.idempotency_key` does the same job.

*No plaintext in payloads.* Messages are encrypted at rest
(`server/lib/messageEncryptionService.js`). A payload carries a message **id**;
the handler re-reads and decrypts. A payload holding the body would make
`job_queue` a plaintext copy of every chat.

`attempts` counts up on the **claim**, not on the failure, so a job that takes
the process down with it still runs out of attempts instead of looping for
ever.

Dead jobs are counted on the admin Overview, so queued work that gave up is
visible rather than silent.

## Stage 2 — the chat path onto it (done)

Scope is deliberately the chat path and nothing else: the clearest win, the
smallest regression surface, and it proves the queue on real traffic before
anything else depends on it. Five kinds, registered in `server/lib/chatJobs.js`:

| Kind | Key | Was |
|---|---|---|
| `chat:notify` | `message:<id>` | three round trips **awaited** before the 201 |
| `chat:enforce-message` | `message:<id>` | `void enforcement.checkMessage(…)` |
| `chat:enforce-reports` | `report:<id>` | `void enforcement.checkAccountReports(…)` |
| `chat:enforce-conversation` | `conversation:<id>` | `void enforcement.noteConversationStarted(…)` |
| `chat:attachment-cleanup` | `attachment:<id>` | `.catch(console.error)` |

**The notification was three round trips, not two.** The route looked up
`profiles.full_name`, then `notifyNewMessage` looked up
`profiles.message_notifications`, then inserted. All three sat between the
message being saved and the person seeing it. The job does all three now.

**Two things this plan had wrong, found while reading the code.**

*Enforcement needed more than queuing.* Every rule is wrapped in `guard`, which
logs a failure and returns normally. Queued as it stood, a failed rule would be
marked completed and never retried — the queue would have bought nothing. So
`guard` now also exposes `.raw`, the same check without that guard, and the job
handlers call that. Existing callers are untouched and still never break their
request.

*The delivery receipts should not be queued.* `markDelivered` is one bulk
update that only ever fills a null `delivered_at`, so the next inbox load or
chat open sets anything it misses — it mends itself, and a lost one costs
nothing. Queuing it would mean a job row for every chat read, and a key held for
a week would block the next real receipt. What it *was* doing wrong was sitting
inside the thread route's `Promise.all`, so opening a chat waited for it. It is
now started and not awaited, as the inbox route already did.

**No message text in a payload.** `checkMessage` takes the message body, so the
payload carries the id and the handler reads the row back and decrypts it. A row
it cannot decrypt ends the job rather than retrying to death.

The send response's `notification: { persisted }` became
`notification: { queued }`. Nothing read either field.

Still fired and forgotten, each worth its own change: `autoReply`'s away state
(the Elie path is fragile — see the Elie production-readiness notes),
`photoVariants`' `queueTail` (CPU-bound, and building a variant on first view is
already a correct fallback), and the admin, verification and support notices
outside chat.

## Stage 3 — the chat send outbox (done)

**The migration must land before the outbox ever drains**, or a retry of a send
that actually succeeded posts the message twice.

`20261208_000117_chat_client_keys.sql` adds `messages.client_key`. The send
route takes a `clientKey`, stores it, and on `23505` returns the message it
already holds — the move `createNotification` already makes for its own
`event_key`.

**The index is on `(sender_id, client_key)`, not on `client_key` alone.** A key
is generated in a browser, so one account must never be able to collide with
another's: with the sender in the index there is no conflict to begin with, and
the read-back is scoped to the sender *and* the conversation, so a key somebody
else has used finds nothing and the insert's own error stands. Returning a row
found by key alone would have handed one account another's message.

`client/lib/chat/outbox.ts` keeps what is waiting in the chat database, in a new
`outbox` store keyed by `clientKey` (`DB_VERSION` 2 → 3). It shares the one
connection through `openChatDatabase` rather than opening a second one, which
would block at a different version. Sends go oldest first, one at a time, so a
conversation's messages arrive in the order they were typed; a network failure
stops the run and keeps the order, while a message the server refuses (a 4xx
that is not 408 or 429) is reported and dropped, because retrying cannot help.
It drains after a send, on `online`, and once on open for whatever a closed tab
left behind. Entries are held per user, so one account never sends another's.

**Text only.** Attachments keep their existing upload path. Carrying them in the
outbox would mean persisting the `File` blobs themselves, which is a larger
change than this, and they already have optimistic rows and a failed state.

**No new UI, and no retry tap in the end — none was needed.** `uploadSending`
and `uploadFailed` read `_optimistic` and `_failed` and never looked at the
attachment, so a waiting text message already shows the sending clock and a
refused one already shows Failed with Dismiss. A message still retrying stays on
the clock, which is the honest state: it will go when the connection returns.

**What does change for the person:** the composer clears the moment they press
send, rather than when the server accepts. That is the point of an outbox, and
it is the one behaviour worth trying by hand in a preview.

## Risks

- **Double-send.** Stage 3's unique index is the only thing standing between a
  retry and a duplicate message. It ships first, in its own migration.
- **Poison jobs.** Bounded by `max_attempts`, then dead and counted on the
  Overview, rather than retried forever.
- **More than one instance.** Correctness comes from the claim, not the timer:
  `scheduleJob`'s non-overlap guard is per process, `for update skip locked` is
  not.
- **Table growth.** Pruned weekly by the worker.
- **A queue that is down.** `enqueue` never throws, so a broken queue degrades
  to today's behaviour (the work is not done) instead of failing sends.
