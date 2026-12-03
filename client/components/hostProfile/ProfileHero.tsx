import React, { useRef, useState } from 'react';
import { Camera, X } from 'lucide-react';
import { bannerFileOk, bannerUrl, removeBanner, uploadBanner } from '../../lib/profile/profilePage';
import MenuButton from '../shell/MenuButton';
import { VerifiedBadge } from '../ui/VerifiedMarks';
import Stars from './Stars';
import type { HostProfileRow } from '../../lib/profile/hostProfile';

// The top of a host's public page: their best photo, with their name, handle,
// city and rating on it over a scrim, and the one action for this visitor.
//
// The photo is the host's banner if they set one, otherwise the first photo
// of their first listing (heroPhoto), otherwise the page's own gradient. The
// host can still add, change or remove the banner here, as on the banner this
// replaced. MenuButton stays in the corner: on phones it is the only way to
// the rest of the app.

export default function ProfileHero({
  host, avatarUrl, heroPhoto, heroCaption, isOwner = false, token = null, viewerId = null, rating, reviewCount, actions, onBannerChange,
}: {
  host: HostProfileRow;
  avatarUrl: string | null;
  /** The listing photo to fall back on when the host set no banner. */
  heroPhoto: string | null;
  /** What that listing is, when the photo came from one ("Studio in Westlands"). */
  heroCaption: string | null;
  isOwner?: boolean;
  token?: string | null;
  viewerId?: string | null;
  /** The host's average rating, or null when nobody has rated them. */
  rating: number | null;
  reviewCount: number;
  /** Get in touch for a visitor, Edit profile for the host. */
  actions?: React.ReactNode;
  onBannerChange?: (key: string | null) => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    if (!bannerFileOk(file)) {
      setMessage('Choose a JPEG, PNG, WebP, or GIF image under 15 MB.');
      if (inputRef.current) inputRef.current.value = '';
      return;
    }
    if (!token || viewerId !== host.id) { setMessage('Sign in as this host to change the banner.'); return; }
    setBusy(true);
    setMessage('');
    try {
      const key = await uploadBanner(token, file, host.banner_image_key);
      onBannerChange?.(key);
      setMessage('Banner updated.');
    } catch (error) {
      setMessage((error as Error).message || 'Banner upload failed.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const remove = async () => {
    if (!token || viewerId !== host.id) { setMessage('Sign in as this host to change the banner.'); return; }
    setBusy(true);
    setMessage('');
    try {
      await removeBanner(token);
      onBannerChange?.(null);
      setMessage('Banner removed.');
    } catch (error) {
      setMessage((error as Error).message || 'Could not remove the banner. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const openFilePicker = () => {
    const input = inputRef.current as (HTMLInputElement & { showPicker?: () => void }) | null;
    if (!input) return;
    input.value = '';
    if (typeof input.showPicker === 'function') {
      try { input.showPicker(); return; } catch (error) { console.warn('Native banner file picker could not open; trying the click fallback.', error); }
    }
    input.click();
  };

  const banner = bannerUrl(host.banner_image_key);
  const photo = banner || heroPhoto;
  const name = host.full_name || 'Host';
  const caption = banner ? null : heroCaption;

  return (
    <header className="host-profile-hero">
      {/* Decorative: the identity below names the host, and the listing has its own card. */}
      {photo && <img className="host-profile-hero-photo" src={photo} alt="" aria-hidden="true" />}
      <div className="host-profile-hero-top">
        <MenuButton />
        {isOwner && (
          <div className="host-profile-banner-actions">
            <input ref={inputRef} className="host-profile-banner-file-input" type="file" accept="image/jpeg,image/png,image/webp,image/gif" aria-label="Choose profile banner image" onChange={(event) => { void handleFile(event.target.files?.[0]); }} />
            <button type="button" disabled={busy} onClick={openFilePicker}><Camera size={15} aria-hidden="true" />{busy ? 'Saving…' : host.banner_image_key ? 'Change banner' : 'Add banner'}</button>
            {host.banner_image_key && <button type="button" disabled={busy} aria-label="Remove profile banner" onClick={() => { void remove(); }}><X size={15} aria-hidden="true" />Remove</button>}
          </div>
        )}
      </div>
      {message && <span className="host-profile-banner-message" role="status">{message}</span>}
      {/* What the visitor is looking at, low over the scrim where it stays readable. */}
      {caption && photo && !isOwner && <span className="host-profile-hero-shot">{caption}</span>}
      <section className="host-profile-identity" aria-label={`${name} profile`}>
        {avatarUrl ? (
          <img className="host-profile-avatar" src={avatarUrl} alt={name} />
        ) : (
          <div className="host-profile-avatar host-profile-avatar-fallback" aria-label={`${name} profile photo unavailable`}>
            {(host.full_name || 'H').charAt(0).toUpperCase()}
          </div>
        )}
        <div className="host-profile-identity-who">
          <div className="host-profile-name">
            {host.full_name && <h1>{host.full_name}</h1>}
            <VerifiedBadge verified={host.verified} size={20} />
          </div>
          {/* Handle, city and rating, separated only where both sides exist.
              A host nobody has rated says so in the figures, not twice here. */}
          <div className="host-profile-line">
            {[
              host.username ? <span key="handle">@{host.username}</span> : null,
              host.city ? <span key="city">{host.city}</span> : null,
              rating !== null ? (
                <span className="host-profile-rating" key="rating" aria-label={`${rating.toFixed(1)} out of 5, ${reviewCount} ${reviewCount === 1 ? 'review' : 'reviews'}`}>
                  <Stars count={Math.round(rating)} tone="light" />
                  <span className="host-profile-rating-value">{rating.toFixed(1)}</span>
                </span>
              ) : null,
            ].filter(Boolean).map((part, index) => (
              <React.Fragment key={(part as React.ReactElement).key}>
                {index > 0 && <span className="host-profile-line-sep" aria-hidden="true">·</span>}
                {part}
              </React.Fragment>
            ))}
          </div>
        </div>
        {actions}
      </section>
    </header>
  );
}
