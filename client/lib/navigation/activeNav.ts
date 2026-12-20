import { isSide, SIDE_KEYS, SIDES, sideOfCategory, type Side } from '../marketplace/sides';

// Which sidebar item is active for a route (moved out of the host and client
// sidebars, unchanged behaviour).

/**
 * Stays or Properties: the side's own page, or a listing opened from it (its
 * ?trail= starts with the category, or the side for All). '' otherwise.
 */
function sideNav(pathname: string, rawAsPath: string): Side | '' {
  const [asPath, query = ''] = rawAsPath.split('?');
  const page = SIDE_KEYS.find((side) => pathname === SIDES[side].path || asPath === SIDES[side].path);
  if (page) return page;
  if (pathname !== '/booking' && asPath !== '/booking') return '';
  const from = (new URLSearchParams(query).get('trail') || '').split('.')[0];
  return isSide(from) ? from : sideOfCategory(from) || '';
}

/** Host sidebar: `view` is Host Home's ?view= (empty before hydration). */
export function hostActiveNav(pathname: string, rawAsPath: string, view: string | string[]): string {
  const currentPath = pathname;
  const asPath = rawAsPath.split('?')[0];
  if (view === 'my-listings') return 'my-listings';
  if (asPath.startsWith('/host-home') || currentPath === '/host-home') return 'home';
  // A listing's page lights the side it was opened from, or nothing.
  const side = sideNav(currentPath, rawAsPath);
  if (side || currentPath === '/booking' || currentPath === '/marketplace') return side;
  if (asPath.startsWith('/bookings') || currentPath.startsWith('/bookings')) return 'bookings';
  if (asPath.startsWith('/calendar') || currentPath.startsWith('/calendar')) return 'calendar';
  if (asPath.startsWith('/chats') || currentPath.startsWith('/chats')) return 'chats';
  if (asPath.startsWith('/notifications') || currentPath.startsWith('/notifications')) return 'notifications';
  if (asPath.startsWith('/profile') || asPath.startsWith('/host/') || currentPath.startsWith('/profile') || currentPath.startsWith('/host/') || currentPath === '/[username]') return 'profile';
  if (asPath.startsWith('/analytics') || currentPath.startsWith('/analytics')) return 'analytics';
  // The listing wizard belongs to "List a space".
  if (asPath === '/list' || currentPath === '/list') return 'list';
  if (asPath.startsWith('/settings') || currentPath.startsWith('/settings')) return 'settings';
  if (asPath.startsWith('/support') || currentPath.startsWith('/support')) return 'support';
  return 'home';
}

/** Host items that live in the More menu (which is then shown active). */
export const HOST_MORE_ITEMS = ['analytics', 'settings', 'support', 'upgrade'];

/** Client sidebar. */
export function clientActiveNav(p: string, as: string): string {
  if (p === '/client-home' || as.startsWith('/client-home')) return 'home';
  const side = sideNav(p, as);
  if (side) return side;
  if (p === '/bookings' || as.startsWith('/bookings')) return 'bookings';
  if (p === '/chats' || as.startsWith('/chats')) return 'chats';
  if (p === '/notifications' || as.startsWith('/notifications')) return 'notifications';
  if (p === '/profile' || as.startsWith('/profile')) return 'profile';
  if (p === '/settings' || as.startsWith('/settings')) return 'settings';
  if (p === '/support' || as.startsWith('/support')) return 'support';
  return '';
}
