import React from 'react';

// VaRoom's two verification marks, the only ones the app draws:
// - VerifiedBadge, the crimson seal after a verified HOST's name.
// - VerifiedListingMark, the roof with a tick on a listing whose host is verified.
// Only hosts are verified (profiles.verified, set from the admin page). Each
// carries "Verified by VaRoom" for screen readers and as its hover tip. They
// are inline SVGs sized in px, aligned with the text they follow; nothing moves.

export const VERIFIED_LABEL = 'Verified by VaRoom';
const CRIMSON = '#C41E3A';
const SEAL = '12,1 15.48,3.59 19.78,4.22 20.41,8.52 23,12 20.41,15.48 19.78,19.78 15.48,20.41 12,23 8.52,20.41 4.22,19.78 3.59,15.48 1,12 3.59,8.52 4.22,4.22 8.52,3.59';
const markStyle: React.CSSProperties = { display: 'inline-block', flex: 'none', verticalAlign: '-0.15em', marginLeft: '0.25em' };

/** The seal after a verified host's name. Renders nothing unless `verified` is true. */
export function VerifiedBadge({ verified, size = 16, className }: { verified: boolean | null | undefined; size?: number; className?: string }) {
  if (verified !== true) return null;
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" role="img" aria-label={VERIFIED_LABEL} style={markStyle} data-verified-badge="">
      <title>{VERIFIED_LABEL}</title>
      <polygon points={SEAL} fill={CRIMSON} stroke={CRIMSON} strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M7.4 12.3l3.1 3.1 6.1-6.3" fill="none" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export const VERIFIED_LISTING_LABEL = 'Listed by a host verified by VaRoom';

/** The roof with a tick on a listing whose host is verified. Renders nothing unless `verified` is true. */
export function VerifiedListingMark({ verified, size = 16, className }: { verified: boolean | null | undefined; size?: number; className?: string }) {
  if (verified !== true) return null;
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" role="img" aria-label={VERIFIED_LISTING_LABEL} style={markStyle} data-verified-listing="">
      <title>{VERIFIED_LISTING_LABEL}</title>
      <path d="M12 2.2 21.6 9.9V20a1.8 1.8 0 0 1-1.8 1.8H4.2A1.8 1.8 0 0 1 2.4 20V9.9Z" fill={CRIMSON} stroke={CRIMSON} strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M7.4 14.1l3.1 3.1 6.1-6.3" fill="none" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
