import { useEffect, useRef, useState, type CSSProperties } from 'react';
import Router, { useRouter } from 'next/router';
import { googleSignupPath } from '../../lib/auth/authCallback';
import { cancelOneTap, showOneTap, signInWithOneTap } from '../../lib/auth/googleOneTap';
import { profileStore } from '../../lib/auth/session';
import { getSupabaseClient } from '../../lib/supabase/client';

// Google One Tap on the pages a signed-out visitor can open. An account that
// is set up stays on the page (or goes to its home from the landing page, or
// to onboarding); a Google account with no VaRoom account is told so and
// offered sign-up with Google already chosen.

const card: CSSProperties = {
  position: 'fixed', top: '1rem', right: '1rem', zIndex: 450, width: 'min(calc(100vw - 2rem), 22rem)', padding: '1rem 1.1rem',
  borderRadius: 14, background: '#1f1b18', color: '#fff', boxShadow: '0 12px 32px rgba(0,0,0,.25)', fontSize: '.9rem', lineHeight: 1.45,
};
const button: CSSProperties = { border: 0, borderRadius: 999, padding: '.5rem 1.1rem', fontWeight: 600, cursor: 'pointer' };

/** `wanted`: signed out on a public page (LazyGoogleOneTap). */
export default function GoogleOneTap({ wanted }: { wanted: boolean }) {
  const router = useRouter();
  const [notice, setNotice] = useState<'no-account' | string | null>(null);
  // Existing accounts stay where they are; on the landing page they go home.
  const here = router.asPath === '/' ? '' : router.asPath;
  const hereRef = useRef(here);
  useEffect(() => { hereRef.current = here; }, [here]);

  useEffect(() => {
    if (!wanted) return undefined;
    // After the page has drawn, so Google's script never slows it down.
    const timer = window.setTimeout(() => {
      showOneTap(async (credential, nonce) => {
        const client = getSupabaseClient();
        if (!client) return;
        const page = hereRef.current;
        const result = await signInWithOneTap(client, credential, nonce, page);
        if (result.kind === 'ready') {
          // The row the sign-in read: the next page needs no request of its own.
          if (result.profile) profileStore().prime(result.profile);
          if (result.destination !== page) void Router.push(result.destination);
        }
        else setNotice(result.kind === 'no-account' ? 'no-account' : result.message);
      }).catch((error: unknown) => console.warn('Google One Tap is unavailable:', error));
    }, 1500);
    return () => { window.clearTimeout(timer); cancelOneTap(); };
  }, [wanted]);

  if (!notice) return null;
  // Closing without signing up leaves no half-made account signed in here.
  const dismiss = () => {
    setNotice(null);
    if (notice === 'no-account') void getSupabaseClient()?.auth.signOut({ scope: 'local' });
  };
  return (
    <div role="alertdialog" aria-labelledby="one-tap-notice" style={card}>
      <button type="button" onClick={dismiss} aria-label="Close" style={{ position: 'absolute', top: '.4rem', right: '.6rem', background: 'none', border: 0, color: '#fff', fontSize: '1.3rem', cursor: 'pointer' }}>×</button>
      <p id="one-tap-notice" style={{ margin: '0 1.5rem .8rem 0' }}>
        {notice === 'no-account' ? 'Oops, it seems you don’t have an account set up yet.' : notice}
      </p>
      {notice === 'no-account' && (
        <button type="button" style={{ ...button, background: '#fff', color: '#151310' }} onClick={() => { setNotice(null); void Router.push(googleSignupPath(here)); }}>
          Sign up
        </button>
      )}
    </div>
  );
}
