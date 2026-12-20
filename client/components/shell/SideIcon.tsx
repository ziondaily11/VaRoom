import React from 'react';
import type { Side } from '../../lib/marketplace/sides';

// The sidebars' Stays (a bed) and Properties (a building) icons.
const PATHS: Record<Side, React.ReactNode> = {
  stays: <><path d="M2 5v15" /><path d="M2 9h17a3 3 0 0 1 3 3v8" /><path d="M2 16h20" /><path d="M6 9v7" /></>,
  properties: <><rect x="4" y="2" width="16" height="20" rx="2" /><path d="M9 22v-4h6v4" /><path d="M8 6h.01M12 6h.01M16 6h.01M8 10h.01M12 10h.01M16 10h.01M8 14h.01M12 14h.01M16 14h.01" /></>,
};

/** The two arrows on the button that switches to the other side. */
export const SwapIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 8h14m-4-4 4 4-4 4M20 16H6m4-4-4 4 4 4" /></svg>
);

export default function SideIcon({ side, size }: { side: Side; size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[side]}
    </svg>
  );
}
