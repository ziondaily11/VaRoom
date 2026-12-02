'use strict';

// Supabase auth.getClaims for tests, built from a getUser-style stub: the
// claims a valid session token carries for that user (lib/requestUser.js).
function claimsFrom(getUser) {
  return async (token) => {
    const { data, error } = (await getUser(token)) || {};
    const user = !error && data && data.user;
    if (!user) return { data: null, error: error || { message: 'Invalid token' } };
    return { data: { claims: { sub: user.id, role: 'authenticated', email: user.email, user_metadata: user.user_metadata, app_metadata: user.app_metadata } }, error: null };
  };
}

/** Makes auth.getClaims follow whatever auth.getUser is set to (also later). */
function followGetUser(auth) {
  auth.getClaims = claimsFrom((token) => auth.getUser(token));
  return auth;
}

module.exports = { claimsFrom, followGetUser };
