-- The server's durable job queue: work a request must not wait for, and must
-- not lose.
--
-- Today a chat send notifies inline (a profiles lookup and the notification
-- insert, both before the 201) and hands the rest to `void handler(...)` or
-- `.catch(console.error)` — the enforcement check, delivery receipts,
-- attachment cleanup. A failure or a deploy drops that work and nothing
-- records that it was owed.
--
-- This is one generic queue for it, built the way the two queues already here
-- are built (claim_draft_media_cleanup in 20261018_000040,
-- claim_due_video_finalization in 20261203_000113): the same columns, the same
-- backoff, a lease, and `for update skip locked` so a second instance is safe.
-- Those two stay as they are — their idempotency is a domain row (one media
-- row is one job), which a generic key cannot express — so this serves the
-- work that has no row of its own to hang on.
--
-- At-least-once: a handler that finished but could not be marked finished runs
-- again once its lease expires, so every handler must be idempotent. The
-- guards downstream already are (notifications.event_key,
-- support_ticket_replies.idempotency_key).
--
-- `attempts` counts up when a job is claimed, not when it fails, so a job that
-- takes the process down with it still runs out of attempts instead of looping
-- for ever.
--
-- Payloads name rows. They never carry a message body: chat messages are
-- encrypted at rest (lib/messageEncryptionService.js), and a payload column
-- holding them would be a plaintext copy of every chat.
--
-- Check before running (read only; must return no rows, because the table and
-- its functions are new):
--   select table_name from information_schema.tables
--   where table_schema = 'public' and table_name = 'job_queue';
--   select routine_name from information_schema.routines
--   where routine_schema = 'public'
--     and routine_name in ('claim_jobs', 'finish_job', 'retry_job');

create table if not exists public.job_queue (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  -- The idempotency boundary: one job per kind and key, so a retried request
  -- queues the work once. Null for work that may legitimately repeat.
  job_key text,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'queued'
    check (status in ('queued', 'processing', 'completed', 'dead')),
  attempts integer not null default 0,
  max_attempts integer not null default 5,
  available_at timestamptz not null default now(),
  locked_until timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

comment on column public.job_queue.job_key is
  'One job per kind and key, completed rows included, so a request that runs twice queues the work once. The worker prunes completed rows after a week, which is how long a key is held; work that may legitimately repeat uses null and relies on its own guard.';
comment on column public.job_queue.locked_until is
  'When the current attempt''s lease runs out. A worker that stops mid-job releases it then instead of losing it.';
comment on column public.job_queue.attempts is
  'Counted up when the job is claimed, so a job that crashes its worker still runs out of attempts.';
comment on column public.job_queue.status is
  'queued, processing (leased), completed, or dead — out of attempts and waiting for someone to look (GET /admin/health).';

create unique index if not exists job_queue_kind_key_idx
  on public.job_queue (kind, job_key)
  where job_key is not null;

create index if not exists job_queue_due_idx
  on public.job_queue (available_at, created_at)
  where status in ('queued', 'processing');

create index if not exists job_queue_kind_status_idx
  on public.job_queue (kind, status);

alter table public.job_queue enable row level security;
revoke all on public.job_queue from public, anon, authenticated;
grant all on public.job_queue to service_role;

-- The next jobs due: leased, oldest first, skipping what another instance
-- holds. A job whose lease has run out is claimed again.
create or replace function public.claim_jobs(
  p_kinds text[] default null,
  p_batch_size integer default 10,
  p_lease_seconds integer default 300
)
returns setof public.job_queue
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_batch_size < 1 or p_batch_size > 100 then
    raise exception 'Invalid job batch size' using errcode = '22023';
  end if;
  if p_lease_seconds < 30 or p_lease_seconds > 3600 then
    raise exception 'Invalid job lease' using errcode = '22023';
  end if;

  return query
  with candidates as (
    select j.id
    from public.job_queue j
    where (p_kinds is null or j.kind = any (p_kinds))
      and j.attempts < j.max_attempts
      and (
        (j.status = 'queued' and j.available_at <= now())
        or (j.status = 'processing' and j.locked_until < now())
      )
    order by j.available_at, j.created_at
    for update of j skip locked
    limit p_batch_size
  )
  update public.job_queue j
  set status = 'processing',
      attempts = j.attempts + 1,
      locked_until = now() + make_interval(secs => p_lease_seconds),
      updated_at = now()
  from candidates c
  where j.id = c.id
  returning j.*;
end;
$$;

-- Done. Null when this job was not the caller's to finish (its lease had
-- already passed to someone else), which the worker logs and leaves alone.
create or replace function public.finish_job(p_id uuid)
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $$
  update public.job_queue
  set status = 'completed',
      completed_at = now(),
      locked_until = null,
      last_error = null,
      updated_at = now()
  where id = p_id and status = 'processing'
  returning true;
$$;

-- Failed: queued again after a backoff (30s doubling to an hour, as
-- retry_draft_media_cleanup does it), or dead once the attempts are used up.
-- Returns the status it left the job in.
create or replace function public.retry_job(p_id uuid, p_error text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_job public.job_queue%rowtype;
begin
  select * into v_job from public.job_queue where id = p_id for update;
  if not found then
    return null;
  end if;

  if v_job.attempts >= v_job.max_attempts then
    update public.job_queue
    set status = 'dead', locked_until = null, last_error = left(p_error, 1000), updated_at = now()
    where id = p_id;
    return 'dead';
  end if;

  update public.job_queue
  set status = 'queued',
      locked_until = null,
      available_at = now() + make_interval(secs => least(3600, 30 * (2 ^ least(v_job.attempts, 7))::integer)),
      last_error = left(p_error, 1000),
      updated_at = now()
  where id = p_id;
  return 'queued';
end;
$$;

revoke all on function public.claim_jobs(text[], integer, integer) from public, anon, authenticated;
revoke all on function public.finish_job(uuid) from public, anon, authenticated;
revoke all on function public.retry_job(uuid, text) from public, anon, authenticated;
grant execute on function public.claim_jobs(text[], integer, integer) to service_role;
grant execute on function public.finish_job(uuid) to service_role;
grant execute on function public.retry_job(uuid, text) to service_role;
