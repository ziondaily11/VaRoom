import React from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { Navbar } from './Navbar';
import type { LandingSection } from '../../lib/landing/sections';
import type { AccountCta } from '../../lib/landing/accountCta';

interface HeroSectionProps {
  isAuthOpen: boolean;
  onOpenAuth: (trigger: HTMLElement) => void;
  onOpenSignup: (trigger: HTMLElement) => void;
  /** The pages below the hero, for the top bar's links. */
  sections: LandingSection[];
  /** Signed in on this browser: the top bar's button into the app. */
  account: AccountCta | null;
}

// Opens the marketplace, client-side, with nothing filtered.
const FindPlaceButton: React.FC = () => (
  <Link
    href="/marketplace"
    data-magnetic
    className="landing-cta landing-cta-primary landing-cta-compact inline-flex !min-h-[48px] items-center justify-center gap-2 px-6 text-[14px] font-semibold no-underline"
  >
    <span>Find a place</span>
    <ArrowRight size={15} className="hero-cta-arrow" aria-hidden="true" />
  </Link>
);

// One left-aligned editorial block on every screen size: headline, support
// line, then the search. The proof sits apart, bottom-right on wide screens.
export const HeroSection: React.FC<HeroSectionProps> = ({ isAuthOpen, onOpenAuth, onOpenSignup, sections, account }) => (
  <section className="hero-section relative min-h-[100dvh] w-full max-w-full overflow-hidden box-border flex flex-col justify-between snap-page z-10 bg-transparent">
    {!isAuthOpen && (
      <>
        <Navbar onOpenAuth={onOpenAuth} onOpenSignup={onOpenSignup} sections={sections} account={account} />

        <div className="hero-animated-content relative z-30 mt-auto w-full max-w-full box-border px-[clamp(20px,4.2vw,72px)] pb-[clamp(28px,7vh,80px)] pt-8 flex flex-col items-start text-left md:flex-row md:items-end md:justify-between md:gap-12">
          <div className="flex flex-col items-start">
            {/* Large, light and tight: the headline owns the bottom-left, the button sits under it. */}
            <h1
              className="hero-headline m-0 max-w-[14ch] font-medium text-[clamp(40px,7.4vw,76px)] text-white tracking-[-0.045em] leading-[1] [text-wrap:balance] [text-shadow:0_2px_24px_rgba(0,0,0,0.3)]"
              style={{ fontFamily: 'var(--font-landing-display), var(--font-landing-sans), sans-serif' }}
            >
              Every kind of space, one place to book&nbsp;it.
            </h1>
            <div className="hero-cta mt-7">
              <FindPlaceButton />
            </div>
          </div>

          <p className="hero-subtitle m-0 mt-8 max-w-[340px] font-sans text-[13px] sm:text-[14px] text-white/75 leading-[1.6] [text-wrap:pretty] [text-shadow:0_1px_12px_rgba(0,0,0,0.4)] md:mt-0 md:pb-2">
            VaRoom brings homes, venues and workspaces across Kenya into one place. Compare real listings, then book with confidence.
          </p>
        </div>
      </>
    )}
  </section>
);
