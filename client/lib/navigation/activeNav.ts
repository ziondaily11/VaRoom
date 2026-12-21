import { SIDE_KEYS, SIDES, type Side } from '../marketplace/sides';

// Which sidebar item is active for a route (moved out of the host and client
// sidebars, unchanged behaviour).

/** Stays or Properties: the side's own page. '' otherwise. */
export function sideOfPage(pathname: string, rawAsPath: string): Side | '' {
  const asPath = rawAsPath.split('?')[0];
  return SIDE_KEYS.find((side) => pathname === SIDES[side].path || asPath === SIDES[side].path) || '';
}

/** The Marketplace item: Stays, Properties, or /marketplace on its way to one. */
const onMarketplace = (pathname: string, rawAsPath: string) =>
  Boolean(sideOfPage(pathname, rawAsPath)) || pathname === '/marketplace' || rawAsPath.split('?')[0] === '/marketplace';

/** Host sidebar: `view` is Host Home's ?view= (empty before hydration). */
export function hostActiveNav(pathname: string, rawAsPath: string, view: string | string[]): string {
  const currentPath = pathname;
  const asPath = rawAsPath.split('?')[0];
  if (view === 'my-listings') return 'my-listings';
  if (asPath.startsWith('/host-home') || currentPath === '/host-home') return 'home';
  if (onMarketplace(currentPath, rawAsPath)) return 'marketplace';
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
  if (onMarketplace(p, as)) return 'marketplace';
  if (p === '/bookings' || as.startsWith('/bookings')) return 'bookings';
  if (p === '/chats' || as.startsWith('/chats')) return 'chats';
  if (p === '/notifications' || as.startsWith('/notifications')) return 'notifications';
  if (p === '/profile' || as.startsWith('/profile')) return 'profile';
  if (p === '/settings' || as.startsWith('/settings')) return 'settings';
  if (p === '/support' || as.startsWith('/support')) return 'support';
  return '';
}
