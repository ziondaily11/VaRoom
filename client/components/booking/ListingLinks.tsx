import React from 'react';
import { newTabProps } from '../../lib/navigation/newTab';

// The end of a listing's page: the rules for booking it (or, for a listing
// only for sale, for buying it), staying safe, and the legal pages. Each link
// opens its section of the Terms, the Privacy Policy or the Help Centre in a
// tab of its own. The page places it twice, and CSS shows one: at the end of
// the details column on a computer, after the booking card on a phone.

type LinkGroup = { title: string; links: ReadonlyArray<readonly [label: string, href: string]> };

const DEALS = [
  ['No escrow', '/terms#no-escrow'],
  ['Agreements and documents', '/terms#agreements-and-documentation'],
] as const;

const BOOKINGS: LinkGroup = { title: 'Bookings', links: [
  ['How bookings work', '/terms#bookings'],
  ['Cancellations and refunds', '/terms#cancellations-and-refunds'],
  ['Paying your host', '/terms#payments-between-hosts-and-clients'],
  ...DEALS,
] };

const BUYING: LinkGroup = { title: 'Buying', links: [
  ['Purchases and property sales', '/terms#purchases-and-property-sales'],
  ['Property deals between users', '/terms#property-transactions-and-user-relationships'],
  ['Paying the seller', '/terms#payments-between-hosts-and-clients'],
  ...DEALS,
] };

const SAFETY: LinkGroup = { title: 'Safety', links: [
  ['Staying safe', '/support#help-stay-safe'],
  ['Keep chats on VaRoom', '/terms#contacting-hosts-outside-varoom'],
  ['Report a listing', '/support#help-report-listing'],
  ['Reviews and complaints', '/terms#reviews-complaints-and-reports'],
] };

const LEGAL: LinkGroup = { title: 'Legal', links: [
  ['Terms of Service', '/terms'],
  ['Privacy Policy', '/privacy'],
  ['Community guidelines', '/terms#prohibited-conduct'],
  ['Cookie policy', '/privacy#cookies'],
  ['Help Centre', '/support'],
] };

/** The link columns for a listing: "Buying" in place of "Bookings" when it is only for sale. */
export function listingLinkGroups(saleOnly: boolean): LinkGroup[] {
  return [saleOnly ? BUYING : BOOKINGS, SAFETY, LEGAL];
}

export default function ListingLinks({ saleOnly, place }: { saleOnly: boolean; place: 'details' | 'end' }) {
  return (
    <footer className={`listing-links on-${place}`} aria-label="Help and policies">
      {listingLinkGroups(saleOnly).map((group) => (
        <nav className="listing-links-group" key={group.title} aria-label={group.title}>
          <h2 className="listing-links-title">{group.title}</h2>
          <ul>
            {group.links.map(([label, href]) => <li key={href}><a href={href} {...newTabProps(href)}>{label}</a></li>)}
          </ul>
        </nav>
      ))}
    </footer>
  );
}
