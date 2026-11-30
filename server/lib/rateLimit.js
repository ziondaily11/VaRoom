'use strict';

const crypto = require('crypto');
const { sendError, ERROR_CODES } = require('./apiResponse');
const { visitorIp } = require('./rateLimitKey');

// Rate limits (one server instance, so counters live in memory). Each rule
// allows `limit` requests per `windowMs` per key (an account, a visitor
// address, an email), as a token bucket (GCRA): a full window's worth at once,
// then one every windowMs / limit. One number per key; stale keys pruned.

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

const RULES = {
  apiAccount: { name: 'api-account', limit: 300, windowMs: MINUTE },
  apiVisitor: { name: 'api-visitor', limit: 120, windowMs: MINUTE },
  authEmail: { name: 'auth-email', limit: 1, windowMs: MINUTE },
  resetEmail: { name: 'reset-email', limit: 1, windowMs: MINUTE },
  authAddress: { name: 'auth-address', limit: 10, windowMs: HOUR },
  supportTicket: { name: 'support-ticket', limit: 5, windowMs: HOUR },
  report: { name: 'report', limit: 20, windowMs: HOUR },
  adminAddress: { name: 'admin-address', limit: 300, windowMs: MINUTE },
  adminLogin: { name: 'admin-login', limit: 20, windowMs: 15 * MINUTE },
  adminLoginEmail: { name: 'admin-login-email', limit: 5, windowMs: 15 * MINUTE },
};

function createLimiter(now = Date.now) {
  // `${rule}:${key}` -> the time the bucket is next empty (theoretical arrival time).
  const due = new Map();
  /** Seconds to wait, or 0; `count` books the request when it is allowed. */
  const ask = (rule, key, count) => {
    const id = `${rule.name}:${key}`;
    const at = now();
    const interval = rule.windowMs / rule.limit;
    const next = Math.max(due.get(id) || 0, at);
    const over = next - at - (rule.windowMs - interval);
    if (over > 0) return Math.max(1, Math.ceil(over / 1000));
    if (count) due.set(id, next + interval);
    return 0;
  };
  return {
    /** Seconds to wait if the key is at its limit, else 0 (nothing counted). */
    check: (rule, key) => ask(rule, key, false),
    /** Counts one request; seconds to wait instead if the key is at its limit. */
    take: (rule, key) => ask(rule, key, true),
    prune() {
      const at = now();
      for (const [id, time] of due) if (time <= at) due.delete(id);
    },
    size: () => due.size,
  };
}

// ---------- Who is asking: a signed-in account, or a visitor address ----------

// Supabase signs session tokens with ES256; its public keys are cached and
// fetched again at most every 5 minutes when an unknown key id appears.
function createTokenReader({ supabaseUrl = process.env.SUPABASE_URL, fetchImpl = fetch, now = Date.now } = {}) {
  let keys = new Map();
  let fetchedAt = 0;
  let loading = null;
  const load = () => {
    if (!loading) {
      fetchedAt = now();
      loading = fetchImpl(`${String(supabaseUrl || '').replace(/\/$/, '')}/auth/v1/.well-known/jwks.json`)
        .then((response) => (response.ok ? response.json() : { keys: [] }))
        .then((body) => { keys = new Map((body.keys || []).filter((k) => k.kid && k.kty === 'EC').map((k) => [k.kid, crypto.createPublicKey({ key: k, format: 'jwk' })])); })
        .catch((error) => console.error('Session keys could not load:', error.message))
        .finally(() => { loading = null; });
    }
    return loading;
  };
  const decode = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  /** The account id of a valid, unexpired session token; null otherwise. */
  return async function accountOf(token) {
    const parts = typeof token === 'string' ? token.split('.') : [];
    if (parts.length !== 3) return null;
    try {
      const header = decode(parts[0]);
      if (header.alg !== 'ES256') return null;
      if (!keys.has(header.kid) && now() - fetchedAt > 5 * MINUTE) await load();
      const key = keys.get(header.kid);
      if (!key || !crypto.verify('sha256', Buffer.from(`${parts[0]}.${parts[1]}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(parts[2], 'base64url'))) return null;
      const payload = decode(parts[1]);
      return typeof payload.sub === 'string' && Number(payload.exp) * 1000 > now() ? payload.sub : null;
    } catch {
      return null;
    }
  };
}

const bearer = (req) => {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7) : null;
};

/**
 * Express middleware for one rule. `keyOf(req)` names who is counted
 * ('account:<id>' or 'visitor:<address>'); `accountRule` (optional) applies
 * instead to signed-in accounts. A refusal is a 429 with Retry-After.
 */
function createRateLimits({ limiter = createLimiter(), accountOf = createTokenReader() } = {}) {
  setInterval(() => limiter.prune(), 5 * MINUTE).unref();

  const refuse = (res, wait) => {
    res.set('Retry-After', String(wait));
    return sendError(res, 429, `Too many requests. Please wait ${wait} second${wait === 1 ? '' : 's'} and try again.`, ERROR_CODES.RATE_LIMITED);
  };

  /** Counts the request against the account if signed in, else the visitor address. */
  const perRequester = (rule, accountRule = rule, skip = () => false) => async (req, res, next) => {
    if (skip(req)) return next();
    const account = await accountOf(bearer(req));
    const wait = account ? limiter.take(accountRule, `account:${account}`) : limiter.take(rule, `visitor:${visitorIp(req)}`);
    return wait ? refuse(res, wait) : next();
  };

  /** Counts the request against the visitor address only. */
  const perAddress = (rule) => (req, res, next) => {
    const wait = limiter.take(rule, `visitor:${visitorIp(req)}`);
    return wait ? refuse(res, wait) : next();
  };

  return { limiter, refuse, perRequester, perAddress, accountOf };
}

module.exports = { RULES, createLimiter, createTokenReader, createRateLimits };
