// The signed-in user's `profiles` row, limited to the columns the app shell
// and pages read about the current account (see PROFILE_COLUMNS).
export type AccountRole = 'host' | 'client';

export interface Profile {
  id: string;
  full_name: string | null;
  username: string | null;
  avatar_url: string | null;
  role: AccountRole | string | null;
  onboarding_completed: boolean | null;
  interested_categories: string[] | null;
  looking_timeline: string | null;
  verified: boolean | null;
  /** A host's niche (exactly one once chosen). Absent on profiles cached before it was read. */
  listing_categories?: string[] | null;
  /** Set while the account is deactivated (Settings → Account Status); signing in again clears it. */
  deactivated_at?: string | null;
  /** A host's pinned start page (lib/navigation/startPage.ts); null for the usual home. */
  start_page?: string | null;
  /**
   * Set on the cached stub AuthProvider shows before the row has been read
   * (lib/auth/AuthProvider.tsx): only the identity on it (id, name, username,
   * picture, role) is known. Every other field is unread, not false.
   */
  partial?: true;
}

export function accountRole(profile: Pick<Profile, 'role'> | null | undefined): AccountRole | null {
  return profile && (profile.role === 'host' || profile.role === 'client') ? profile.role : null;
}

/** Whether the `profiles` row itself has been read, rather than the cached stub. */
export function profileLoaded(profile: Pick<Profile, 'partial'> | null | undefined): boolean {
  return Boolean(profile && profile.partial !== true);
}

/**
 * Whether this account still has onboarding to finish. Not known yet is not
 * evidence that it is unfinished, so the cached stub sends nobody to
 * onboarding and back again.
 */
export function needsOnboarding(profile: Pick<Profile, 'partial' | 'onboarding_completed'> | null | undefined): boolean {
  return profileLoaded(profile) && profile?.onboarding_completed !== true;
}

export type CompletedClientProfile = Profile & { role: 'client'; looking_timeline: string; interested_categories: string[] };

/** The profile of a client who finished onboarding and set their preferences, else null. */
export function completedClientProfile(profile: Profile | null | undefined): CompletedClientProfile | null {
  if (!profile || profile.role !== 'client' || profile.onboarding_completed !== true) return null;
  if (typeof profile.looking_timeline !== 'string' || !Array.isArray(profile.interested_categories)) return null;
  return profile as CompletedClientProfile;
}
