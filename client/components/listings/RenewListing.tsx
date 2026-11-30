import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../../lib/auth/AuthProvider';
import { checkListingPayment, LISTING_TIER_CARDS, startListingTierCheckout, type ListingPayment, type ListingTier, type PlanCard } from '../../lib/billing/pricing';
import { clearHostBillingCache } from '../../lib/billing/hostBilling';
import type { SavedStatus } from '../../lib/listings/hostListingActions';
import { CheckoutWindow } from '../billing/CheckoutWindow';
import { ListingTierChoice } from '../listWizard/ListingTierChoice';

// Bring back online: a Property or Shops & Offices listing whose Silver / Gold
// 30 days are over, and the host has no paid listing left to use. The
// pricing page (Silver, Gold) covers the page the host is on, VaRoom's
// checkout opens over it, and once the server confirms the payment `activate`
// puts the listing online, which uses that payment for its next 30 days.
// Paystack's own page (when its card window can't open) returns to /list to
// edit this listing, where saving it does the same.

export default function RenewListing({ listingId, title, activate, onRenewed, onFailed, onClose }: {
  listingId: string;
  title: string | null | undefined;
  /** Puts it online (Make available, or Relist) with the host's current token. */
  activate: (token: string | null) => Promise<SavedStatus>;
  onRenewed: (saved: SavedStatus) => void;
  /** Paid, but it could not go online: the payment waits for the next try. */
  onFailed: (message: string) => void;
  onClose: () => void;
}) {
  const { session } = useAuth();
  const token = session?.access_token || null;
  const [card, setCard] = useState<PlanCard | null>(null);
  const [activating, setActivating] = useState(false);

  // The checkout window has its own Escape.
  useEffect(() => {
    if (card || activating) return undefined;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [card, activating, onClose]);

  const signedIn = () => { if (!token) throw new Error('Please log in again to continue.'); return token; };
  const start = (payment: ListingPayment) => startListingTierCheckout(signedIn(), (card as PlanCard).id as ListingTier, payment, { edit: listingId });
  const paid = async () => {
    setCard(null);
    setActivating(true);
    // Settings → Plans & Billing shows the new payment.
    clearHostBillingCache();
    try {
      onRenewed(await activate(token));
    } catch (error) {
      onFailed(`Your payment is saved, but the listing could not go online: ${(error as Error).message}. Putting it online again uses that payment.`);
    }
  };

  return (
    <>
      {createPortal(
        <ListingTierChoice cards={LISTING_TIER_CARDS} onChoose={setCard} onClose={onClose} busy={Boolean(card) || activating}
          title="Bring it back online"
          sub={`Choose Silver or Gold for ${title ? `“${title}”` : 'this listing'}. It goes back online for 30 days as soon as your payment is confirmed.`} />,
        document.body,
      )}
      {card && (
        <CheckoutWindow open allowMpesa item={{ name: `${card.name} listing`, priceKes: card.monthly, per: '/listing', lines: card.features }}
          paidText="Bringing your listing back online…" start={start}
          confirm={(reference, waitingForPin) => checkListingPayment(signedIn(), reference, { waitingForPin })}
          onPaid={() => { void paid(); }} onClose={() => setCard(null)} />
      )}
    </>
  );
}
