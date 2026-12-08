import React from 'react';
import Link from 'next/link';
import type { VerifyState } from '../../lib/verification/hostVerification';

// VaRoom's verification marks, the only ones the app draws:
// - VerifiedBadge, the crimson seal after a verified HOST's name.
// - VerifiedListingMark, the roof with a tick on a listing VaRoom checked the
//   host may list (listings.rights_verified, with the host verified).
// - GetVerifiedLink, the outlined seal pill after a host's own name: the way
//   into /get-verified (lib/verification/hostVerification.ts).
// Both marks are set only from the admin page. Each carries its label for
// screen readers and as its hover tip. They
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

export const VERIFIED_LISTING_LABEL = 'Verified by VaRoom: the host may list this space';

/** The roof with a tick on a checked listing: pass `host.verified && listing.rights_verified`. Renders nothing unless `verified` is true. */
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

const rowStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', minWidth: 0, maxWidth: '100%' };
const clipStyle: React.CSSProperties = { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

/**
 * A title or name cut with "…" when it is too long, with its mark (and
 * anything after it) always shown: inside a cut element the mark was cut too.
 * For elements that show one line; the element keeps its own font.
 */
export function MarkedText({ children, mark }: { children: React.ReactNode; mark: React.ReactNode }) {
  // The whole text on hover, since it may be cut.
  const full = typeof children === 'string' ? children : undefined;
  return <span style={rowStyle} data-marked-text=""><span style={clipStyle} title={full}>{children}</span>{mark}</span>;
}

const PILL_TEXT: Record<VerifyState, string> = { start: 'Get verified', review: 'In review', rejected: 'Fix and resend', rights: 'Verify your spaces', paused: 'Verification paused' };
const pillStyle: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 6, marginLeft: 12, padding: '4px 11px 4px 8px', verticalAlign: 'middle',
  border: `1px solid ${CRIMSON}`, borderRadius: 999, background: 'rgba(196, 30, 58, 0.12)', color: 'inherit',
  fontFamily: 'var(--font-body)', fontWeight: 600, fontSize: '0.9rem', lineHeight: 1.2,
  letterSpacing: 0, textDecoration: 'none', whiteSpace: 'nowrap',
};

/** The outlined seal (no fill) of a host not verified yet. */
export function OutlineSeal({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ flex: 'none' }}>
      <polygon points={SEAL} fill="none" stroke={CRIMSON} strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M7.4 12.3l3.1 3.1 6.1-6.3" fill="none" stroke={CRIMSON} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** After a host's own name: "Get verified", "In review", "Fix and resend", (verified) "Verify your spaces", or "Verification paused". Nothing when `state` is null. */
export function GetVerifiedLink({ state }: { state: VerifyState | null | undefined }) {
  if (!state) return null;
  return (
    <Link href="/get-verified" style={pillStyle} data-get-verified={state}>
      <OutlineSeal />{PILL_TEXT[state]}
    </Link>
  );
}
