import React from 'react';

/**
 * Behind the onboarding card: a blurred outline of the home this account is
 * about to land on (the sidebar, the feed and the right rail; hosts get the
 * List a space button and listing cards, clients the taller video cards).
 * Plain markup and CSS only: no data, no images, nothing to focus.
 */
export function HomeBackdrop({ role }: { role: 'host' | 'client' }) {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => <b key={i} />);
  return (
    <div className={`onb-home is-${role}`} aria-hidden="true">
      <div className="onb-home-frame">
        <div className="onb-home-nav">
          <div className="onb-home-logo"><span>Va</span>Room</div>
          {role === 'host' && <div className="onb-home-cta" />}
          {Array.from({ length: 6 }, (_, i) => <div key={i} className="onb-home-navrow"><i />{lines(1)}</div>)}
          <div className="onb-home-navrow is-identity"><i />{lines(1)}</div>
        </div>
        <div className="onb-home-feed">
          <div className="onb-home-tabs">{lines(4)}</div>
          {[0, 1, 2].map((tone) => (
            <div key={tone} className="onb-home-card">
              <div className={`onb-home-media tone-${tone}`} />
              {lines(2)}
            </div>
          ))}
        </div>
        <div className="onb-home-rail">
          {[3, 4, 3].map((count, i) => <div key={i} className="onb-home-railcard">{lines(count)}</div>)}
        </div>
      </div>
    </div>
  );
}
