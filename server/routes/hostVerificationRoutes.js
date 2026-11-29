'use strict';

const express = require('express');
const verification = require('../lib/hostVerification');

// The host's side of verification (lib/hostVerification.js): their status,
// a file's upload link, sending the step 1 application, and sending a
// listing's step 2 proof (the right to list). Always the signed-in
// account itself, never a company a manager works for.

function createHostVerificationRoutes({
  db = require('../lib/supabaseClient'),
  storage = require('../lib/mediaStorageService'),
  canAct = require('../lib/accountAccess').accountCanCreateActivity,
} = {}) {
  const router = express.Router();

  const handle = (work) => async (req, res) => {
    try {
      const header = req.headers.authorization || '';
      const token = header.startsWith('Bearer ') ? header.slice(7) : null;
      const { data, error } = token ? await db.auth.getUser(token) : { data: null, error: true };
      const user = !error && data && data.user;
      if (!user) return res.status(401).json({ error: 'Invalid or expired session' });
      res.set('Cache-Control', 'private, no-store');
      return res.json(await work(user, req, res));
    } catch (error) {
      if (error instanceof verification.VerificationError) return res.status(error.status).json({ error: error.message });
      console.error('Host verification request failed:', error.message);
      return res.status(500).json({ error: 'Verification is unavailable right now. Please try again.' });
    }
  };

  const active = async (userId) => {
    if (!(await canAct(userId))) {
      throw new verification.VerificationError(403, 'Your account is suspended. You can contact Support to submit an appeal.');
    }
  };

  router.get('/host-verification', handle((user) => verification.verificationStatus(db, user.id)));

  router.post('/host-verification/files', handle(async (user, req) => {
    await active(user.id);
    return verification.reserveFile(db, storage, user.id, req.body || {});
  }));

  router.post('/host-verification', handle(async (user, req, res) => {
    await active(user.id);
    const application = await verification.submitApplication(db, storage, user.id, req.body || {});
    res.status(201);
    return { application };
  }));

  router.post('/host-verification/rights', handle(async (user, req, res) => {
    await active(user.id);
    const check = await verification.submitRightsCheck(db, storage, user.id, req.body || {});
    res.status(201);
    return { check };
  }));

  return router;
}

module.exports = { createHostVerificationRoutes };
