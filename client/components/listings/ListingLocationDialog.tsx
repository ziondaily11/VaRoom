import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { apiFetch } from '../../lib/api';
import { clearLocationCache } from '../../lib/maps/maps';
import { pinPayload, type Area, type Pin } from '../../lib/maps/placePicker';
import LocationPicker from '../listWizard/LocationPicker';
import { useListingMenuStyles } from './listingMenuStyles';

// Pins a listing that is already published, without walking the wizard again:
// the ⋮ menu and the card's own prompt open this. Listings made before the
// wizard had a picker have no pin at all, so their guests cannot be given
// directions and they cannot be ordered by distance.
//
// The host's own pin is read through the listing location endpoint (level 4,
// the only way exact coordinates leave the server) and saved with a PATCH, so
// listing_locations is written by the server as everywhere else.

interface DialogListing {
  id: string;
  title?: string | null;
  /** The general area, to point the map at before anything is pinned. */
  location_text?: string | null;
}

interface LocationAnswer {
  location?: { latitude?: number | null; longitude?: number | null; place_id?: string | null; formatted_address?: string | null } | null;
}

export default function ListingLocationDialog({ listing, onClose, onSaved }: {
  listing: DialogListing;
  onClose: () => void;
  /** Saved: the listing is pinned (its location_status is now 'confirmed'). */
  onSaved: (pin: Pin) => void;
}) {
  useListingMenuStyles();
  const [pin, setPin] = useState<Pin | null>(null);
  const [area, setArea] = useState<Area | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const titleId = `vr-pin-dialog-${listing.id}`;
  const closeRef = useRef<HTMLButtonElement | null>(null);

  // The pin it already has, if any, so a move starts from the current point.
  useEffect(() => {
    let cancelled = false;
    void apiFetch<LocationAnswer>(`/api/listings/${encodeURIComponent(listing.id)}/location`)
      .then((answer) => {
        if (cancelled) return;
        const saved = answer.location;
        if (saved && saved.latitude != null && saved.longitude != null) {
          setPin({
            lat: Number(saved.latitude), lng: Number(saved.longitude),
            placeId: saved.place_id || null, address: saved.formatted_address || null,
          });
        }
      })
      .catch(() => { /* No pin to start from; the host places one. */ })
      .finally(() => { if (!cancelled) setLoaded(true); });
    return () => { cancelled = true; };
  }, [listing.id]);

  useEffect(() => { closeRef.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !saving) onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  const onPick = useCallback((picked: Pin, pickedArea: Area | null) => {
    setPin(picked);
    setArea(pickedArea);
    setError('');
  }, []);

  const save = async () => {
    if (!pin) { setError('Pin the property on the map first.'); return; }
    setSaving(true);
    setError('');
    try {
      await apiFetch(`/api/listings/${encodeURIComponent(listing.id)}`, { method: 'PATCH', body: pinPayload(pin) });
      // Anyone looking at this listing's map should see the new point, not the
      // answer cached before it moved.
      clearLocationCache();
      onSaved(pin);
    } catch (saveError) {
      setError((saveError as Error).message || 'The location could not be saved. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="vr-listing-confirm" onClick={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}>
      <div className="vr-listing-confirm-card is-wide" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId}>{listing.title ? `Where is “${listing.title}”?` : 'Where is this property?'}</h2>
        <p>
          Guests see the general area while they browse. The exact location is shared only once you approve
          their booking — and it is what puts your listing in “near me” searches.
        </p>
        {loaded ? (
          <LocationPicker pin={pin} areaQuery={listing.location_text ? `${listing.location_text}, Kenya` : null} onPick={onPick} />
        ) : (
          <p className="vr-listing-pin-loading">Loading this listing’s location…</p>
        )}
        {area && (area.neighbourhood || area.city) && (
          <p className="vr-listing-pin-area">Google calls this {[area.neighbourhood, area.city].filter(Boolean).join(', ')}. Your listing keeps the area you wrote.</p>
        )}
        {error && <p className="vr-listing-confirm-error" role="alert">{error}</p>}
        <div className="vr-listing-confirm-actions">
          <button type="button" ref={closeRef} className="vr-listing-confirm-cancel" disabled={saving} onClick={onClose}>Cancel</button>
          <button type="button" className="vr-listing-confirm-ok" disabled={saving || !pin} onClick={() => { void save(); }}>
            {saving ? 'Saving…' : 'Save location'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
