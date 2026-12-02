import React from 'react';

/**
 * Behind host onboarding: a full-bleed room photo with the VaRoom name on the
 * left; OnboardingLayout's `split` puts the card on the right. Nothing to focus.
 */
export function HostBackdrop() {
  return (
    <div className="onb-host" aria-hidden="true">
      <img src="/assets/onboarding/host-onboarding.webp" srcSet="/assets/onboarding/host-onboarding-900.webp 900w, /assets/onboarding/host-onboarding.webp 1672w"
        sizes="100vw" alt="" width={1672} height={941} fetchPriority="high" decoding="async" draggable={false} />
      <div className="onb-host-name"><span>Va</span>Room</div>
    </div>
  );
}
