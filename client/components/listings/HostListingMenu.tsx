import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/router';
import { useAuth } from '../../lib/auth/AuthProvider';
import {
  backOnlineText, changeListingStatus, deleteConfirmText, deleteLabel, deleteListing, duplicateListing, editHref, editLabel, invalidateListingFeeds,
  isDraft, isStatusPending, ListingActionError, listingShareUrl, markListing, PAYMENT_REQUIRED, paysPerListing, publishListingDeleted, publishListingUpdate,
  relistListing, requestsLabel, savedPatch, setListingStatus, setUnderOffer, sharesWithSheet, statusControls, undoOutcome, unitsPatch,
  type ListingPatch, type ListingStatus, type MenuListing, type SavedStatus, type ToastAction,
} from '../../lib/listings/hostListingActions';
import { isMarkedStatus, unitsLeft, type ListingOutcome } from '../../lib/listings/listingAction';
import RenewListing from './RenewListing';
import ListingLocationDialog from './ListingLocationDialog';
import { useListingMenuStyles } from './listingMenuStyles';

// The ⋮ menu on a host's own listing card (it replaced
// public/js/host-listing-controls.js). Every niche can edit, pause or make
// available, share, view its requests and analytics, duplicate and delete.
// Property, offices and shops are also marked sold / rented / leased (some
// units, or the whole listing), relisted, and a sale put under offer; when
// their Silver / Gold term is over, Bring back online (also offered when Make
// available or Relist needs a payment) pays for the next 30 days here. The
// dropdown opens over the page (fixed, kept inside the viewport, above the
// button when there is more room there).

export { useListingMenuStyles };

const stop = (event: React.SyntheticEvent) => { event.preventDefault(); event.stopPropagation(); };

const OUTCOME_COPY: Record<ListingOutcome, { verb: string; price: string }> = {
  sold: { verb: 'sold', price: 'Agreed sale price (KES)' },
  rented: { verb: 'rented', price: 'Agreed rent per month (KES)' },
  leased: { verb: 'leased', price: 'Agreed rent per month (KES)' },
};

type Dialog = { kind: 'delete' } | { kind: 'mark'; outcome: ListingOutcome } | { kind: 'relist' };
/** Paying for the next 30 days: what puts it online after the payment, and what else changes then (a relist's units). */
type Renewal = { activate: (token: string | null) => Promise<SavedStatus>; patch?: ListingPatch };

export interface HostListingMenuProps {
  listing: MenuListing;
  /** The page's toast; an action (Undo) is shown as a button in it. */
  notify: (message: string, action?: ToastAction) => void;
  /** The listing changed (optimistically, then confirmed or rolled back): its status, offer or units. */
  onChange?: (id: string, patch: ListingPatch) => void;
  onDeleted?: (id: string) => void;
  /** Class for the ⋮ button (the page styles it). */
  buttonClassName?: string;
}

export default function HostListingMenu({ listing, notify, onChange, onDeleted, buttonClassName = '' }: HostListingMenuProps) {
  useListingMenuStyles();
  const router = useRouter();
  const { session, user } = useAuth();
  const token = session?.access_token || null;
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number; maxHeight: number } | null>(null);
  const [saving, setSaving] = useState<ListingStatus | 'offer' | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState('');
  const [units, setUnits] = useState('1');
  const [amount, setAmount] = useState('');
  const [renewal, setRenewal] = useState<Renewal | null>(null);
  const [pinning, setPinning] = useState(false);
  const confirmRef = useRef<HTMLButtonElement | null>(null);

  const close = useCallback(() => { setOpen(false); setPosition(null); }, []);

  // Place the open menu: below the button, or above when there is more room.
  useLayoutEffect(() => {
    if (!open || !buttonRef.current || !menuRef.current) return;
    const button = buttonRef.current.getBoundingClientRect();
    const menu = menuRef.current.getBoundingClientRect();
    const maxHeight = Math.max(0, window.innerHeight - 16);
    const height = Math.min(menu.height, maxHeight);
    const below = window.innerHeight - button.bottom - 8;
    const above = button.top - 8;
    const openAbove = below < height && above > below;
    const top = openAbove ? button.top - Math.min(height, above) : Math.min(button.bottom + 4, window.innerHeight - height - 8);
    const left = Math.min(Math.max(8, button.right - menu.width), window.innerWidth - menu.width - 8);
    setPosition({ top: Math.max(8, top), left: Math.max(8, left), maxHeight });
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onDocument = (event: MouseEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      close();
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { close(); buttonRef.current?.focus(); } };
    document.addEventListener('click', onDocument);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('click', onDocument);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
    };
  }, [open, close]);

  useEffect(() => { if (dialog?.kind === 'delete') confirmRef.current?.focus(); }, [dialog]);

  // A change reaches the feed cache, the pages still listening for it, and this card's page.
  const apply = (patch: ListingPatch) => {
    publishListingUpdate(listing.id, patch);
    onChange?.(listing.id, patch);
  };
  // Analytics counts what was sold, rented or leased: drop this account's cached figures.
  const refreshAnalytics = () => { if (user) void import('../../lib/analytics/analyticsCache').then((cache) => cache.invalidateAnalytics(user.id)); };

  // Its paid term is over and no paid listing is left to use: Silver or Gold, here.
  const needsPayment = (code: string | null) => code === PAYMENT_REQUIRED && paysPerListing(listing);
  const closeRenewal = useCallback(() => setRenewal(null), []);

  // Also Bring back online: the server uses a paid listing the host has, else asks for one.
  const setStatus = async (status: ListingStatus) => {
    if (isStatusPending(listing.id)) return;
    setSaving(status);
    onChange?.(listing.id, { availability_status: status });
    const result = await changeListingStatus(token, listing, status);
    setSaving(null);
    if (!result) return;
    onChange?.(listing.id, savedPatch(result));
    if (needsPayment(result.code)) setRenewal({ activate: (fresh) => setListingStatus(fresh, listing.id, 'available') });
    else if (result.error) notify(result.error);
    else if (status === 'available' && paysPerListing(listing)) notify(backOnlineText(result));
  };

  const toggleOffer = async () => {
    const next = !listing.under_offer;
    setSaving('offer');
    try {
      apply({ under_offer: await setUnderOffer(token, listing.id, next) });
      notify(next ? 'Marked under offer' : 'No longer under offer');
    } catch (error) {
      notify(`Could not save the offer status: ${(error as Error).message}`);
    } finally {
      setSaving(null);
    }
  };

  const openDialog = (next: Dialog) => {
    setDialogError('');
    setAmount('');
    setUnits(next.kind === 'relist' ? String(unitsLeft(listing)) : '1');
    setDialog(next);
  };

  const undo = (outcomeId: string) => async () => {
    try {
      const restored = await undoOutcome(token, listing.id, outcomeId);
      apply({ availability_status: restored.availability_status, under_offer: restored.under_offer, ...unitsPatch(listing, restored.units_available) });
      refreshAnalytics();
      notify('Undone');
    } catch (error) {
      notify(`Could not undo: ${(error as Error).message}`);
    }
  };

  const mark = async (outcome: ListingOutcome) => {
    const count = Number(units);
    const price = amount.trim() === '' ? null : Number(amount.replace(/[,\s]/g, ''));
    if (!Number.isInteger(count) || count < 1 || count > unitsLeft(listing)) { setDialogError(`Choose between 1 and ${unitsLeft(listing)} units.`); return; }
    if (price !== null && !(Number.isFinite(price) && price >= 0)) { setDialogError('Enter the price as a number, or leave it empty.'); return; }
    setBusy(true);
    setDialogError('');
    try {
      const result = await markListing(token, listing.id, { outcome, units: count, agreedAmount: price });
      apply({ availability_status: result.listing.availability_status, under_offer: result.listing.under_offer, ...unitsPatch(listing, result.listing.units_available) });
      refreshAnalytics();
      setDialog(null);
      const offline = isMarkedStatus(result.listing.availability_status);
      notify(offline ? `Marked as ${OUTCOME_COPY[outcome].verb}` : `${count} ${count === 1 ? 'unit' : 'units'} marked ${OUTCOME_COPY[outcome].verb} · ${result.listing.units_available} left`,
        { label: 'Undo', run: undo(result.outcome.id) });
    } catch (error) {
      setDialogError((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const relist = async () => {
    const count = Number(units);
    if (listing.category === 'property' && (!Number.isInteger(count) || count < 1)) { setDialogError('Enter how many units are available.'); return; }
    setBusy(true);
    setDialogError('');
    try {
      const saved = await relistListing(token, listing.id, listing.category === 'property' ? count : null);
      apply({ ...savedPatch(saved), ...(listing.category === 'property' ? unitsPatch(listing, count) : {}) });
      refreshAnalytics();
      setDialog(null);
      notify('Back on the marketplace');
    } catch (error) {
      if (error instanceof ListingActionError && needsPayment(error.code)) {
        setDialog(null);
        const relistUnits = listing.category === 'property' ? count : null;
        setRenewal({ activate: (fresh) => relistListing(fresh, listing.id, relistUnits), patch: relistUnits ? unitsPatch(listing, relistUnits) : {} });
        return;
      }
      setDialogError((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // Phones and tablets: the share sheet. Computers: the link is copied.
  const share = async () => {
    const url = listingShareUrl(window.location.origin, listing.id);
    if (sharesWithSheet()) {
      try { await navigator.share({ title: `${listing.title || ''} — VaRoom`, url }); } catch (error) { if ((error as Error).name !== 'AbortError') notify('Unable to share listing'); }
      return;
    }
    if (!navigator.clipboard || !navigator.clipboard.writeText) { notify('Sharing is not supported in this browser'); return; }
    try { await navigator.clipboard.writeText(url); notify('Listing link copied'); } catch { notify('Unable to copy listing link'); }
  };

  const duplicate = async () => {
    try { await duplicateListing(token, listing.id); invalidateListingFeeds(); notify('Listing duplicated'); } catch (error) { notify((error as Error).message); }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await deleteListing(token, listing.id);
      setDialog(null);
      publishListingDeleted(listing.id);
      onDeleted?.(listing.id);
      notify(isDraft(listing) ? 'Draft listing permanently deleted' : 'Listing deleted');
    } catch (error) {
      setDialog(null);
      // The listing is gone even though its media cleanup failed (as host-listing-controls.js did).
      if (error instanceof ListingActionError && error.code === 'LISTING_DELETED_MEDIA_CLEANUP_FAILED') {
        publishListingDeleted(listing.id);
        onDeleted?.(listing.id);
      }
      notify((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const act = (run: () => void) => (event: React.MouseEvent) => { stop(event); close(); run(); };
  const requests = requestsLabel(listing);
  const confirmText = deleteConfirmText(listing);
  const left = unitsLeft(listing);
  const item = (label: React.ReactNode, run: () => void, options: { disabled?: boolean; busy?: boolean; className?: string } = {}) => (
    <button type="button" role="menuitem" className={`card-menu-item${options.className ? ` ${options.className}` : ''}`} disabled={options.disabled} aria-busy={options.busy} onClick={act(run)}>{label}</button>
  );

  let dialogBody: React.ReactNode = null;
  if (dialog?.kind === 'delete') {
    dialogBody = (
      <>
        <h2 id={`vr-dialog-${listing.id}`}>{confirmText.title}</h2>
        <p>{confirmText.body}</p>
        <div className="vr-listing-confirm-actions">
          <button type="button" className="vr-listing-confirm-cancel" disabled={busy} onClick={(event) => { stop(event); setDialog(null); }}>Keep listing</button>
          <button type="button" ref={confirmRef} className="vr-listing-confirm-delete" disabled={busy} onClick={(event) => { stop(event); void remove(); }}>Delete permanently</button>
        </div>
      </>
    );
  } else if (dialog?.kind === 'mark') {
    const copy = OUTCOME_COPY[dialog.outcome];
    const count = Number(units) || 0;
    dialogBody = (
      <form onSubmit={(event) => { stop(event); void mark(dialog.outcome); }}>
        <h2 id={`vr-dialog-${listing.id}`}>Mark {listing.title ? `“${listing.title}”` : 'this listing'} as {copy.verb}?</h2>
        <p>{left > 1 && count < left
          ? `${left - count} of ${left} units stay on the marketplace. These are counted as ${copy.verb} in your analytics.`
          : `It leaves the marketplace and counts as ${copy.verb} in your analytics. You can relist it later.`}</p>
        {left > 1 && (
          <label className="vr-listing-field">How many units? <small>({left} available)</small>
            <input type="number" inputMode="numeric" min={1} max={left} value={units} onChange={(event) => setUnits(event.target.value)} />
          </label>
        )}
        <label className="vr-listing-field">{copy.price} <small>optional</small>
          <input type="text" inputMode="numeric" autoComplete="off" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="Leave empty to skip" />
        </label>
        {dialogError && <p className="vr-listing-confirm-error" role="alert">{dialogError}</p>}
        <div className="vr-listing-confirm-actions">
          <button type="button" className="vr-listing-confirm-cancel" disabled={busy} onClick={(event) => { stop(event); setDialog(null); }}>Cancel</button>
          <button type="submit" className="vr-listing-confirm-ok" disabled={busy}>{busy ? 'Saving…' : `Mark as ${copy.verb}`}</button>
        </div>
      </form>
    );
  } else if (dialog?.kind === 'relist') {
    dialogBody = (
      <form onSubmit={(event) => { stop(event); void relist(); }}>
        <h2 id={`vr-dialog-${listing.id}`}>Relist {listing.title ? `“${listing.title}”` : 'this listing'}?</h2>
        <p>It goes back on the marketplace. If its paid period has ended, you will need a plan or a new listing term first.</p>
        {listing.category === 'property' && (
          <label className="vr-listing-field">Units available
            <input type="number" inputMode="numeric" min={1} value={units} onChange={(event) => setUnits(event.target.value)} />
          </label>
        )}
        {dialogError && <p className="vr-listing-confirm-error" role="alert">{dialogError}</p>}
        <div className="vr-listing-confirm-actions">
          <button type="button" className="vr-listing-confirm-cancel" disabled={busy} onClick={(event) => { stop(event); setDialog(null); }}>Cancel</button>
          <button type="submit" className="vr-listing-confirm-ok" disabled={busy}>{busy ? 'Relisting…' : 'Relist'}</button>
        </div>
      </form>
    );
  }

  return (
    <div className="card-menu-wrap vr-listing-menu-wrap" onClick={(event) => event.stopPropagation()}>
      <button
        ref={buttonRef}
        type="button"
        className={`card-menu-btn vr-listing-menu-btn ${buttonClassName}`.trim()}
        aria-label="Manage listing"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(event) => { stop(event); if (open) close(); else setOpen(true); }}
      >⋮</button>
      {open && typeof document !== 'undefined' && createPortal(
        <div
          ref={menuRef}
          className="card-menu-dropdown vr-listing-menu"
          role="menu"
          style={position ? { top: position.top, left: position.left, maxHeight: position.maxHeight } : { top: 0, left: 0, visibility: 'hidden' }}
          onClick={(event) => event.stopPropagation()}
        >
          {item(editLabel(listing), () => { void router.push(editHref(listing)); })}
          {item(listing.location_status === 'confirmed' ? 'Move the map pin' : 'Set exact location', () => setPinning(true))}
          <div className="card-menu-section">Change listing status</div>
          {statusControls(listing).map((control) => (
            <React.Fragment key={control.kind === 'mark' ? control.outcome : control.kind}>
              {control.kind === 'status' && item(saving === control.status ? 'Saving...' : control.label, () => { void setStatus(control.status); }, { disabled: Boolean(saving), busy: saving === control.status })}
              {control.kind === 'mark' && item(control.label, () => openDialog({ kind: 'mark', outcome: control.outcome }))}
              {control.kind === 'offer' && item(saving === 'offer' ? 'Saving...' : control.label, () => { void toggleOffer(); }, { disabled: Boolean(saving), busy: saving === 'offer' })}
              {control.kind === 'relist' && item(control.label, () => openDialog({ kind: 'relist' }))}
              {control.kind === 'renew' && item(saving === 'available' ? 'Checking...' : control.label, () => { void setStatus('available'); }, { disabled: Boolean(saving), busy: saving === 'available' })}
            </React.Fragment>
          ))}
          {item('Share listing', () => { void share(); })}
          {requests && item(requests, () => { void router.push(`/bookings?listing=${encodeURIComponent(listing.id)}`); })}
          {item('Open calendar', () => { void router.push(`/calendar?listing=${encodeURIComponent(listing.id)}`); })}
          {item('View analytics', () => { void router.push(`/analytics?listing=${encodeURIComponent(listing.id)}`); })}
          {item('Duplicate listing', () => { void duplicate(); })}
          {item(deleteLabel(listing), () => openDialog({ kind: 'delete' }), { className: 'destructive' })}
        </div>,
        document.body,
      )}
      {dialog && typeof document !== 'undefined' && createPortal(
        <div className="vr-listing-confirm" onClick={(event) => { stop(event); if (event.target === event.currentTarget && !busy) setDialog(null); }}>
          <div className="vr-listing-confirm-card" role={dialog.kind === 'delete' ? 'alertdialog' : 'dialog'} aria-modal="true" aria-labelledby={`vr-dialog-${listing.id}`}>
            {dialogBody}
          </div>
        </div>,
        document.body,
      )}
      {pinning && (
        <ListingLocationDialog
          listing={listing}
          onClose={() => setPinning(false)}
          onSaved={() => {
            setPinning(false);
            apply({ location_status: 'confirmed' });
            notify('Exact location saved');
          }}
        />
      )}
      {renewal && (
        <RenewListing listingId={listing.id} title={listing.title} activate={renewal.activate} onClose={closeRenewal}
          onRenewed={(saved) => { setRenewal(null); apply({ ...savedPatch(saved), ...renewal.patch }); if (renewal.patch) refreshAnalytics(); notify(backOnlineText(saved)); }}
          onFailed={(message) => { setRenewal(null); notify(message); }} />
      )}
    </div>
  );
}
