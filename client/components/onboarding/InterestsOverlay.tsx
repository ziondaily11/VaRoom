import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { useAuth } from '../../lib/auth/AuthProvider';
import { preferredCategories } from '../../lib/marketplace/marketplace';
import { initialInterests, onboardingRedirect, orderedInterests, type Interest } from '../../lib/onboarding/onboarding';
import { OnboardingLayout } from './OnboardingParts';
import { ClientStep } from './OnboardingSteps';
import { INTERESTS_OVERLAY_STYLES, ONBOARDING_STYLES } from './onboardingStyles';

// A client's onboarding step, over the real Marketplace (?setup=interests,
// pages/marketplace.tsx): the "What are you looking for?" card, centred. Each
// pick re-ranks Marketplace behind it (onPicks), exactly as it is ranked once
// saved. Saving finishes onboarding: the card closes on the same page, or the
// client goes on to the link they signed in from.

export default function InterestsOverlay({ onPicks }: { onPicks: (preferred: string[]) => void }) {
  const router = useRouter();
  const { user, profile, refreshProfile } = useAuth();
  const [initial] = useState(() => initialInterests(profile?.interested_categories));
  const [picked, setPicked] = useState(initial.length);
  const panel = useRef<HTMLDivElement>(null);

  // Marketplace stays still behind the card.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panel.current?.focus();
    return () => { document.body.style.overflow = previous; };
  }, []);

  const onDraft = useCallback((draft: Interest[]) => {
    setPicked(draft.length);
    // The same rule and order as the saved profile, so saving reuses what is on screen.
    onPicks(preferredCategories({ role: 'client', looking_timeline: 'soon', interested_categories: orderedInterests(draft) }));
  }, [onPicks]);

  const finish = useCallback(async () => {
    const redirect = onboardingRedirect(router.query.redirect);
    try { await refreshProfile(); } catch { /* Marketplace reads the profile again on its next load. */ }
    if (redirect) { void router.replace(redirect); return; }
    const { setup: _setup, redirect: _redirect, ...rest } = router.query;
    void router.replace({ pathname: '/marketplace', query: rest }, undefined, { shallow: true, scroll: false });
  }, [router, refreshProfile]);

  if (!user) return null;
  return createPortal(
    <div className="onb-int-layer" role="dialog" aria-modal="true" aria-label="What are you looking for?">
      <Head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,700;9..144,900&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet" />
      </Head>
      <style dangerouslySetInnerHTML={{ __html: ONBOARDING_STYLES + INTERESTS_OVERLAY_STYLES }} />
      <div className="onb-int-panel" ref={panel} tabIndex={-1}>
        <OnboardingLayout progress={(1 + (picked ? 1 : 0)) / 2} stageKey="client" direction={null} wide>
          <ClientStep userId={user.id} initialInterests={initial} onDraft={onDraft} onDone={() => { void finish(); }} />
        </OnboardingLayout>
      </div>
    </div>,
    document.body,
  );
}
