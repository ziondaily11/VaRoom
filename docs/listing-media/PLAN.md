# Listing media: uploads that survive the real world

Status: plan, not implemented. Written 2026-12-03 after listing video publication
failed in production and the investigation found that no listing video has ever
reached `ready` in the production database.

This plan covers listing **video and photo uploads** end to end: the bytes
leaving the host's device, the work the server does on them, and what the host
is told while it happens. It is written to be implemented once.

---

## 1. What is broken today

### 1.1 The bug that stops every video

`property_media.duration_seconds` is `integer`. ffmpeg reports a real duration:
`8.53`. [`videoFinalization.js:86`](../../server/lib/videoFinalization.js#L86)
writes it straight through, while `width` and `height` go through an integer
guard. PostgREST rejects it:

```
PATCH property_media {"duration_seconds": 8.53}
→ 22P02  invalid input syntax for type integer: "8.53"
```

The rejection is thrown inside `finishVideo`, caught by its own `catch`, and the
row is marked `failed`. By then the transcode has been uploaded over the
original and the thumbnail written — the R2 timestamps for the venue that
prompted this show `original.mp4` rewritten at 12:28:11, `thumbnail.jpg` at
12:28:12, and the row failed at 12:28:12.73.

So **any video whose length is not a whole number of seconds fails after all the
work has succeeded**, and reports itself as "could not be prepared". Three video
rows have ever existed in the production database; all three are this one video,
all three failed this way. This predates the background-transcode work: the
previous in-request code wrote the same unrounded value.

### 1.2 The disease, which is bigger than the bug

**The browser orchestrates a long-running server job.** Everything else in this
document follows from that one mistake:

| Step | Who owns it today | What that costs |
|---|---|---|
| Bytes to R2 | one presigned `PUT`, up to `VIDEO_MAX_FILE_SIZE_MB` = **500 MB**, no resume, no progress | a stall at 99% restarts at 0% |
| Hand-off to work | `POST .../complete` puts the job on an **in-process promise chain** (`queueTail`) | a restart, deploy or crash loses the job silently |
| Stuck detection | the 6-hourly media cleanup, after a **2-hour** grace | worst case ≈ 8 h before the host is told anything |
| Watching | the browser polls for **4 minutes** (`waitForVideoReady`, 60 × 4 s) | a background tab's timers are throttled; a closed tab watches nothing |
| File ↔ upload identity | a `Map<File, Entry>` **in RAM** | a reload re-uploads and re-transcodes the same video as a new row |
| Publication | **blocked** until the video is `ready` (readiness gate, `promoteListingMedia`, and the SQL function) | one transcode hiccup = a listing that cannot go online |
| Failure | terminal, reasonless, no retry, no notification | "Your video could not be prepared" — preparation the host never asked for |

### 1.3 The scenarios, as they behave today

| Scenario | Today | Required |
|---|---|---|
| Poor connection, upload stalls | the single PUT fails; row stays `pending`, holding one of the listing's two video places for 2 h; retry creates a **new** row | the upload resumes from the last whole chunk R2 holds |
| Connection cuts completely | same, and the host is told "Media upload failed" | the upload resumes when the connection returns, by itself |
| Switches tab, returns in an hour | the 4-minute poll gave up long ago → "could not be prepared", for a video that may be `ready` | the page reads the true state from the server and shows it |
| Closes the browser, returns tomorrow | the RAM map is gone; the restored draft re-uploads the same file as a second video; two copies on the listing, then the 2-video cap refuses the third attempt | the restored draft recognises its own upload and continues or shows it done |
| Server restarts mid-transcode | row sits at `processing` up to 2 h, then `failed` with no reason, no retry | another instance (or the same one) picks the job back up within a minute |
| Video is genuinely unusable (3 minutes long) | `failed`, no reason given | "This video is 3:07. Listings take videos up to 60 seconds — trim it and upload again." |

### 1.4 Two smaller defects found on the way

- The client refuses videos over **60 s** (`api.ts uploadListingVideo`) while the
  server accepts **90 s** (`VIDEO_MAX_DURATION_SECONDS=90`). One number, in one
  place, used by both.
- `VIDEO_MAX_FILE_SIZE_MB=500` with a single unresumable PUT is not a limit a
  phone on mobile data can reach. It becomes reasonable only once uploads resume.

---

## 2. How the platforms that do this well do it

Four principles, all of which VaRoom currently breaks.

1. **The upload is a resumable session, not a request.** YouTube's upload gives
   the client a session URI it can ask "how many bytes do you have?" and continue
   from. The S3/R2 equivalent is a **multipart upload**: the list of parts R2
   already holds *is* the durable resume point, and it is authoritative no matter
   which device or tab asks.
2. **Processing is server-owned and durable.** Once the bytes land, the job
   belongs to the backend: a queue with leases, retries and a dead letter.
   Closing the tab changes nothing. YouTube says so out loud — "you can close
   this page, we'll tell you when it's done".
3. **Publication is decoupled from processing.** YouTube publishes a video while
   it is still encoding; the low-resolution rendition appears first and the rest
   follow. Nothing about the *page* waits for the encoder.
4. **State is addressable and honest.** Every upload has a status you can look at
   at any moment, which survives reloads, distinguishes "working on it" from
   "this file will never work", and names the reason in the second case.

VaRoom does not need YouTube's infrastructure to follow its rules. It has
Postgres (durable state), an established in-process scheduler
(`lib/jobHealth.js scheduleJob`, already running 14 jobs), R2 multipart (S3
API), and an in-app notification system. That is enough.

---

## 3. The design

### Part A — Identity: one picked file is one media row, for ever

The root of every duplicate, every wasted transcode and every "maximum video
limit" refusal is that nothing durable ties the host's picked file to the row it
created. Photos already solved this: `listing_photos.source_fingerprint` is
`name|size|lastModified`, unique per listing. Videos get the same.

- Add `property_media.source_fingerprint`, unique per listing among live rows.
- `POST /videos/upload-init` becomes **idempotent**: given a fingerprint that
  already has a live row on this listing, it returns *that* row — with its
  status and, when the upload is unfinished, its resume information — instead of
  creating a second one.
- The server draft already stores the identity of every picked file
  (`draft_media_upload_sessions`, and `media_metadata` on the draft row carries
  `name`, `type`, `size`, `lastModified`). So the mapping is reconstructible on
  any device, with or without the browser's IndexedDB copy.

This single change answers reload, tab close, browser close, double-click,
retry, and "I came back tomorrow" — they all converge on one row. It also makes
the two-video cap mean *two videos* rather than *two attempts*.

### Part B — The upload resumes

- `upload-init` creates an R2 **multipart upload** (8 MB parts) and stores its
  R2 `upload_id` and part size on the media row, then returns presigned URLs for
  the parts.
- The client uploads parts with bounded concurrency (2–3), retrying each part
  with exponential backoff and jitter; a failed part costs one part.
- `GET /videos/:mediaId/resume` lists the parts R2 already holds and returns
  **fresh** presigned URLs for the missing ones (the old ones expire in 30
  minutes; a resume an hour later needs new ones). The client resumes from the
  first missing part, reading the bytes from the File it restored out of
  IndexedDB.
- `complete` completes the multipart upload, then enqueues finalization.
- Real progress for free: parts completed / parts total, which is what the
  wizard shows. No fetch-progress tricks needed.
- The media cleanup gains one duty: **abort multipart uploads** abandoned beyond
  the draft retention, so orphaned parts do not sit in R2 being billed.

Photos keep the single PUT — they are shrunk client-side to a megabyte or two —
but gain the same retry-with-backoff wrapper and the same fingerprint identity,
so a reload never re-sends bytes R2 already has.

### Part C — Finalization is a durable job, not a promise chain

Replace the in-process `queueTail` with a leased queue in the table that already
holds the work:

- New columns: `processing_attempts`, `processing_started_at` (the lease),
  `processing_error_code`, `processing_error_detail`, `next_attempt_at`.
- `complete` marks the row due (`status = 'processing'`, `next_attempt_at = now()`)
  and returns immediately. It does not start work.
- `scheduleJob('Video finalization', { every: 30_000 })` claims one due row at a
  time with a lease — extend the existing `claim_property_video_finalization`
  RPC to take and stamp the lease — runs `finishVideo`, and releases it. One
  video at a time per instance, as now; safe if Render ever runs two instances,
  because the claim is a single atomic statement.
- A lease older than **5 minutes** with no completion is reclaimed and retried.
  That is the restart case, handled in minutes by the job that does the work,
  not in hours by a cleanup sweep.
- Retries: 3 attempts at 1 min, 5 min, 20 min, then terminal `failed`.
- **Failures are classified**, because that is what makes the message honest:
  - *transient* — R2 read failure, ffmpeg killed, process restart, database
    error (**this is where today's `8.53` bug would have landed, and it would
    have retried for ever instead of lying**) → retry, host sees "still
    preparing".
  - *permanent* — longer than the limit, no video stream, unreadable container →
    `failed` with a code and a sentence the host can act on. No retry.
- Idempotent by construction: the work reads `storage_key` and writes `ready`
  only `where id = … and status = 'processing'`, so a double-claim cannot double-write.
- And the actual bug: the duration is rounded (`Math.round`) through the same
  integer guard `width` and `height` use, and the limit check keeps using the
  real value.

### Part D — Publishing never waits for a transcode

- Remove the publish-time readiness gate for video
  ([`listingRoutes.js:644`](../../server/routes/listingRoutes.js#L644)) and
  `promoteListingMedia`'s throw for in-flight video. A listing goes online with
  the media it has.
- **The finalizer promotes its own video.** When a video becomes `ready` and its
  listing is already published, the finalizer copies `drafts/videos/…` →
  `videos/…`, switches the keys and sets `visibility = 'public'` — exactly what
  publication does today. Without this the video keeps a draft key on a live
  listing and the 7-day draft cleanup deletes the object out from under it.
- Guest-facing reads already require `status = 'ready'` and
  `visibility = 'public'` (`listingRoutes.js:152`, `:550`, `:578`), so a
  processing video is simply not on the listing yet, and appears when it is
  done. No read-path change.
- The media rule from #860 stands: five photos **or** a ready video. A listing
  never goes online with no visible media at all; a video-only listing has its
  publication **queued** rather than refused (§8, decision 2), so the host still
  does not wait.
- The SQL function `activate_listing_with_entitlement` gets the same treatment
  as the JS path (it is migration 000112's gate, narrowed again to nothing).

### Part E — State the host can see, from wherever they are

- On load the wizard reads the listing's media from the server
  (`GET /properties/:id/media`, already exists) and reconciles it with the
  restored files by fingerprint. After any reload, tab switch or browser
  restart, the host sees the truth: "4 of 5 photos uploaded", "video uploading
  62%", "video being prepared", "video on the listing".
- Polling that respects the browser: poll while the tab is visible, stop on
  `visibilitychange`, resume on focus, and back off 2 s → 5 s → 15 s → 30 s.
  There is no deadline, because the state lives on the server; the page simply
  reads it when it is looked at.
- Publishing returns as soon as the listing is online. The wizard says the video
  is still being prepared and that the page can be left.
- **A notification when the work finishes unwatched**: `listing_video_ready`
  ("Your video is on The Atrium at Westside") or `listing_video_failed` with the
  reason and what to do. `notifications.type` has no check constraint and
  `createNotification` already dedupes by event key, so this needs no migration.
- Retry is a button on the media item, not a republish of the whole listing.

### Part F — The words

"Your video could not be prepared" goes. Every state gets a sentence that says
what is happening, whose turn it is, and what to do next:

| State | What the host reads |
|---|---|
| uploading | "Uploading your video — 62%. You can carry on filling in the listing." |
| upload interrupted | "Your video upload paused. It will continue by itself." |
| processing | "Getting your video ready — usually about a minute. You can leave this page; we'll add it to the listing when it's done." |
| transient failure, retrying | "Still getting your video ready." (nothing is wrong yet) |
| too long | "This video is 1:48. Listings take videos up to 60 seconds — trim it and upload again." |
| unreadable | "This file isn't a video we can read. MP4 or MOV from your phone's camera works best." |
| ready, listing live | "Your video is on the listing." |

And the generic "Media upload failed…" carries the server's actual reason.

---

## 4. Data model

One migration, used by Parts A, C and D. No table is created; no column is
dropped; nothing is rewritten.

```sql
alter table public.property_media
  add column if not exists source_fingerprint text,
  add column if not exists multipart_upload_id text,
  add column if not exists multipart_part_size integer,
  add column if not exists processing_attempts integer not null default 0,
  add column if not exists processing_started_at timestamptz,
  add column if not exists processing_error_code text,
  add column if not exists processing_error_detail text,
  add column if not exists next_attempt_at timestamptz;

-- Publication the host asked for while the only media was still being prepared
-- (§8, decision 2). The finalizer completes it when the video is ready.
alter table public.listings
  add column if not exists publish_when_media_ready timestamptz;

create unique index if not exists property_media_listing_fingerprint_key
  on public.property_media (property_id, source_fingerprint)
  where source_fingerprint is not null and deleted_at is null;

create index if not exists property_media_due_idx
  on public.property_media (next_attempt_at)
  where status = 'processing' and deleted_at is null;
```

Plus `create or replace` on two functions: `claim_property_video_finalization`
(lease-aware, and able to reclaim an expired lease) and
`activate_listing_with_entitlement` (the media gate, narrowed as in Part D).

`duration_seconds` stays `integer`. Widening it to `numeric` would keep `8.53`,
but durations only ever render as `0:09`, so it buys a migration and nothing else.

---

## 5. Stages

Each stage is shippable, verifiable, and not undone by the next.

| # | Stage | Scope | Migration |
|---|---|---|---|
| 1 | **Make video publishing work tonight** — *done: #870* | round the duration through the integer guard; one fixture with a fractional duration; 90 seconds held only by the server and carried to the wizard | none |
| 2 | **Identity and durable finalization** — *done: #873, #876, #878* | Parts A, C and D: fingerprint identity, idempotent `upload-init`, leased queue with retries and classification, promote-on-finish, publication decoupled | 000113, 000114 |
| 3 | **Resumable upload** — *done: #880* | Part B: multipart, resume endpoint, per-part retry, real progress, abandoned-multipart cleanup | 000115 |
| 4 | **The host's view** — *done, PR pending* | Parts E and F: server reconciliation on load, visibility-aware polling, notifications, per-item retry, all the wording | none |

Stage 1 is a handful of lines and goes out on its own, because a host cannot
publish a video listing until it lands. Stages 2–4 are the plan proper.

## 6. Files

**Server:** `lib/videoFinalization.js` (the queue becomes a claim/lease loop),
`lib/videoEntitlement.js` (status sets, shared limits), `lib/mediaStorageService.js`
(multipart create/sign/list/complete/abort), `lib/listingMediaPromotion.js`
(promotion callable for one finished video), `routes/videoRoutes.js`
(idempotent init, resume, complete), `routes/listingRoutes.js` (publication
gate), `lib/videoCleanup.js` (abort abandoned multiparts; the 2-hour stuck sweep
becomes a backstop, not the mechanism), `server.js` (the new job),
`lib/notifications.js` callers, one migration.

**Client:** `lib/listWizard/api.ts` (multipart upload, resume, status),
`lib/listWizard/mediaUploads.ts` (reconcile against the server, resume,
per-part retry), `pages/list.tsx` (state, wording, per-item retry),
`components/listWizard/MediaPicker.tsx` (progress and state per item).

**Tests:** fractional-duration fixture; a finalization that fails transiently
and succeeds on retry; a lease reclaimed after a simulated restart; an
`upload-init` repeated with the same fingerprint returning the same row; a
resume with parts 1 and 3 present; publication with a processing video, then the
video arriving afterwards and being promoted; a permanent failure carrying its
reason to the host.

## 7. Risks, and what this does not do

- **Promotion after publication** is the subtlest piece: a window exists where a
  live listing holds a draft key. It is closed by promoting inside the same
  finalizer step that sets `ready`, and by the retention job refusing to delete
  a draft object whose media row points at a published listing.
- **Multipart leaves rubbish if abandoned.** Hence the abort sweep; without it
  R2 bills for parts nobody will ever complete.
- **Still one web service.** Transcoding shares a process with requests. The
  leased queue means a restart no longer loses work, which removes the urgency,
  but if video volume grows the same queue moves to a Render background worker
  with no further change to the data model. That is deliberate: this plan makes
  that move cheap rather than making it now.
- Out of scope on purpose: multiple renditions / adaptive streaming, client-side
  transcoding, raising the 500 MB limit, email as well as in-app notification.

## 8. Decisions taken

1. **Length: 90 seconds.** The server already allowed 90 and the client refused
   at 60; the server's number is now the only one, carried to the wizard with
   the host's entitlements. Settled in stage 1.
2. **Publishing while a video is processing: neither waiting nor publishing
   blind.** See below.
3. **Notifications: in VaRoom only.** No email when a video finishes or fails.

### Decision 2 in full — publication is queued, never blocked

Two rules, which between them mean a host is never made to wait and a listing
is never online with nothing to show:

- **The listing has the photos it needs** (five, or three for a restaurant-only
  hotel): it goes online **at once**, and the video joins it when it is ready.
  Nothing is gained by holding a complete listing back for an encoder.
- **The video is the listing's only media**: the host still does not wait.
  Pressing Publish records the intent — `listings.publish_when_media_ready`
  (set to the moment it was asked for) — and the host is free to leave the page.
  The finalizer completes the publication itself the moment the video is ready,
  through the same activation path the route uses, and the host is told in
  VaRoom: "The Atrium at Westside is live."

Why this rather than publishing immediately in both cases: a listing with no
visible media is a bad listing — it sits in Discover showing nothing, and for a
paid niche the days it is paid for would start running while it is empty. The
intent-based version avoids both without putting the host in a waiting room.

Consequences, all of which this plan carries:

- **Paid days start at real activation** (`live_until`, `live_since` are set by
  the activation that actually happens), so a host loses no paid time to an
  encode.
- **Entitlement is re-checked at activation**, not at the moment Publish was
  pressed, because it is the activation that consumes a credit or a plan place.
- **A video that fails permanently clears the intent** and notifies with the
  reason and what to do ("add photos, or upload a shorter video"). The payment
  or credit stays unconsumed, so nothing is lost.
- **The intent is bounded**: not honoured beyond 24 hours. After that the host
  is told the listing is still waiting and is asked to publish again.
- **The host's own actions win.** Editing, pausing or discarding the listing
  clears the intent; a listing the host has since paused is never put online
  behind their back.
