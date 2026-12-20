import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import type { AuthState } from '../auth/AuthProvider';
import { profileLoaded } from '../types/profile';
import { rememberedSide, rememberSide, startSide, type Side } from './sides';

const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/**
 * The side Client Home and Host Home show: the side used last on this device,
 * else the account's own (startSide) once its profile row is read, or Stays
 * if it cannot be. Null until then, so the feed waits instead of loading the
 * wrong side. Choosing a side on Home remembers it, as opening one does.
 */
export function useHomeSide(userId: string | null, { profile, profileError }: Pick<AuthState, 'profile' | 'profileError'>): [Side | null, (side: Side) => void] {
  const [known, setKnown] = useState<{ userId: string; side: Side } | null>(null);
  useIsomorphicLayoutEffect(() => {
    if (!userId) return;
    const own = profileLoaded(profile) && profile?.id === userId;
    const side = rememberedSide(userId) || (own || profileError ? startSide(null, own ? profile : null) : null);
    if (side) setKnown((current) => (current?.userId === userId && current.side === side ? current : { userId, side }));
  }, [userId, profile, profileError]);
  const choose = useCallback((side: Side) => {
    if (!userId) return;
    rememberSide(userId, side);
    setKnown({ userId, side });
  }, [userId]);
  return [known && known.userId === userId ? known.side : null, choose];
}
