'use strict';

const supabaseAdmin = require('./supabaseClient');
const { effectiveStatus } = require('./enforcement');

// Suspension is deliberately a capability restriction, not an authentication
// restriction. Suspended people keep their normal session and read access.

const SUSPENDED = {
  error: 'Your account is suspended. You can continue browsing VaRoom and contact Support to submit an appeal.',
  code: 'ACCOUNT_SUSPENDED',
};

/** Whether any of these accounts may not create activity now (one query). */
async function anySuspended(userIds, admin = supabaseAdmin) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return false;
  const { data, error } = await admin.from('account_controls')
    .select('user_id,status,suspended_until').in('user_id', ids);
  if (error) throw error;
  return (data || []).some((control) => effectiveStatus(control) !== 'active');
}

async function accountCanCreateActivity(userId, admin = supabaseAdmin) {
  return !(await anySuspended([userId], admin));
}

/**
 * Refuses the request when the person acting is suspended, or when they work
 * as a company (lib/team.js actAsHost) and that company is suspended.
 *
 * Takes the acting identity, never a bare id: on an acted-as identity `id` is
 * the company's and `actorId` is the person's, so an id alone would check the
 * wrong account. For a plain session (no X-VaRoom-Host) there is no actorId
 * and this is one query on the person, as before.
 */
async function rejectSuspendedActor(res, actor, admin = supabaseAdmin) {
  if (!actor || typeof actor !== 'object' || !actor.id) {
    throw new TypeError('rejectSuspendedActor needs the acting identity, not an id');
  }
  if (!(await anySuspended([actor.actorId, actor.id], admin))) return false;
  res.status(403).json(SUSPENDED);
  return true;
}

module.exports = { effectiveStatus, anySuspended, accountCanCreateActivity, rejectSuspendedActor, SUSPENDED };
