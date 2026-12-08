import type { Session, SupabaseClient, User } from '@supabase/supabase-js';
import { getSafeRedirect } from '../safeRedirect';
import { onboardingPath, signInHome } from '../navigation/startPage';
import { googleHostedUrl, isDrawnGooglePicture } from './googlePicture';
import { PROFILE_COLUMNS } from './profileStore';
import type { Profile } from '../types/profile';

// What /auth-callback does after a Google sign-in or adding a Google account
// (migrated from legacy-pages/auth-callback.html; email sign-up and password
// recovery use typed codes and never come here). Browser parts come in
// through `env` so every path can be tested.
//
// Security: the Supabase clients use PKCE, so only a sign-in this browser
// started can finish here (tokens in a crafted link are rejected); the
// destination stays on this origin (getSafeRedirect); adding an
// account runs on an isolated temporary client, so the signed-in account is
// never replaced, and only that temporary session is cleared on failure;
// popup results carry the request id and go only to this origin.

export const GOOGLE_AUTH_CHANNEL = 'varoom-google-auth';
export const ADD_ACCOUNT_REDIRECT_KEY = 'varoom_add_account_redirect';
export const ADD_ACCOUNT_NOTICE_KEY = 'varoom_add_account_notice';
/** Set after a full-page account add: the returned page switches to that account. */
export const ADD_ACCOUNT_SWITCH_KEY = 'varoom_add_account_switch';
export const INTENDED_ROLE_KEY = 'varoom_intended_role';
export const ADD_ACCOUNT_FAILED_MESSAGE = 'We couldn’t add that Google account. Please try again.';

export interface PopupOpener {
  closed?: boolean;
  postMessage(message: unknown, targetOrigin: string): void;
}

export interface AuthCallbackEnv {
  search: string;
  origin: string;
  /** The page's client: the primary one, or the isolated temporary one while adding an account. */
  client: SupabaseClient;
  /** A client on the primary session, for linking an added account. */
  createPrimaryClient: () => SupabaseClient;
  accountAuth: {
    refreshAccountAddSession(client: SupabaseClient, session: Session): Promise<Session>;
    clearTemporarySession(flowId: string): void;
  } | null;
  accountSwitcher: { linkAdditionalSession(client: SupabaseClient, session: Session): Promise<{ session_cached?: boolean } | unknown> } | null;
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  opener: PopupOpener | null;
  /** Post on the Google sign-in BroadcastChannel; false when unavailable. */
  broadcast: (message: Record<string, unknown>) => boolean;
  replace: (url: string) => void;
  close: () => void;
  now?: () => number;
  /** Whether a Google picture is one Google drew (lib/auth/googlePicture.ts); tests replace it. */
  isDrawnPicture?: (url: string) => Promise<boolean | null>;
  /** Keep the row this sign-in read, so the page it opens needs no request (pages/auth-callback.tsx). */
  cacheProfile?: (profile: Profile) => void;
}

type Role = 'host' | 'client';

/** Where a signed-in account goes: onboarding, the requested page, then signInHome (a host's pin or Host Home; clients Marketplace). */
export function roleDestination(role: string, onboardingCompleted: boolean, redirect: string, startPage: string | null = null): string {
  if (!onboardingCompleted) return onboardingPath(role, redirect);
  return redirect || signInHome({ role, start_page: startPage });
}

function read(storage: AuthCallbackEnv['storage'], key: string): string | null {
  try { return storage ? storage.getItem(key) : null; } catch { return null; }
}
function remove(storage: AuthCallbackEnv['storage'], key: string): void {
  try { storage?.removeItem(key); } catch { /* Storage unavailable. */ }
}

export async function runAuthCallback(env: AuthCallbackEnv): Promise<void> {
  const query = new URLSearchParams(env.search || '');
  const redirect = getSafeRedirect(query.get('redirect') || '', env.origin);
  const isAddAccount = query.get('addAccount') === 'true';
  const flowId = query.get('account_auth_flow') || '';
  const isPopup = query.get('auth_popup') === '1';
  const popupId = query.get('auth_popup_id') || '';

  const notifyPopup = (message: Record<string, unknown>): boolean => {
    if (!isPopup || !popupId) return false;
    const result = { requestId: popupId, ...message };
    let notified = env.broadcast(result);
    if (env.opener) {
      try {
        env.opener.postMessage(result, env.origin);
        notified = true;
      } catch {
        console.error('Could not return the sign-in result with postMessage.');
      }
    }
    return notified;
  };
  const finish = (destination: string, profile: Profile | null = null) => {
    if (notifyPopup({ type: 'varoom:google-auth-complete', destination, profile })) env.close();
    else env.replace(destination);
  };
  const fail = (message: string) => {
    if (notifyPopup({ type: 'varoom:google-auth-error', message })) env.close();
    // `redirect` is already checked against this origin.
    else env.replace(`/?auth=login${redirect ? `&redirect=${encodeURIComponent(redirect)}` : ''}`);
  };

  const { data, error: sessionError } = await env.client.auth.getSession();
  const session = data && data.session;

  if (isAddAccount) {
    const clearTemporary = () => {
      try { if (flowId) env.accountAuth?.clearTemporarySession(flowId); } catch { /* Already cleared. */ }
    };
    const returnTo = getSafeRedirect(read(env.storage, ADD_ACCOUNT_REDIRECT_KEY) || '', env.origin) || redirect || '/profile';
    const addFailed = async () => {
      if (session) {
        try { await env.client.auth.signOut({ scope: 'local' }); } catch { /* The temporary session is cleared below. */ }
      }
      clearTemporary();
      remove(env.storage, ADD_ACCOUNT_REDIRECT_KEY);
      // In the popup, tell the add-account dialog that opened it.
      if (env.opener && !env.opener.closed) {
        try {
          env.opener.postMessage({ type: 'VAROOM_ADD_ACCOUNT_ERROR', message: ADD_ACCOUNT_FAILED_MESSAGE }, env.origin);
          env.close();
          return;
        } catch {
          // Fall through to returning this window to where it started.
        }
      }
      try {
        env.storage?.setItem(ADD_ACCOUNT_NOTICE_KEY, JSON.stringify({ message: ADD_ACCOUNT_FAILED_MESSAGE, at: (env.now || Date.now)() }));
      } catch { /* The page still returns without the notice. */ }
      env.replace(returnTo);
    };

    if (!session || !session.user || !env.accountAuth) {
      await addFailed();
      return;
    }
    try {
      const additional = await env.accountAuth.refreshAccountAddSession(env.client, session);
      if (env.opener && !env.opener.closed) {
        try {
          env.opener.postMessage({
            type: 'VAROOM_ADD_ACCOUNT_SUCCESS',
            session: {
              access_token: additional.access_token,
              refresh_token: additional.refresh_token,
              expires_at: additional.expires_at,
              user: additional.user,
            },
          }, env.origin);
          clearTemporary();
          env.close();
          return;
        } catch (error) {
          console.warn('Could not postMessage to opener:', error);
        }
      }
      if (!env.accountSwitcher || !flowId) throw new Error('The temporary account sign-in has expired. Please try again.');
      // Keep the added account's session: the linked-account cache needs its
      // refresh token for a later switch. Only the temporary storage goes.
      const linked = await env.accountSwitcher.linkAdditionalSession(env.createPrimaryClient(), additional) as { session_cached?: boolean } | null;
      clearTemporary();
      remove(env.storage, ADD_ACCOUNT_REDIRECT_KEY);
      // The added account becomes the active one once its sign-in is saved.
      if (linked && linked.session_cached && additional.user && additional.user.id) {
        try {
          env.storage?.setItem(ADD_ACCOUNT_SWITCH_KEY, JSON.stringify({ id: additional.user.id, at: (env.now || Date.now)() }));
        } catch { /* The account stays linked; the user can switch from the menu. */ }
      }
      env.replace(returnTo);
    } catch {
      await addFailed();
    }
    return;
  }

  if (!session) {
    if (sessionError) console.error('Sign-in callback failed to load the session.');
    fail('Google sign-in did not finish. Please try again.');
    return;
  }

  const result = await settleGoogleAccount(env.client, session.user, read(env.storage, INTENDED_ROLE_KEY), redirect, env.isDrawnPicture);
  if (result.kind === 'error') { fail(result.message); return; }
  if (result.kind === 'no-account') { finish(googleSignupPath(redirect)); return; }
  if (result.created) remove(env.storage, INTENDED_ROLE_KEY);
  // The row this sign-in already read, kept for the page it is about to open.
  // In a popup this window's cache dies with it, so the row also travels to the
  // opener, which is the window that navigates.
  if (result.profile) env.cacheProfile?.(result.profile);
  finish(result.destination, result.profile || null);
}

export type GoogleAccountOutcome =
  /** `profile` is the row this sign-in read, for a popup to hand to its opener. */
  | { kind: 'ready'; destination: string; created: boolean; profile?: Profile | null }
  | { kind: 'no-account' }
  | { kind: 'error'; message: string };

/**
 * After any Google sign-in (this callback, One Tap, or finishing sign-up with
 * Google already chosen): where the account goes. A first sign-in sets up the
 * profile only when an account type was chosen; with none it is 'no-account'
 * and the person picks one on the sign-up panel (googleSignupPath).
 */
export async function settleGoogleAccount(
  client: SupabaseClient,
  user: User,
  chosenRole: string | null,
  redirect: string,
  isDrawnPicture: (url: string) => Promise<boolean | null> = isDrawnGooglePicture,
): Promise<GoogleAccountOutcome> {
  // The whole row, so the page this sign-in opens finds it cached and asks for
  // nothing: deciding where to go already costs this one read.
  const { data: profile, error: profileError } = await client
    .from('profiles')
    .select(PROFILE_COLUMNS)
    .eq('id', user.id)
    .maybeSingle();
  if (profileError) {
    console.error('Sign-in could not load the profile.');
    return { kind: 'error', message: 'VaRoom could not load your account. Please try again.' };
  }
  const existing = profile as Profile | null;
  if (existing && existing.role) {
    return {
      kind: 'ready',
      destination: roleDestination(existing.role, Boolean(existing.onboarding_completed), redirect, existing.start_page || null),
      created: false,
      profile: existing,
    };
  }

  // First Google sign-in: create the profile with the role chosen at sign-up.
  const metadata = (user.user_metadata || {}) as { role?: string; full_name?: string; name?: string; avatar_url?: string; picture?: string };
  const intendedRole = chosenRole || metadata.role;
  if (intendedRole !== 'host' && intendedRole !== 'client') return { kind: 'no-account' };
  // A host names their account in onboarding, which prefills from this, so never use the email.
  const fullName = metadata.full_name || metadata.name || (intendedRole === 'client' ? user.email : '');
  // A client starts with their Google profile photo (never over a photo already there).
  // A picture Google drew (a letter) is not a photo: the app shows VaRoom's default instead.
  const googlePicture = intendedRole === 'client' && !(existing && existing.avatar_url) ? googlePhoto(metadata) : null;
  const photo = googlePicture && (await isDrawnPicture(googlePicture)) === false ? googlePicture : null;
  const { error: upsertError } = await client
    .from('profiles')
    .upsert({ id: user.id, role: intendedRole as Role, full_name: fullName, ...(photo ? { avatar_url: photo } : {}) }, { onConflict: 'id' });
  if (upsertError) {
    console.error('Sign-in could not finish setting up the profile.');
    return { kind: 'error', message: 'VaRoom could not finish setting up your account. Please try again.' };
  }
  return { kind: 'ready', destination: roleDestination(intendedRole, false, redirect), created: true };
}

/** The sign-up panel with Google already chosen: a signed-in Google account with no VaRoom account picks its type there. */
export function googleSignupPath(redirect: string): string {
  return '/?auth=signup&method=google' + (redirect ? '&redirect=' + encodeURIComponent(redirect) : '');
}

/** The Google profile photo in the sign-in details: a Google-hosted https link only. */
export function googlePhoto(metadata: { avatar_url?: unknown; picture?: unknown }): string | null {
  return googleHostedUrl(metadata.avatar_url) || googleHostedUrl(metadata.picture);
}

/** The account to switch to after a full-page account add (within five minutes), once. */
export function takePendingAccountSwitch(storage: AuthCallbackEnv['storage'], now: number = Date.now()): string | null {
  const raw = read(storage, ADD_ACCOUNT_SWITCH_KEY);
  if (!raw) return null;
  remove(storage, ADD_ACCOUNT_SWITCH_KEY);
  try {
    const pending = JSON.parse(raw) as { id?: string; at?: number };
    if (!pending.id || !Number.isFinite(pending.at) || now - (pending.at as number) > 5 * 60 * 1000) return null;
    return pending.id;
  } catch {
    return null;
  }
}

/** A one-time notice left by a failed account add (shown within five minutes). */
export function takeAddAccountNotice(storage: AuthCallbackEnv['storage'], now: number = Date.now()): string | null {
  const raw = read(storage, ADD_ACCOUNT_NOTICE_KEY);
  if (!raw) return null;
  remove(storage, ADD_ACCOUNT_NOTICE_KEY);
  try {
    const notice = JSON.parse(raw) as { message?: string; at?: number };
    if (!notice.message || !Number.isFinite(notice.at) || now - (notice.at as number) > 5 * 60 * 1000) return null;
    return notice.message;
  } catch {
    return null;
  }
}

/**
 * On the page a full-page account add returned to: switch to the added
 * account when its sign-in was saved (switching reloads the page), else show
 * the one-time failure notice, if any. Used by components/shell/AddAccountNotice.
 */
export function resumeAddAccount(
  storage: AuthCallbackEnv['storage'],
  switchTo: (accountId: string) => Promise<void>,
  show: (message: string) => void,
): void {
  const pendingSwitch = takePendingAccountSwitch(storage);
  if (pendingSwitch) {
    switchTo(pendingSwitch).catch((error: unknown) => {
      show(`Account added, but switching failed: ${(error as Error)?.message || 'please try again from the account menu.'}`);
    });
    return;
  }
  const notice = takeAddAccountNotice(storage);
  if (notice) show(notice);
}
