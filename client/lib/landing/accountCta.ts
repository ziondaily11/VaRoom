import { accountRole, profileLoaded, type Profile } from '../types/profile';
import { onboardingPath, signInHome } from '../navigation/startPage';
import { BECOME_HOST_HREF } from '../becomeHost/becomeHost';

// The landing page for a visitor who is already signed in (the session this
// browser keeps): one button into the app instead of Sign in / Get started,
// named by role, and "List your space" goes where that account lists.

export interface AccountCta {
  label: string;
  href: string;
  /** Where "List your space" goes for this account. */
  listHref: string;
}

/** Null until a signed-in account's role is known (signed-out visitors keep Sign in / Get started). */
export function accountCta(profile: Pick<Profile, 'role' | 'onboarding_completed' | 'start_page' | 'partial'> | null | undefined): AccountCta | null {
  const role = accountRole(profile);
  if (!profile || !role) return null;
  // Not finished: the setup step. Not known yet (the cached stub): the start
  // page, which sends an unfinished account on to onboarding itself; aiming
  // there on a guess sends every finished account through onboarding instead.
  const finished = profile.onboarding_completed === true || !profileLoaded(profile);
  const href = finished ? signInHome(profile) : onboardingPath(role, null);
  const listHref = !finished ? href : role === 'host' ? '/list' : BECOME_HOST_HREF;
  return { label: role === 'host' ? 'Go to dashboard' : 'Go to Marketplace', href, listHref };
}
