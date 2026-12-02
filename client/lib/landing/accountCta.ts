import { accountRole, type Profile } from '../types/profile';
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
export function accountCta(profile: Pick<Profile, 'role' | 'onboarding_completed' | 'start_page'> | null | undefined): AccountCta | null {
  const role = accountRole(profile);
  if (!profile || !role) return null;
  // Not finished (or not known yet): the setup step, which sends a finished account on to its start page.
  const href = profile.onboarding_completed === true ? signInHome(profile) : onboardingPath(role, null);
  const listHref = profile.onboarding_completed !== true ? href : role === 'host' ? '/list' : BECOME_HOST_HREF;
  return { label: role === 'host' ? 'Go to dashboard' : 'Go to Marketplace', href, listHref };
}
