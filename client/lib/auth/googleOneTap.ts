import type { SupabaseClient } from '@supabase/supabase-js';
import { settleGoogleAccount, type GoogleAccountOutcome } from './authCallback';

// Google One Tap: Google's "Continue as …" card for signed-out visitors (in
// Chrome the browser draws it, through FedCM). Google's script loads only when
// the card is wanted; the ID token it returns signs in through Supabase with a
// one-time nonce, then settleGoogleAccount decides where the account goes.
// Google spaces the card out by itself after someone closes it.

const CLIENT_ID = '369292685051-ibng5c6hcuqs20fkfuk5ljip74fka3if.apps.googleusercontent.com';

interface GoogleId {
  initialize(config: Record<string, unknown>): void;
  prompt(): void;
  cancel(): void;
}

const googleId = () => (window as unknown as { google?: { accounts?: { id?: GoogleId } } }).google?.accounts?.id;

let loading: Promise<GoogleId> | null = null;
function loadGoogleId(): Promise<GoogleId> {
  const ready = googleId();
  if (ready) return Promise.resolve(ready);
  loading ??= new Promise<GoogleId>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => { const id = googleId(); if (id) resolve(id); else reject(new Error('Google sign-in did not load.')); };
    script.onerror = () => reject(new Error('Google sign-in could not load.'));
    document.head.appendChild(script);
  }).catch((error: unknown) => { loading = null; throw error; });
  return loading;
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

// Each card gets its own; a newer show or a cancel makes an older one stale.
let generation = 0;

/** Shows the card; `onCredential` gets Google's ID token and the raw nonce it was issued for. */
export async function showOneTap(onCredential: (credential: string, nonce: string) => void): Promise<void> {
  const mine = ++generation;
  const id = await loadGoogleId();
  const raw = hex(crypto.getRandomValues(new Uint8Array(32)));
  const hashed = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))));
  if (mine !== generation) return;
  id.initialize({
    client_id: CLIENT_ID,
    nonce: hashed,
    callback: (response: { credential?: string }) => { if (response.credential) onCredential(response.credential, raw); },
    auto_select: false,
    cancel_on_tap_outside: false,
    context: 'signin',
    itp_support: true,
    use_fedcm_for_prompt: true,
  });
  id.prompt();
}

export function cancelOneTap(): void {
  generation += 1;
  googleId()?.cancel();
}

/** Signs in with the card's token; `here` is where an existing, set-up account stays ('' sends it to its home). */
export async function signInWithOneTap(client: SupabaseClient, credential: string, nonce: string, here: string): Promise<GoogleAccountOutcome> {
  const { data, error } = await client.auth.signInWithIdToken({ provider: 'google', token: credential, nonce });
  if (error || !data.user) return { kind: 'error', message: 'Google sign-in did not finish. Please try again.' };
  return settleGoogleAccount(client, data.user, null, here);
}
