import * as supabaseJs from '@supabase/supabase-js';
import type { SupabaseClient, SupabaseClientOptions } from '@supabase/supabase-js';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from './config';
import { installR2PhotoStorage } from './r2PhotoStorage';

// The one browser Supabase client. React code calls getSupabaseClient();
// the remaining public/js scripts (account-auth, account-switcher,
// google-sign-in) read window.supabaseClient, which is this same instance.
// _app initializes it before any page renders.

export type VaRoomSupabaseClient = SupabaseClient;

type ClientOptions = SupabaseClientOptions<'public'>;

interface LegacyAwareClient extends SupabaseClient {
  __varoomDataCacheHookInstalled?: boolean;
}

// PKCE: a Google sign-in returns a one-time ?code= that only the browser
// which started it can exchange (its verifier stays in this browser). Session
// tokens put in a link (#access_token=…) are rejected, so nobody can sign a
// visitor into their own account by sending them a crafted link.
export const PRIMARY_CLIENT_OPTIONS: ClientOptions = { auth: { flowType: 'pkce' } };

// The add-account OAuth callback must run on an isolated temporary client so
// the primary session is never replaced.
function resolveClientOptions(): ClientOptions {
  const params = new URLSearchParams(window.location.search || '');
  const isAddAccountCallback = params.get('add_account_callback') === '1' || params.get('addAccount') === 'true';
  if (!isAddAccountCallback) return PRIMARY_CLIENT_OPTIONS;

  const flowId = params.get('account_auth_flow');
  if (window.VaRoomAccountAuth && flowId) {
    return window.VaRoomAccountAuth.clientOptions({ usesRedirect: true, isCallback: true, flowId });
  }
  return {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: 'varoom-invalid-add-account-callback',
    },
  };
}

// Legacy pages cache account data in VaRoomDataCache under "account:<id>:".
// Drop it when the signed-in user changes or signs out.
function installDataCacheInvalidation(client: SupabaseClient): void {
  const hookable = client as LegacyAwareClient;
  if (hookable.__varoomDataCacheHookInstalled) return;
  hookable.__varoomDataCacheHookInstalled = true;

  client.auth.onAuthStateChange((event, session) => {
    const nextUserId = session?.user?.id || null;
    const dataCache = window.VaRoomDataCache;
    if (dataCache && window.__varoomCacheUserId && window.__varoomCacheUserId !== nextUserId) {
      dataCache.invalidate('account:' + window.__varoomCacheUserId + ':');
    }
    window.__varoomCacheUserId = nextUserId;
    if (dataCache && event === 'SIGNED_OUT') dataCache.invalidate('account:');
  });
}

export function getSupabaseClient(): VaRoomSupabaseClient | null {
  if (typeof window === 'undefined') return null;

  // Legacy scripts read these globals instead of importing the SDK.
  if (!window.VAROOM_SUPABASE_URL) window.VAROOM_SUPABASE_URL = SUPABASE_URL;
  if (!window.VAROOM_SUPABASE_ANON_KEY) window.VAROOM_SUPABASE_ANON_KEY = SUPABASE_ANON_KEY;
  if (!window.supabase) window.supabase = supabaseJs;

  const existing = window.supabaseClient;
  const created = !existing?.auth;
  const client: SupabaseClient = existing && !created
    ? existing
    : supabaseJs.createClient(window.VAROOM_SUPABASE_URL || SUPABASE_URL, window.VAROOM_SUPABASE_ANON_KEY || SUPABASE_ANON_KEY, resolveClientOptions());
  window.supabaseClient = client;

  installR2PhotoStorage(client);
  installDataCacheInvalidation(client);

  if (created) window.dispatchEvent(new Event('varoom_supabase_ready'));
  return client;
}
