import React, { useEffect } from 'react';
import BrandFont from '../BrandFont';
import { useAuth } from '../../lib/auth/AuthProvider';
import { getSupabaseClient } from '../../lib/supabase/client';
import HostSidebar from './HostSidebar';
import ClientSidebar from './ClientSidebar';
import TopBar from './TopBar';
import AddAccountNotice from './AddAccountNotice';
import WorkspaceBanner from './WorkspaceBanner';
import { isShellSettled, shellFrame, shellState, type ShellVariant } from '../../lib/shell/appShell';
import { CLIENT_SHELL_STYLES, HOST_SHELL_STYLES, PENDING_SHELL_STYLES, RAIL_STYLES, SIDEBAR_EXTRA_STYLES, TOP_BAR_STYLES } from './shellStyles';

export type { ShellVariant };

/**
 * The sidebar's "VaRoom" logo is set in Fraunces. The shell loads that one
 * face once for every page it holds (the link stays while the shell does), so
 * the logo looks the same everywhere and pages need not load it themselves.
 */

/**
 * True once the account's role is known (or known to be absent): signed out,
 * or signed in with a profile row (or a failed profile load).
 */
export function useShellSettled(): boolean {
  const { status, profile, profileError } = useAuth();
  return isShellSettled(status, profile, profileError);
}

/**
 * Keep the account switcher's stored account and the active-account marker
 * in step with the signed-in session: once per account, and again when its
 * role changes (Become a Host), so the saved account shows the new role.
 */
function useActiveAccountSync(enabled: boolean) {
  const { session, user, profile } = useAuth();
  const userId = enabled ? user?.id : undefined;
  const role = profile && profile.id === userId ? profile.role : null;
  useEffect(() => {
    if (!userId || !session) return;
    try { window.localStorage.setItem('varoom_active_account_id', userId); } catch { /* Storage unavailable. */ }
    const client = getSupabaseClient();
    const switcher = window.VaRoomAccountSwitcher;
    if (client && switcher?.upsertFromSession) {
      switcher.upsertFromSession(client, session).catch((error: unknown) => {
        console.warn('Unable to save the active account:', error);
      });
    }
    // Once per account and role: token refreshes are saved by the switcher itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, role]);
}

/**
 * The persistent application shell for host and client routes. Its element
 * structure is identical for every variant, so the page inside is never
 * remounted when the role resolves (pending → host/client) after a hard load:
 * while pending, the wrappers use `display: contents` and add no layout.
 * `data-shell-state` tells legacy page scripts when the shell is final.
 */
export default function AppShell({ variant, className = '', rail = false, topBar = false, children }: {
  variant: ShellVariant;
  className?: string;
  /** Collapse the sidebar to an icon-only rail (desktop). */
  rail?: boolean;
  /** Put the top bar in the sidebar's place (desktop; the sidebar stays mounted for the phone drawer). */
  topBar?: boolean;
  children: React.ReactNode;
}) {
  const settled = useShellSettled();
  useActiveAccountSync(Boolean(variant));
  const isRail = rail && Boolean(variant);
  const isTopBar = topBar && Boolean(variant);
  const chrome = RAIL_STYLES + SIDEBAR_EXTRA_STYLES + TOP_BAR_STYLES;
  const styles = variant === 'host' ? HOST_SHELL_STYLES + chrome : variant === 'client' ? CLIENT_SHELL_STYLES + chrome : PENDING_SHELL_STYLES;
  const { key, shellClass, content } = shellFrame(variant, `${className}${isRail ? ' shell-rail-layout' : ''}${isTopBar ? ' shell-topbar-layout' : ''}`);

  return (
    <div className={shellClass} data-app-shell={key} data-shell-state={shellState(variant, settled)}>
      <BrandFont />
      <style dangerouslySetInnerHTML={{ __html: styles }} />
      {variant === 'host' ? <HostSidebar rail={isRail} /> : variant === 'client' ? <ClientSidebar rail={isRail} /> : null}
      {/* Its own slot, so adding or removing it never shifts (and remounts) the page. */}
      {isTopBar && variant ? <TopBar variant={variant} /> : null}
      <main className={content.className} id={content.id}>
        <WorkspaceBanner />
        {children}
      </main>
      <AddAccountNotice />
    </div>
  );
}
