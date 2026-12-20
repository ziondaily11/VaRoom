// A listing's page (/booking) opens in a tab of its own, so the list it was
// picked from (Stays, Properties, a profile, a chat, a feed) stays exactly
// where it was. A visitor who must sign in first stays in the same tab.

/** For a link to a listing's page. */
export const LISTING_TAB = { target: '_blank', rel: 'noopener' } as const;

/** Opens a listing's page in a new tab (call it from the click itself, or it is blocked as a pop-up). */
export function openListingTab(href: string): void {
  window.open(href, '_blank', 'noopener');
}
