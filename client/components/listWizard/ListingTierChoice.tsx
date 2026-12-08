import React, { useEffect, useRef } from 'react';
import Link from 'next/link';
import type { PlanCard } from '../../lib/billing/pricing';
import { PlanCards } from '../pricing/PlanCards';
import { PRICING_STYLES } from '../pricing/pricingStyles';

// Before a host can publish: Property and Shops & Offices pick Silver or Gold
// (paid once per listing); Airbnb, Hotel and Venue pick their monthly plan
// (listings stay online while it runs). When every listing an Airbnb or Venue
// plan includes is online (`limit`), it offers that plan's upgrades instead.
// It is the pricing page laid over the step card, without its "Pricing"
// headline. Choosing a plan opens VaRoom's checkout
// window over the page. With `onClose` it covers the whole screen of the
// page it opens on (Bring back online, from a listing's ⋮ menu).

const TIER_CHOICE_STYLES = `
  .tier-choice-overlay .tier-choice-title{ position:relative; z-index:1; text-align:center; font-size:2.3em; font-weight:700; letter-spacing:-.02em; line-height:1.15; }
  .tier-choice-overlay .tier-choice-sub{ position:relative; z-index:1; max-width:56ch; margin:.5em auto 1.6em; text-align:center; font-size:1.1em; line-height:1.5; color:var(--muted); }
  .tier-choice-overlay .tier-choice-note{ position:relative; z-index:1; max-width:56ch; margin:1.1em auto 0; text-align:center; font-size:.95em; line-height:1.5; color:var(--muted); }
  .tier-choice-overlay .tier-choice-note a{ font-weight:600; color:var(--ink); text-decoration:underline; text-underline-offset:3px; }
  .tier-choice-overlay .tier-choice-back{ position:relative; z-index:1; display:block; width:max-content; margin:1.6em auto 0; color:var(--muted); font-size:1em; font-weight:600; text-decoration:underline; text-underline-offset:3px; }
  .tier-choice-overlay .tier-choice-back:focus-visible{ outline:3px solid rgba(196,30,58,.45); outline-offset:2px; }
  .tier-choice-overlay.is-screen{ position:fixed; inset:0; z-index:1200; overflow-y:auto; overscroll-behavior:contain; animation:tier-choice-fade 200ms ease-out both; }
  .tier-choice-overlay.is-screen .pricing-page{ min-height:100%; }
  .tier-choice-overlay.is-screen .pricing-wrap{ padding-top:2.2em; }
  @keyframes tier-choice-fade{ from{ opacity:0; } to{ opacity:1; } }
  @media (prefers-reduced-motion:reduce){ .tier-choice-overlay.is-screen{ animation:none; } }
`;

export function ListingTierChoice({ cards, onChoose, limit = null, title: ownTitle, sub: ownSub, note, onClose, busy = false }: {
  cards: PlanCard[];
  onChoose: (card: PlanCard) => void;
  /** The host's plan and how many listings it includes online, all in use. */
  limit?: { planId: string; limit: number } | null;
  title?: string;
  sub?: string;
  /** One line under the cards (hosts with many spaces are pointed at the packages). */
  note?: React.ReactNode;
  /** "Not now" closes it (instead of going back to Home), and it covers the screen. */
  onClose?: () => void;
  /** A checkout is open over it: the plan buttons wait. */
  busy?: boolean;
}) {
  const page = useRef<HTMLDivElement>(null);
  // Focus starts on the recommended plan (the first upgrade when the host is on it).
  useEffect(() => { page.current?.querySelector<HTMLButtonElement>('.plan--featured .plan-cta:not(:disabled), .plan-cta:not(:disabled)')?.focus({ preventScroll: true }); }, []);
  const perListing = cards.every((card) => card.perListing);
  const current = limit ? cards.find((card) => card.id === limit.planId) : undefined;
  const upgrades = cards.filter((card) => card !== current).length;
  const title = ownTitle || (limit ? 'Upgrade to list more' : perListing ? 'Choose your listing plan' : 'Choose your plan');
  const sub = ownSub || (limit
    ? `Your ${current ? current.name : 'current'} plan includes ${limit.limit} listing${limit.limit === 1 ? '' : 's'} online, and all are in use. ${upgrades ? 'Upgrade for more, or pause a listing to publish this one.' : 'Pause a listing to publish this one.'}`
    : perListing
      ? 'Pay once for this listing, then fill it in. It stays live for 30 days from when you publish it.'
      : 'Your listings stay online while your plan is paid. It renews monthly; cancel anytime in Settings.');
  return (
    <div className={`tier-choice-overlay${onClose ? ' is-screen' : ''}`} role="dialog" aria-modal="true" aria-labelledby="tier-choice-title" aria-describedby="tier-choice-sub">
      <style dangerouslySetInnerHTML={{ __html: PRICING_STYLES + TIER_CHOICE_STYLES }} />
      <div className="pricing-page" ref={page}>
        <div className="pricing-bg" aria-hidden="true" />
        <div className="pricing-wrap">
          <h2 className="tier-choice-title" id="tier-choice-title">{title}</h2>
          <p className="tier-choice-sub" id="tier-choice-sub">{sub}</p>
          <PlanCards cards={cards} currentId={limit ? limit.planId : null} busy={busy} onChoose={onChoose} />
          {note && <p className="tier-choice-note">{note}</p>}
          {onClose
            ? <button type="button" className="tier-choice-back" onClick={onClose}>Not now</button>
            : <Link href="/host-home" className="tier-choice-back">Not now, back to Home</Link>}
        </div>
      </div>
    </div>
  );
}
