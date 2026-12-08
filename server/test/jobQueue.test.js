'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const jobQueue = require('../lib/jobQueue');
const { fakeSupabase } = require('./helpers/fakeSupabase');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const MIGRATION = 'migrations/20261207_000116_job_queue.sql';

/**
 * The three queue functions over the fake client's rows, so the worker's own
 * contract can be tested without Postgres. The SQL they stand for is checked
 * by shape below and runs for real only once the migration is applied.
 */
function queueRpc(db) {
  const rows = () => (db.tables.job_queue = db.tables.job_queue || []);
  const find = (id) => rows().find((r) => r.id === id);
  return {
    claim_jobs: ({ p_kinds, p_batch_size, p_lease_seconds }) => {
      const now = Date.now();
      return rows()
        .filter((r) => (!p_kinds || p_kinds.includes(r.kind))
          && r.attempts < r.max_attempts
          && ((r.status === 'queued' && Date.parse(r.available_at) <= now)
            || (r.status === 'processing' && Date.parse(r.locked_until) < now)))
        .sort((a, b) => Date.parse(a.available_at) - Date.parse(b.available_at))
        .slice(0, p_batch_size)
        .map((r) => Object.assign(r, {
          status: 'processing',
          attempts: r.attempts + 1,
          locked_until: new Date(now + p_lease_seconds * 1000).toISOString(),
        }));
    },
    finish_job: ({ p_id }) => {
      const row = find(p_id);
      if (!row || row.status !== 'processing') return null;
      Object.assign(row, { status: 'completed', completed_at: new Date().toISOString(), locked_until: null, last_error: null });
      return true;
    },
    retry_job: ({ p_id, p_error }) => {
      const row = find(p_id);
      if (!row) return null;
      if (row.attempts >= row.max_attempts) {
        Object.assign(row, { status: 'dead', locked_until: null, last_error: p_error });
        return 'dead';
      }
      const backoff = Math.min(3600, 30 * (2 ** Math.min(row.attempts, 7)));
      Object.assign(row, {
        status: 'queued',
        locked_until: null,
        available_at: new Date(Date.now() + backoff * 1000).toISOString(),
        last_error: p_error,
      });
      return 'queued';
    },
  };
}

/** A fake client with the queue table and its functions, and no handlers left over. */
function queueDb(jobs = []) {
  jobQueue._handlers.clear();
  jobQueue._resetPruneClock();
  const db = fakeSupabase({ job_queue: jobs });
  const rpcs = queueRpc(db);
  db.rpc = (name, args) => Promise.resolve({ data: rpcs[name](args), error: null });
  return db;
}

/** The defaults the table gives a row, which the fake client does not. */
const queued = (kind, overrides = {}) => ({
  kind, job_key: null, payload: {}, status: 'queued', attempts: 0, max_attempts: 5,
  available_at: new Date(Date.now() - 1000).toISOString(), locked_until: null,
  created_at: new Date().toISOString(), ...overrides,
});

test('enqueue: stores the work, and the same kind and key only once', async () => {
  jobQueue._handlers.clear();
  const db = fakeSupabase({ job_queue: [] }, { unique: { job_queue: ['job_key'] } });

  const id = await jobQueue.enqueue(db, 'chat:notify', { key: 'message:M1', payload: { messageId: 'M1' } });
  assert.ok(id, 'the job was queued');
  assert.equal(db.tables.job_queue.length, 1);
  assert.equal(db.tables.job_queue[0].kind, 'chat:notify');
  assert.deepEqual(db.tables.job_queue[0].payload, { messageId: 'M1' });

  // The request ran twice: the work is owed once.
  assert.equal(await jobQueue.enqueue(db, 'chat:notify', { key: 'message:M1', payload: { messageId: 'M1' } }), null);
  assert.equal(db.tables.job_queue.length, 1, 'the duplicate was not stored');
});

test('enqueue: a broken queue never fails the request that queued the work', async () => {
  jobQueue._handlers.clear();
  const db = fakeSupabase({ job_queue: [] });
  db.from = () => ({
    insert: () => ({ select: () => ({ single: () => Promise.resolve({ data: null, error: { code: '08006', message: 'connection failed' } }) }) }),
  });
  assert.equal(await jobQueue.enqueue(db, 'chat:notify', { key: 'message:M1' }), null, 'it resolves instead of throwing');
});

test('enqueue: work can be queued for later', async () => {
  jobQueue._handlers.clear();
  const db = fakeSupabase({ job_queue: [] });
  const runAt = Date.now() + 60_000;
  await jobQueue.enqueue(db, 'chat:away', { key: 'conversation:C1', runAt });
  assert.equal(db.tables.job_queue[0].available_at, new Date(runAt).toISOString());
});

test('the worker runs due work, marks it done and leaves other kinds alone', async () => {
  const db = queueDb([queued('chat:notify', { id: 'J1', payload: { messageId: 'M1' } }), queued('other:kind', { id: 'J2' })]);
  const ran = [];
  jobQueue.registerHandler('chat:notify', async (payload) => { ran.push(payload.messageId); });

  const summary = await jobQueue.runDueJobs(db);
  assert.deepEqual(ran, ['M1']);
  assert.deepEqual(summary, { claimed: 1, completed: 1, retried: 0, dead: 0 });
  assert.equal(db.tables.job_queue.find((r) => r.id === 'J1').status, 'completed');
  assert.equal(db.tables.job_queue.find((r) => r.id === 'J2').status, 'queued', 'no handler, so it was not claimed');
});

test('the worker claims nothing when no handler is registered', async () => {
  const db = queueDb([queued('chat:notify', { id: 'J1' })]);
  assert.deepEqual(await jobQueue.runDueJobs(db), { claimed: 0, completed: 0, retried: 0, dead: 0 });
  assert.equal(db.tables.job_queue[0].status, 'queued');
});

test('a failed job is queued again with a backoff, and one bad job does not stop the rest', async () => {
  const db = queueDb([queued('chat:notify', { id: 'J1', payload: { messageId: 'BAD' } }), queued('chat:notify', { id: 'J2', payload: { messageId: 'M2' } })]);
  const ran = [];
  jobQueue.registerHandler('chat:notify', async (payload) => {
    if (payload.messageId === 'BAD') throw new Error('notification insert failed');
    ran.push(payload.messageId);
  });

  const summary = await jobQueue.runDueJobs(db);
  assert.deepEqual(ran, ['M2'], 'the good job still ran');
  assert.deepEqual(summary, { claimed: 2, completed: 1, retried: 1, dead: 0 });

  const failed = db.tables.job_queue.find((r) => r.id === 'J1');
  assert.equal(failed.status, 'queued');
  assert.equal(failed.attempts, 1);
  assert.equal(failed.last_error, 'notification insert failed');
  assert.ok(Date.parse(failed.available_at) > Date.now(), 'it waits before the next attempt');
  assert.equal(db.tables.job_queue.find((r) => r.id === 'J2').status, 'completed');
});

test('work that used up its attempts goes dead instead of retrying for ever', async () => {
  const db = queueDb([queued('chat:notify', { id: 'J1', attempts: 4, max_attempts: 5 })]);
  jobQueue.registerHandler('chat:notify', async () => { throw new Error('still failing'); });

  const summary = await jobQueue.runDueJobs(db);
  assert.deepEqual(summary, { claimed: 1, completed: 0, retried: 0, dead: 1 });
  const dead = db.tables.job_queue[0];
  assert.equal(dead.status, 'dead');
  assert.equal(dead.last_error, 'still failing');

  // Dead work is not claimed again: it waits for someone to look at it.
  assert.equal((await jobQueue.runDueJobs(db)).claimed, 0);
});

test('a job whose worker stopped mid-run is claimed again once its lease is up', async () => {
  const db = queueDb([queued('chat:notify', {
    id: 'J1', status: 'processing', attempts: 1,
    locked_until: new Date(Date.now() - 1000).toISOString(),
  })]);
  let ran = 0;
  jobQueue.registerHandler('chat:notify', async () => { ran += 1; });

  assert.equal((await jobQueue.runDueJobs(db)).completed, 1);
  assert.equal(ran, 1, 'the lost work ran instead of being dropped');
  assert.equal(db.tables.job_queue[0].attempts, 2);
});

test('a lease still held by another worker is left alone', async () => {
  const db = queueDb([queued('chat:notify', {
    id: 'J1', status: 'processing', attempts: 1,
    locked_until: new Date(Date.now() + 60_000).toISOString(),
  })]);
  jobQueue.registerHandler('chat:notify', async () => { throw new Error('this must not run'); });
  assert.equal((await jobQueue.runDueJobs(db)).claimed, 0);
});

test('work that finished but could not be recorded is left for its lease, not retried now', async () => {
  const db = queueDb([queued('chat:notify', { id: 'J1' })]);
  const rpc = db.rpc;
  db.rpc = (name, args) => (name === 'finish_job'
    ? Promise.resolve({ data: null, error: { message: 'connection lost' } })
    : rpc(name, args));
  jobQueue.registerHandler('chat:notify', async () => {});

  const summary = await jobQueue.runDueJobs(db);
  assert.deepEqual(summary, { claimed: 1, completed: 0, retried: 0, dead: 0 }, 'not counted as a failure either');
  assert.equal(db.tables.job_queue[0].status, 'processing', 'its lease decides, so the handler runs again');
});

test('completed work is pruned after a week; dead work is kept', async () => {
  const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
  const db = queueDb([
    queued('chat:notify', { id: 'OLD', status: 'completed', completed_at: old }),
    queued('chat:notify', { id: 'RECENT', status: 'completed', completed_at: new Date().toISOString() }),
    queued('chat:notify', { id: 'DEAD', status: 'dead' }),
  ]);
  jobQueue.registerHandler('chat:notify', async () => {});

  await jobQueue.runDueJobs(db);
  const ids = db.tables.job_queue.map((r) => r.id);
  assert.deepEqual(ids.sort(), ['DEAD', 'RECENT'], 'only the week-old completed row went');
});

test('the run is described for the job log only when it did something', async () => {
  assert.equal(jobQueue.describeRun({ claimed: 0, completed: 0, retried: 0, dead: 0 }), null);
  assert.equal(
    jobQueue.describeRun({ claimed: 3, completed: 2, retried: 1, dead: 0 }),
    'Ran 3 queued job(s): 2 done, 1 to retry, 0 dead.',
  );
});

test('the migration leases, backs off, skips locked rows and is server-only', () => {
  const sql = read(MIGRATION);
  assert.match(sql, /create table if not exists public\.job_queue/);
  assert.match(sql, /check \(status in \('queued', 'processing', 'completed', 'dead'\)\)/);
  // One job per kind and key: the idempotency boundary enqueue relies on.
  assert.match(sql, /create unique index if not exists job_queue_kind_key_idx\s+on public\.job_queue \(kind, job_key\)\s+where job_key is not null/);
  // More than one instance must be safe.
  assert.match(sql, /for update of j skip locked/);
  // Attempts count up on the claim, so a job that crashes its worker still runs out.
  assert.match(sql, /set status = 'processing',\s+attempts = j\.attempts \+ 1,\s+locked_until = now\(\) \+ make_interval\(secs => p_lease_seconds\)/);
  // The same backoff as retry_draft_media_cleanup.
  assert.match(sql, /least\(3600, 30 \* \(2 \^ least\(v_job\.attempts, 7\)\)::integer\)/);
  assert.match(sql, /if v_job\.attempts >= v_job\.max_attempts then/);
  assert.match(sql, /alter table public\.job_queue enable row level security/);
  assert.match(sql, /revoke all on public\.job_queue from public, anon, authenticated/);
  assert.match(sql, /grant all on public\.job_queue to service_role/);
  for (const fn of ['claim_jobs\\(text\\[\\], integer, integer\\)', 'finish_job\\(uuid\\)', 'retry_job\\(uuid, text\\)']) {
    assert.match(sql, new RegExp(`revoke all on function public\\.${fn} from public, anon, authenticated`));
    assert.match(sql, new RegExp(`grant execute on function public\\.${fn} to service_role`));
  }
  for (const fn of ['claim_jobs', 'finish_job', 'retry_job']) {
    assert.match(sql, new RegExp(`create or replace function public\\.${fn}\\(`));
    assert.match(sql, new RegExp(`${fn}[\\s\\S]*?set search_path = public, pg_temp`), `${fn} pins its search_path`);
  }
});

test('the server runs the worker on the job timer', () => {
  const server = read('server.js');
  assert.match(server, /const jobQueue = require\('\.\/lib\/jobQueue'\);/);
  assert.match(server, /scheduleJob\('Queued jobs', \{ first: 20 \* 1000, every: 15 \* 1000 \},\s*\(\) => jobQueue\.runDueJobs\(supabaseAdmin\), jobQueue\.describeRun\)/);
});

test('the health panel counts work that gave up', () => {
  const health = read('lib/adminHealth.js');
  assert.match(health, /count\(\(\) => head\('job_queue'\)\.eq\('status', 'dead'\)\)/);
  assert.match(health, /return \{ failedEmails,[^}]*deadJobs \}/);
});
