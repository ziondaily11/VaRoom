// VaRoom is being built in the open, and people visit to see how it is
// going. This is the only place that says so.
//
// Change `updated` and `next` as work lands. At launch, set `building` to
// false (or delete this file and the one import of it): every build state
// falls back to the plain empty state it would otherwise have shown, and
// nothing else has to be unpicked.

export const DEV_STATUS = {
  /** False at launch. Nothing then claims the site is unfinished. */
  building: true,
  /** The day the last visible change shipped, YYYY-MM-DD. */
  updated: '2026-12-02',
  /** What is being built now, in two or three words. */
  next: 'Maps and locations',
} as const;

const DAY = 86400000;
const utcDay = (date: Date) => Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());

/**
 * How long since the last change, for the chip: "today", "yesterday",
 * "3 days ago", "last week", "2 weeks ago". Empty when the date does not
 * parse or is in the future, so the chip can leave the clause out rather
 * than print something wrong.
 */
export function sinceLabel(updated: string, now: Date = new Date()): string {
  const then = Date.parse(`${updated}T00:00:00Z`);
  if (!Number.isFinite(then)) return '';
  const days = Math.round((utcDay(now) - then) / DAY);
  if (days < 0) return '';
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  const weeks = Math.round(days / 7);
  return weeks === 1 ? 'last week' : `${weeks} weeks ago`;
}
