import React, { useEffect, useRef } from 'react';
import Head from 'next/head';
import * as supabaseJs from '@supabase/supabase-js';
import { BRAND_FONT_HREF } from '../lib/brandFont';
import { PRIMARY_CLIENT_OPTIONS, getSupabaseClient } from '../lib/supabase/client';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '../lib/supabase/config';
import { GOOGLE_AUTH_CHANNEL, runAuthCallback, type PopupOpener } from '../lib/auth/authCallback';

// Where every Google sign-in and Google account add finishes (migrated from
// legacy-pages/auth-callback.html): the VaRoom wordmark (letters rise in, then
// a red line sweeps under it) while lib/auth/authCallback.ts decides where to go.

const WORD = 'VaRoom'.split('').map((c, i) => ({ c, red: i < 2 }));

const STYLES = `
  html, body, #__next { width:100%; height:100%; min-height:100%; margin:0; background:#090a0f !important; }
  body { min-height:100vh; overflow:hidden; }
  .auth-callback-screen {
    position:fixed; inset:0; z-index:9999; display:grid; place-items:center;
    width:100vw; height:100vh; height:100dvh; margin:0; padding:0; background:#090a0f !important;
  }
  .auth-callback-mark { display:flex; flex-direction:column; align-items:center; gap:14px; }
  .auth-callback-word { display:flex; font-family:Fraunces, Georgia, serif; font-weight:900; font-size:clamp(40px, 7vw, 56px); line-height:1; letter-spacing:-0.02em; color:#f5f3ef; }
  .auth-callback-word span { display:inline-block; opacity:0; transform:translateY(.45em); animation:acb-rise 520ms cubic-bezier(.2,.8,.2,1) forwards; animation-delay:calc(var(--i) * 70ms + 80ms); }
  .auth-callback-word .va { color:#C41E3A; }
  .auth-callback-line { position:relative; width:100%; height:2px; border-radius:2px; background:rgba(245,243,239,.08); overflow:hidden; opacity:0; animation:acb-fade 300ms ease 650ms forwards; }
  .auth-callback-line::after { content:''; position:absolute; inset:0 auto 0 0; width:40%; border-radius:inherit; background:linear-gradient(90deg, rgba(196,30,58,0), #C41E3A 45%, #e0485f 55%, rgba(196,30,58,0)); transform:translateX(-100%); animation:acb-sweep 1.4s cubic-bezier(.65,0,.35,1) 750ms infinite; }
  @keyframes acb-rise { to { opacity:1; transform:none; } }
  @keyframes acb-fade { to { opacity:1; } }
  @keyframes acb-sweep { to { transform:translateX(250%); } }
  @media (prefers-reduced-motion: reduce) {
    .auth-callback-word span, .auth-callback-line { opacity:1; transform:none; animation:none; }
    .auth-callback-line::after { left:30%; transform:none; animation:none; }
  }
`;

export default function AuthCallbackPage() {
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    // On an account add this is the isolated temporary client (lib/supabase/client.ts).
    const client = getSupabaseClient();
    if (!client) return;
    void runAuthCallback({
      search: window.location.search,
      origin: window.location.origin,
      client,
      createPrimaryClient: () => supabaseJs.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { ...PRIMARY_CLIENT_OPTIONS.auth, detectSessionInUrl: false } }),
      accountAuth: window.VaRoomAccountAuth || null,
      accountSwitcher: (() => {
        const link = window.VaRoomAccountSwitcher?.linkAdditionalSession;
        return link ? { linkAdditionalSession: (primary, session) => link.call(window.VaRoomAccountSwitcher, primary, session) } : null;
      })(),
      storage: (() => { try { return window.sessionStorage; } catch { return null; } })(),
      opener: (window.opener as PopupOpener | null) || null,
      broadcast: (message) => {
        if (typeof BroadcastChannel !== 'function') return false;
        const channel = new BroadcastChannel(GOOGLE_AUTH_CHANNEL);
        channel.postMessage(message);
        channel.close();
        return true;
      },
      // Sign-in ends with a full load so the app starts on the new session.
      replace: (url) => window.location.replace(url),
      close: () => window.close(),
    }).catch((error) => {
      console.error('Sign-in callback failed:', error);
      window.location.replace('/?auth=login');
    });
  }, []);

  return (
    <>
      <Head>
        <title>Signing you in — VaRoom</title>
        <meta name="theme-color" content="#090a0f" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link rel="stylesheet" href={BRAND_FONT_HREF} />
      </Head>
      <style dangerouslySetInnerHTML={{ __html: STYLES }} />
      <main className="auth-callback-screen">
        <div className="auth-callback-mark" role="status" aria-label="Signing you in to VaRoom">
          <div className="auth-callback-word" aria-hidden="true">
            {WORD.map(({ c, red }, i) => (
              <span key={i} className={red ? 'va' : undefined} style={{ '--i': i } as React.CSSProperties}>{c}</span>
            ))}
          </div>
          <span className="auth-callback-line" aria-hidden="true" />
        </div>
      </main>
    </>
  );
}
