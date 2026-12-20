import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import BrandFont from '../BrandFont';
import { useRouter } from 'next/router';
import { useAuth } from '../../lib/auth/AuthProvider';
import { preferredCategories } from '../../lib/marketplace/marketplace';
import { SIDES, sideOfInterests } from '../../lib/marketplace/sides';
import { initialInterests, onboardingRedirect, orderedInterests, type Interest } from '../../lib/onboarding/onboarding';
import { OnboardingLayout } from './OnboardingParts';
import { ClientStep } from './OnboardingSteps';
import { INTERESTS_OVERLAY_STYLES, ONBOARDING_STYLES } from './onboardingStyles';

// A client's onboarding step, over the real Marketplace (?setup=interests on
// Stays or Properties, components/marketplace/MarketplacePage.tsx): the "What
// are you looking for?" card, centred. Each pick re-ranks the side behind it
// (onPicks), exactly as it is ranked once saved. Saving finishes onboarding:
// the client goes to the side most of their picks belong to (this one on a
// tie), or on to the link they signed in from.

export default function InterestsOverlay({ onPicks }: { onPicks: (preferred: string[]) => void }) {
  const router = useRouter();
  const { user, profile, refreshProfile } = useAuth();
  const [initial] = useState(() => initialInterests(profile?.interested_categories));
  const [picked, setPicked] = useState(initial.length);
  const picks = useRef<string[]>(orderedInterests(initial));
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
    picks.current = orderedInterests(draft);
    // The same rule and order as the saved profile, so saving reuses what is on screen.
    onPicks(preferredCategories({ role: 'client', looking_timeline: 'soon', interested_categories: orderedInterests(draft) }));
  }, [onPicks]);

  const finish = useCallback(async () => {
    const redirect = onboardingRedirect(router.query.redirect);
    try { await refreshProfile(); } catch { /* Marketplace reads the profile again on its next load. */ }
    if (redirect) { void router.replace(redirect); return; }
    const { setup: _setup, redirect: _redirect, ...rest } = router.query;
    const side = sideOfInterests(picks.current);
    void router.replace({ pathname: side ? SIDES[side].path : router.pathname, query: rest }, undefined, { shallow: true, scroll: false });
  }, [router, refreshProfile]);

  if (!user) return null;
  return createPortal(
    <div className="onb-int-layer" role="dialog" aria-modal="true" aria-label="What are you looking for?">
      <BrandFont />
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
