'use strict';

// Who is calling, from the Supabase access token (Authorization: Bearer).
//
// tokenUser checks the token on this server with the project's public signing
// key (auth.getClaims; the key is cached for 10 minutes), so everyday routes
// do not call Supabase on every request. A token stays valid until it expires
// (at most an hour), even after signing out; routes that create activity
// re-check the account's status (lib/accountAccess.js).
//
// accountUser asks Supabase (auth.getUser), so a signed-out, disabled or
// deleted account is refused at once. Money, identity and the account itself
// use it.

function bearerToken(req) {
  const header = (req && req.headers && req.headers.authorization) || '';
  return header.startsWith('Bearer ') ? header.slice(7) : null;
}

/** The signed-in user a valid token describes (the fields the token carries), or null. */
async function tokenUser(token, admin = require('./supabaseClient')) {
  if (!token) return null;
  try {
    const { data, error } = await admin.auth.getClaims(token);
    const claims = !error && data && data.claims;
    if (!claims || !claims.sub || claims.role !== 'authenticated') return null;
    return {
      id: claims.sub,
      email: claims.email || '',
      phone: claims.phone || '',
      user_metadata: claims.user_metadata || {},
      app_metadata: claims.app_metadata || {},
    };
  } catch {
    return null;
  }
}

/** The user as Supabase has them now, or null for a signed-out, disabled or deleted account. */
async function accountUser(token, admin = require('./supabaseClient')) {
  if (!token) return null;
  try {
    const { data, error } = await admin.auth.getUser(token);
    return (!error && data && data.user) || null;
  } catch {
    return null;
  }
}

module.exports = { bearerToken, tokenUser, accountUser };
