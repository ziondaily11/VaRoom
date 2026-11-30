'use strict';

const { sendError, ERROR_CODES } = require('./apiResponse');
const { secretMatches, ORIGIN_SECRET_HEADER } = require('./rateLimitKey');

// The origin lock: once VERCEL_ORIGIN_SECRET is set, this server answers only
// requests that came through Vercel, which adds the secret as x-origin-secret
// (client/proxy.ts). Someone calling this server directly then cannot fake a
// visitor's address (lib/rateLimitKey.js) or skip what Vercel does first.
// Left open: Render's health check, public photo redirects (fetched directly
// when the landing page is built), and the two webhooks, which carry their
// own signatures and may be configured with this server's address.

const OPEN_PATHS = ['/api/health'];
const OPEN_PREFIXES = ['/api/billing/paystack/webhook', '/api/support/inbound-email'];
const isOpen = (req) => OPEN_PATHS.includes(req.path)
  || OPEN_PREFIXES.some((prefix) => req.path === prefix || req.path.startsWith(`${prefix}/`))
  || ((req.method === 'GET' || req.method === 'HEAD') && req.path.startsWith('/api/photos/'));

function originLock(secret = process.env.VERCEL_ORIGIN_SECRET) {
  return (req, res, next) => {
    if (!secret || isOpen(req) || secretMatches(req.headers[ORIGIN_SECRET_HEADER], secret)) return next();
    return sendError(res, 403, 'Open VaRoom at https://varoom.co.ke.', ERROR_CODES.FORBIDDEN);
  };
}

module.exports = { originLock };
