import { useEffect, useRef } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { useAuth } from '../lib/auth/AuthProvider';
import { sideOfQuery } from '../lib/marketplace/marketplace';
import { rememberedSide, SIDES, startSide } from '../lib/marketplace/sides';
import { profileLoaded } from '../lib/types/profile';

// /marketplace, the address from before Stays and Properties: sign-in,
// onboarding, old links and pinned start pages still open it, and it moves
// them to a side, the rest of the link kept. The link's category decides,
// then the side used last on this device, then what the account says
// (startSide); a signed-in account with neither waits for its profile.
export default function MarketplaceRedirect() {
  const router = useRouter();
  const { status, user, profile, profileError } = useAuth();
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current || !router.isReady || status === 'loading') return;
    const known = sideOfQuery(router.query) || rememberedSide(user?.id || null);
    if (!known && status === 'signed-in' && !profileLoaded(profile) && !profileError) return;
    const side = known || startSide(null, status === 'signed-in' ? profile : null);
    sent.current = true;
    void router.replace({ pathname: SIDES[side].path, query: router.query });
  }, [router, status, user?.id, profile, profileError]);
  return <Head><title>VaRoom</title></Head>;
}
