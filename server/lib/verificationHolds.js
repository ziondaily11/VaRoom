'use strict';

// Host verification, step 3: a clean record (docs/host-verification/PLAN.md,
// migration 000105). A hold pauses a verified host's marks: profiles.verified
// is false while any hold lasts, and true again when the last one ends.
// Holds start when an admin upholds a report about the host or their listing
// (fraud or scam: until an admin lifts it; otherwise 90 days), while 3 or
// more reviews average below 4.0, and while the account is suspended or
// disabled. Only verified (or already paused) hosts get holds.

// Loaded when used, so this module loads without database credentials.
const createNotification = (...args) => require('./notifications').createNotification(...args);

const DAY_MS = 86400000;
const REPORT_HOLD_DAYS = 90;
const MIN_REVIEWS = 3;
const MIN_AVERAGE = 4;
/** Report reasons that mean fraud or a scam: the listing form's and the chat form's. */
const SCAM_REASONS = ['fraudulent', 'Spam or scam'];
const COLUMNS = 'id,host_id,cause,source_id,reason,until,created_at,lifted_at,lift_reason';

class HoldError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const day = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Nairobi' });
const UNTIL = { rating: 'until your reviews average 4.0 again', account: 'while your account is restricted' };

const notify = (db, hostId, type, title, message, id) => createNotification({
  supabase: db, recipientUserId: hostId, type, title, message, relatedEntityType: 'verification', relatedEntityId: id, eventKey: `${type}:${id}`,
}).catch((error) => console.error('Verification hold notice failed:', error.message));

async function activeHolds(db, hostId) {
  const { data, error } = await db.from('verification_holds').select(COLUMNS).eq('host_id', hostId).is('lifted_at', null).order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

/** Starts a hold on a verified (or already paused) host; returns it, or null when nothing changed. */
async function pause(db, hostId, { cause, sourceId = null, reason, until = null }) {
  const [{ data: profile, error }, holds] = await Promise.all([db.from('profiles').select('id,verified').eq('id', hostId).maybeSingle(), activeHolds(db, hostId)]);
  if (error) throw error;
  if (!profile || (!profile.verified && !holds.length)) return null;
  if (holds.some((hold) => hold.cause === cause && (hold.source_id || null) === sourceId)) return null;
  const { data: hold, error: insertError } = await db.from('verification_holds').insert({ host_id: hostId, cause, source_id: sourceId, reason, until }).select(COLUMNS).single();
  if (insertError && insertError.code === '23505') return null;
  if (insertError) throw insertError;
  if (profile.verified) {
    const { error: updateError } = await db.from('profiles').update({ verified: false }).eq('id', hostId);
    if (updateError) throw updateError;
  }
  const lasts = until ? `until ${day(until)}` : UNTIL[cause] || 'until our team reviews it';
  await notify(db, hostId, 'verification_paused', 'Your verified marks are paused',
    `${reason} Your verified badge and listing marks are hidden ${lasts}. Contact Support if you think this is a mistake.`, hold.id);
  return hold;
}

/** Ends holds; each host whose last hold ended gets the marks back (unless restore is false). */
async function lift(db, holds, { adminId = null, reason, restore = true }) {
  if (!holds.length) return;
  const { error } = await db.from('verification_holds').update({ lifted_at: new Date().toISOString(), lifted_by: adminId, lift_reason: reason })
    .in('id', holds.map((hold) => hold.id)).is('lifted_at', null);
  if (error) throw error;
  if (!restore) return;
  for (const hostId of new Set(holds.map((hold) => hold.host_id))) {
    if ((await activeHolds(db, hostId)).length) continue;
    const { data, error: updateError } = await db.from('profiles').update({ verified: true }).eq('id', hostId).eq('verified', false).select('id');
    if (updateError) throw updateError;
    if (data && data.length) {
      await notify(db, hostId, 'verification_restored', 'Your verified marks are back', 'Your verified badge and your checked listings’ marks show again.', holds.find((hold) => hold.host_id === hostId).id);
    }
  }
}

/** An admin upheld a report (listing or chat) about this person: a hold if they are a verified host. */
function reportUpheld(db, { hostId, reportId, reason, about }) {
  const subject = about === 'listing' ? 'your listing' : 'you';
  return SCAM_REASONS.includes(reason)
    ? pause(db, hostId, { cause: 'scam_report', sourceId: reportId, reason: `A fraud or scam report about ${subject} was upheld.` })
    : pause(db, hostId, { cause: 'report', sourceId: reportId, reason: `A report about ${subject} was upheld.`, until: new Date(Date.now() + REPORT_HOLD_DAYS * DAY_MS).toISOString() });
}

/** After a review is added, hidden or restored: 3 or more published reviews averaging below 4.0 hold the marks. */
async function checkRating(db, hostId) {
  const { data, error } = await db.from('reviews').select('rating').eq('host_id', hostId).eq('status', 'published');
  if (error) throw error;
  const ratings = (data || []).map((row) => Number(row.rating));
  const average = ratings.reduce((sum, rating) => sum + rating, 0) / (ratings.length || 1);
  const low = ratings.length >= MIN_REVIEWS && average < MIN_AVERAGE;
  const held = (await activeHolds(db, hostId)).filter((hold) => hold.cause === 'rating');
  if (low && !held.length) await pause(db, hostId, { cause: 'rating', reason: `Your reviews average ${average.toFixed(1)} stars, below 4.0.` });
  if (!low && held.length) await lift(db, held, { reason: 'The reviews average 4.0 or higher again.' });
}

/** An account was suspended, disabled or restored (lib/enforcement.js). */
async function accountChanged(db, userId, action) {
  if (action === 'suspended' || action === 'disabled') await pause(db, userId, { cause: 'account', reason: `Your account is ${action}.` });
  if (action === 'restored') await lift(db, (await activeHolds(db, userId)).filter((hold) => hold.cause === 'account'), { reason: 'The account was restored.' });
}

/** The hourly job: timed holds that have ended are lifted. */
async function liftEndedHolds(db, now = new Date()) {
  const { data, error } = await db.from('verification_holds').select(COLUMNS).is('lifted_at', null).not('until', 'is', null).lte('until', now.toISOString());
  if (error) throw error;
  await lift(db, data || [], { reason: 'The pause ended.' });
  return (data || []).length;
}

/** An admin lifts one hold. */
async function liftHold(db, id, { adminId, reason }) {
  const { data: hold, error } = await db.from('verification_holds').select(COLUMNS).eq('id', id).maybeSingle();
  if (error) throw error;
  if (!hold) throw new HoldError(404, 'Pause not found');
  if (hold.lifted_at) throw new HoldError(409, 'This pause has already ended.');
  await lift(db, [hold], { adminId, reason });
  return { ...hold, lifted_at: new Date().toISOString(), lift_reason: reason };
}

/** The admin list: active holds (or ended ones) with their host, newest first. */
async function listHolds(db, active = true) {
  let query = db.from('verification_holds').select(COLUMNS).order('created_at', { ascending: false }).limit(100);
  query = active ? query.is('lifted_at', null) : query.not('lifted_at', 'is', null);
  const { data, error } = await query;
  if (error) throw error;
  const rows = data || [];
  if (!rows.length) return [];
  const { data: hosts, error: hostError } = await db.from('profiles').select('id,full_name,username,avatar_url').in('id', [...new Set(rows.map((row) => row.host_id))]);
  if (hostError) throw hostError;
  return rows.map((row) => ({ ...row, host: (hosts || []).find((item) => item.id === row.host_id) || null }));
}

/** Runs a hold change after the action that caused it, never failing that action. */
const quietly = (promise) => Promise.resolve(promise).catch((error) => console.error('Verification hold failed:', error.message));

module.exports = { SCAM_REASONS, HoldError, activeHolds, pause, lift, reportUpheld, checkRating, accountChanged, liftEndedHolds, liftHold, listHolds, quietly };
