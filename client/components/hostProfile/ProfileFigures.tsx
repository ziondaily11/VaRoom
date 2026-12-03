import React from 'react';

// The three figures under the hero: how many spaces the host lists, how they
// are rated, and how long they have been on VaRoom. Every figure is read from
// the data already loaded for the page; a figure with nothing real behind it
// (a host with no join date) is left out rather than filled in.

export interface Figure { value: string; label: string }

/** The figures for a host, in reading order. */
export function hostFigures({ spaces, rating, reviewCount, createdAt }: {
  spaces: number;
  rating: number | null;
  reviewCount: number;
  createdAt: string | null;
}): Figure[] {
  const figures: Figure[] = [
    { value: String(spaces), label: spaces === 1 ? 'Space listed' : 'Spaces listed' },
    rating === null
      ? { value: 'No ratings', label: 'Rating' }
      : { value: rating.toFixed(1), label: reviewCount === 1 ? '1 review' : `${reviewCount} reviews` },
  ];
  const year = createdAt ? new Date(createdAt).getFullYear() : null;
  if (year && Number.isFinite(year)) figures.push({ value: String(year), label: 'Host since' });
  return figures;
}

export default function ProfileFigures({ figures }: { figures: Figure[] }) {
  if (!figures.length) return null;
  return (
    <div className="host-profile-figures">
      {figures.map((figure) => (
        <div className="host-profile-figure" key={figure.label}>
          <div className="host-profile-figure-value">{figure.value}</div>
          <div className="host-profile-figure-label">{figure.label}</div>
        </div>
      ))}
    </div>
  );
}
