import type { Session } from '@supabase/supabase-js';
import type { Profile } from './types/profile';
import { profileUsernameFromPath } from './profile/usernames';

// Which account shell a route gets, decided from the verified session's role.

export type ShellRole = 'host' | 'client';
export type AccountLayout = ShellRole | 'none';

const VALID_ROLES = new Set<string>(['host', 'client']);

/** The cached profile's role, only when it belongs to the signed-in user. */
export function getSessionBoundCachedRole(session: Pick<Session, 'user'> | null | undefined, profile: Pick<Profile, 'id' | 'role'> | null | undefined): ShellRole | null {
  const sessionUserId = session && session.user && session.user.id;
  if (!sessionUserId || !profile || profile.id !== sessionUserId) return null;
  return profile.role && VALID_ROLES.has(profile.role) ? (profile.role as ShellRole) : null;
}

function matchesPath(path: string, route: string): boolean {
  return path === route || path.startsWith(route + '/') || path.startsWith(route + '?');
}

export function getAccountLayout(pathname: string | null | undefined, asPath: string | null | undefined, role: ShellRole | null | undefined): AccountLayout {
  const paths = [pathname || '', asPath || ''];
  const matches = (route: string) => paths.some((path) => matchesPath(path, route));

  // Host-only: the host shell with the icon-only rail (see usesIconRail).
  // The listing wizard (/list) and host verification (/get-verified) are host-only too.
  if (matches('/analytics') || matches('/calendar') || matches('/list') || matches('/get-verified')) return role === 'host' ? 'host' : 'none';

  const isClientHome = matches('/client-home');
  const isHostHome = matches('/host-home');
  // A host's public profile: /<username> (a usable username only; anything
  // else there is the not-found page) or /host/<id>.
  const isHostProfile = paths.some((path) => path.startsWith('/host/'))
    || (pathname === '/[username]' && profileUsernameFromPath(asPath) !== null);
  // A listing's page (/booking) has no shell: it opens in a tab of its own.
  const isSharedRoute = ['/bookings', '/notifications', '/profile', '/settings', '/marketplace', '/stays', '/properties'].some(matches);

  if (isClientHome || isHostHome || isHostProfile || isSharedRoute) {
    if (role === 'client') return 'client';
    if (role === 'host') return 'host';
    return 'none';
  }
  return 'none';
}

/**
 * The shell a home route is drawn in while a signed-in (or still loading)
 * session's role is unknown, so the sidebars and rails show at once instead
 * of an empty page. Only the static frame follows the route: the page itself
 * still redirects an account of the other role, and once the verified role is
 * known it replaces this hint without remounting the page (same AppShell).
 */
export function homeShellHint(pathname: string | null | undefined): ShellRole | null {
  if (pathname === '/host-home') return 'host';
  if (pathname === '/client-home') return 'client';
  return null;
}

/**
 * Routes that keep the account's shell but collapse its sidebar to an
 * icon-only rail, so wide pages get the room. The sidebar stays mounted.
 */
export function usesIconRail(pathname: string | null | undefined, asPath: string | null | undefined): boolean {
  return [pathname || '', asPath || ''].some((path) => ['/analytics', '/calendar', '/list'].some((route) => matchesPath(path, route)));
}

/**
 * Stays and Properties (and /marketplace, which sends people to one): on
 * laptops and desktops the sidebar gives way to a top bar, so the listings get
 * the whole width. Phones keep the menu button and its drawer.
 */
export function usesTopBar(pathname: string | null | undefined, asPath: string | null | undefined): boolean {
  return [pathname || '', asPath || ''].some((path) => ['/marketplace', '/stays', '/properties'].some((route) => matchesPath(path, route)));
}
