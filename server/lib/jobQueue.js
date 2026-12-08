'use strict';

// The server's durable job queue: work a request must not wait for and must
// not lose. Queued during the request, run here by one worker on the job timer
// (lib/jobHealth.js), and claimed with a lease, so a deploy or a crash
// mid-job releases the work instead of dropping it.
//
// Built the way the queues it joins are built — claim_draft_media_cleanup,
// claim_due_video_finalization — so this codebase has one pattern for durable
// work and not three (migration 20261207_000116_job_queue.sql).
//
// At-least-once. A handler that finished but whose result could not be
// recorded runs again when its lease expires, so every handler must be
// idempotent; the guards downstream already are (notifications.event_key).
// Payloads name rows and never carry a message body: chat messages are
// encrypted at rest (lib/messageEncryptionService.js).

const BATCH_SIZE = 10;
const LEASE_SECONDS = 300;
const KEEP_COMPLETED_MS = 7 * 24 * 60 * 60 * 1000;
const PRUNE_EVERY_MS = 60 * 60 * 1000;

const handlers = new Map();
let lastPruneAt = 0;

/** Registers the function that runs `kind`. The worker claims registered kinds only. */
const registerHandler = (kind, handler) => handlers.set(kind, handler);

/**
 * Queues work. `key` is the idempotency boundary: one job per kind and key, so
 * a request that runs twice queues it once. Never throws — queuing is not
 * worth failing the request it came from. Resolves with the job's id, or null
 * when the work was already queued or could not be stored.
 */
async function enqueue(supabase, kind, { key = null, payload = {}, runAt = null, maxAttempts = 5 } = {}) {
  const row = { kind, job_key: key, payload, max_attempts: maxAttempts };
  if (runAt) row.available_at = new Date(runAt).toISOString();
  const { data, error } = await supabase.from('job_queue').insert(row).select('id').single();
  if (!error) return data.id;
  // 23505 is the unique (kind, job_key) index: this work is already queued.
  if (error.code !== '23505') {
    console.error(JSON.stringify({ event: 'job_enqueue_failed', kind, job_key: key, error: error.message }));
  }
  return null;
}

/** Records a failed attempt: queued again after a backoff, or dead. */
async function recordFailure(supabase, job, jobError) {
  const message = (jobError && jobError.message) || String(jobError);
  const { data: status, error } = await supabase.rpc('retry_job', { p_id: job.id, p_error: message });
  if (error) {
    console.error(JSON.stringify({ event: 'job_retry_schedule_failed', job_id: job.id, kind: job.kind, error: error.message }));
  }
  console.error(JSON.stringify({
    event: status === 'dead' ? 'job_dead' : 'job_failed',
    job_id: job.id, kind: job.kind, attempt: job.attempts, error: message,
  }));
  return status;
}

/** Completed jobs older than a week. Dead ones stay: they are the record of what was lost. */
async function prune(supabase, now) {
  if (now - lastPruneAt < PRUNE_EVERY_MS) return;
  lastPruneAt = now;
  const { error } = await supabase.from('job_queue').delete()
    .eq('status', 'completed').lt('completed_at', new Date(now - KEEP_COMPLETED_MS).toISOString());
  if (error) console.error(JSON.stringify({ event: 'job_prune_failed', error: error.message }));
}

/**
 * One run of the worker: claims the jobs due for the registered kinds and runs
 * them in turn. A handler's failure is that job's failure and never the run's,
 * so one bad job cannot stop the rest.
 */
async function runDueJobs(supabase, { now = Date.now() } = {}) {
  const summary = { claimed: 0, completed: 0, retried: 0, dead: 0 };
  const kinds = [...handlers.keys()];
  if (!kinds.length) return summary;

  const { data: jobs, error } = await supabase.rpc('claim_jobs', {
    p_kinds: kinds, p_batch_size: BATCH_SIZE, p_lease_seconds: LEASE_SECONDS,
  });
  if (error) throw new Error(`Unable to claim queued jobs: ${error.message}`);
  summary.claimed = (jobs || []).length;

  for (const job of jobs || []) {
    try {
      await handlers.get(job.kind)(job.payload || {}, job);
    } catch (jobError) {
      if (await recordFailure(supabase, job, jobError) === 'dead') summary.dead++;
      else summary.retried++;
      continue;
    }
    const { data: finished, error: finishError } = await supabase.rpc('finish_job', { p_id: job.id });
    if (finishError || !finished) {
      // Done, but not recorded: the lease runs out and the job runs again,
      // which is why handlers are idempotent.
      console.error(JSON.stringify({
        event: 'job_finish_failed', job_id: job.id, kind: job.kind,
        error: finishError ? finishError.message : 'the job was no longer this worker\'s to finish',
      }));
      continue;
    }
    summary.completed++;
  }

  await prune(supabase, now);
  return summary;
}

/** The line to log after a run with something to say (lib/jobHealth.js). */
const describeRun = (summary) => (summary && summary.claimed
  ? `Ran ${summary.claimed} queued job(s): ${summary.completed} done, ${summary.retried} to retry, ${summary.dead} dead.`
  : null);

module.exports = {
  enqueue,
  registerHandler,
  runDueJobs,
  describeRun,
  BATCH_SIZE,
  LEASE_SECONDS,
  _handlers: handlers,
  _resetPruneClock: () => { lastPruneAt = 0; },
};
