import type { SupabaseClient } from '@supabase/supabase-js';

// A host's start page: the sidebar page they pin, opened first after signing
// in (email and Google). Stored on the profile (`profiles.start_page`) so it
// follows the account across devices. Only the host sidebar's own pages can
// be pinned, so a stored value can never send anyone off VaRoom.

export const HOST_START_PAGES = [
  '/host-home',
  // The Marketplace row: it opens the side used last. Stays and Properties
  // were rows of their own once; hosts who pinned one still start there.
  '/marketplace',
  '/stays',
  '/properties',
  '/bookings',
  '/calendar',
  '/chats',
  '/notifications',
  '/host-home?view=my-listings',
  '/profile',
  '/analytics',
  '/settings',
  '/support',
  '/pricing',
] as const;

export type HostStartPage = typeof HOST_START_PAGES[number];

export function isHostStartPage(value: unknown): value is HostStartPage {
  return typeof value === 'string' && (HOST_START_PAGES as readonly string[]).includes(value);
}

/** The pinned page for this profile, or null (hosts only; anything unknown is ignored). */
export function startPageFor(profile: { role?: string | null; start_page?: string | null } | null | undefined): HostStartPage | null {
  if (!profile || profile.role !== 'host') return null;
  return isHostStartPage(profile.start_page) ? profile.start_page : null;
}

/** Where an account starts after signing in: a host's pinned page, else Host Home; clients their side (pages/marketplace.tsx). */
export function signInHome(profile: { role?: string | null; start_page?: string | null } | null | undefined): string {
  return startPageFor(profile) || (profile && profile.role === 'host' ? '/host-home' : '/marketplace');
}

/** Stays and Properties open a client's interests card over themselves at ?setup=interests. */
export const CLIENT_SETUP = 'interests';

/**
 * Where an account that has not finished onboarding goes: a client to the real
 * Marketplace with the interests card over it, anyone else to /onboarding
 * (which also settles an account whose role is not known yet).
 */
export function onboardingPath(role: string | null | undefined, redirect: string | null | undefined): string {
  const back = redirect ? `redirect=${encodeURIComponent(redirect)}` : '';
  if (role === 'client') return `/marketplace?setup=${CLIENT_SETUP}${back ? `&${back}` : ''}`;
  return `/onboarding${back ? `?${back}` : ''}`;
}

/** Pin a page (or null to unpin). Throws on failure. */
export async function saveStartPage(client: SupabaseClient, userId: string, page: HostStartPage | null): Promise<void> {
  const { error } = await client.from('profiles').update({ start_page: page }).eq('id', userId);
  if (error) throw new Error(error.message || 'Your start page could not be saved.');
}
