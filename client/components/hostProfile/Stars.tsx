import React from 'react';
import { Star } from 'lucide-react';

// A rating's five stars, shared by the hero (over the photo) and the reviews
// tab (on the page). "light" dims the empty stars for a photo behind them;
// "ink" dims them against the page.

export default function Stars({ count, size = 13, tone = 'ink' }: { count: number; size?: number; tone?: 'light' | 'ink' }) {
  return (
    <span className="host-profile-stars" aria-hidden="true">
      {Array.from({ length: 5 }).map((_, index) => (
        <Star
          key={index}
          size={size}
          className={index < count ? 'host-profile-stars-on' : `host-profile-stars-off${tone === 'light' ? '' : ' host-profile-stars-off-ink'}`}
          fill={index < count ? 'currentColor' : 'none'}
          color="currentColor"
          strokeWidth={1.5}
        />
      ))}
    </span>
  );
}
