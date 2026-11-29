import Head from 'next/head';
import { useRouter } from 'next/router';
import React, { useEffect, useState } from 'react';
import { useAuth } from '../lib/auth/AuthProvider';
import { loginUrl } from '../lib/safeRedirect';
import { cachedStatus, loadStatus, rememberStatus, type VerificationStatus } from '../lib/verification/hostVerification';
import { OutlineSeal } from '../components/ui/VerifiedMarks';
import GetVerified from '../components/verification/GetVerified';
import { VERIFY_STYLES } from '../components/verification/verifyStyles';

// Host verification (docs/host-verification/PLAN.md), steps 1 to 3, reached
// from the pill on the host's profile and Host Home's attention card.
// Drawn inside the persistent host shell (lib/accountRoleLayout.ts); the
// status shows at once from this tab's cache and is refreshed here.

export default function GetVerifiedPage() {
  const router = useRouter();
  const { status: authStatus, user, session, profile, refreshProfile } = useAuth();
  const userId = user?.id || null;
  const token = session?.access_token || null;
  const [state, setState] = useState<{ userId: string; status: VerificationStatus } | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (authStatus === 'signed-out') void router.replace(loginUrl(router.asPath || '/get-verified'));
    else if (profile && profile.role !== 'host') void router.replace('/');
  }, [authStatus, profile, router]);

  useEffect(() => {
    if (!userId || !token || profile?.role !== 'host') return undefined;
    let cancelled = false;
    const cached = cachedStatus(userId);
    if (cached) setState({ userId, status: cached });
    setError(false);
    loadStatus(token, userId, true).then((status) => {
      if (cancelled) return;
      setState({ userId, status });
      // Approved or paused since the profile was read: the seal shows (or not) everywhere.
      if (status.verified !== (profile.verified === true)) void refreshProfile();
    }).catch((loadError: unknown) => {
      console.warn('Verification status could not load:', loadError);
      if (!cancelled) setError(true);
    });
    return () => { cancelled = true; };
  }, [userId, token, profile?.role, profile?.verified, attempt, refreshProfile]);

  const shown = state && state.userId === userId ? state.status : null;

  return (
    <>
      <Head><title>Get verified · VaRoom</title></Head>
      <style dangerouslySetInnerHTML={{ __html: VERIFY_STYLES }} />
      <main className="verify-page">
        <h1><OutlineSeal size={28} />Get verified</h1>
        <p className="verify-lead">Show guests VaRoom has checked who you are and the spaces you list. Verified hosts get the crimson seal after their name, and each checked listing gets the roof mark.</p>
        {shown && userId && token ? (
          <GetVerified key={userId} status={shown} token={token} userId={userId} onSent={(next) => { rememberStatus(userId, next); setState({ userId, status: next }); }} />
        ) : error ? (
          <div className="verify-card verify-status" role="alert">
            <p>Verification could not load. Please check your connection.</p>
            <button type="button" className="verify-btn" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
          </div>
        ) : (
          <div className="verify-loading" role="status" aria-label="Loading your verification"><span className="varoom-spinner" aria-hidden="true" /></div>
        )}
      </main>
    </>
  );
}
