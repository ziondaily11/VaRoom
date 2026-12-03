import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import Link from 'next/link';
import HostListingMenu from '../listings/HostListingMenu';
import type { ListingPatch, ToastAction } from '../../lib/listings/hostListingActions';
import { useVideoPlayer } from '../media/lazyVideoPlayer';
import { timeAgo, type FeedListing } from '../../lib/hostHome/hostHome';
import { MOBILE_QUERY, sizeVideoStage } from '../../lib/hostHome/mediaStage';
import { FEED_PHOTO_SIZES, feedImageHints, feedPhotoSrcSet, isSlideNear } from '../../lib/discover/feedMedia';
import { videoSlide } from '../../lib/clientHome/video';
import { postedAt } from '../../lib/discover/feedCursor';
import type { FeedLikeState } from '../../lib/listings/listingLikes';
import { hostProfilePath } from '../../lib/profile/usernames';
import { ICONS, Svg } from './hostHomeIcons';
import { MapLink } from '../maps/LocationCard';
import { VerifiedBadge, VerifiedListingMark } from '../ui/VerifiedMarks';
import { listingAction, statusLabel } from '../../lib/listings/listingAction';

// One Discover card on Host home, unchanged from legacy-pages/host-home.html:
// the host (your own listings link to your profile and show the owner menu,
// others show Report), the caption, a status banner, the photos (carousel)
// or the video, and Book (Rent, Buy, Lease… by listing type) · Chat · Like · Save.

export interface CardVideo {
  url: string; thumbnailUrl: string | null; width?: number | null; height?: number | null;
  /** Its slide among the listing's photos; 0, the cover, unless the host moved it. */
  position: number;
}
export type MediaState = 'unknown' | 'loading' | 'ready' | 'no-media' | 'unavailable';

interface Props {
  listing: FeedListing;
  /** The card's position in the feed (the first card's photo loads first; viewer order). */
  index?: number;
  userId: string;
  photoUrl: (storagePath: string) => string | null;
  avatarUrl: (value: string | null | undefined) => string | null;
  like: FeedLikeState;
  saved: boolean;
  video: CardVideo | null;
  mediaState: MediaState;
  /** Changes when the feed's width or breakpoint changes. */
  layoutVersion: number;
  menuOpen: boolean;
  onMenu: (open: boolean) => void;
  onLike: () => void;
  onSave: () => void;
  onChat: () => void;
  onReport: () => void;
  notify: (message: string, action?: ToastAction) => void;
  onChange: (id: string, patch: ListingPatch) => void;
  onDeleted: (id: string) => void;
  refreshVideo: () => Promise<string | null>;
}

function ActionRow({ listing, own, like, saved, onLike, onSave, onChat, extraClass = '' }: {
  listing: FeedListing; own: boolean; like: FeedLikeState; saved: boolean; onLike: () => void; onSave: () => void; onChat: () => void; extraClass?: string;
}) {
  const unavailableListing = Boolean(listing.availability_status && listing.availability_status !== 'available');
  const cls = (base: string) => `${base}${extraClass}`;
  return (
    <>
      {own || unavailableListing
        ? <span className={cls('action-btn disabled')} title="This is your listing"><Svg markup={ICONS.book} />{listingAction(listing)}</span>
        : <Link href={`/booking?listing=${listing.id}`} className={cls('action-btn')}><Svg markup={ICONS.book} />{listingAction(listing)}</Link>}
      {own
        ? <span className={cls('action-btn disabled')} title="This is your listing"><Svg markup={ICONS.chat} />Chat</span>
        : <button type="button" className={cls('action-btn chat-btn')} data-listing-id={listing.id} data-host-id={listing.host_id} onClick={(event) => { event.preventDefault(); event.stopPropagation(); onChat(); }}><Svg markup={ICONS.chat} />Chat</button>}
      <button
        type="button"
        className={cls('action-btn like-btn')}
        data-listing-id={listing.id}
        disabled={like.unavailable}
        aria-label={like.unavailable ? 'Like status unavailable' : (like.liked ? 'Unlike listing' : 'Like listing')}
        aria-pressed={like.unavailable ? undefined : like.liked}
        title={like.unavailable ? 'Like information is temporarily unavailable' : undefined}
        onClick={(event) => { event.preventDefault(); event.stopPropagation(); onLike(); }}
      >
        <Svg markup={!like.unavailable && like.liked ? ICONS.heartFilled : ICONS.heartOutline} /><span className="like-count">{like.unavailable ? '—' : like.count}</span>
      </button>
      {/* The icon stays after a tap (before, the button turned into "★ Saved" text). */}
      <button type="button" className={cls(`action-btn bookmark-btn ${saved ? 'saved' : ''}`)} data-listing-id={listing.id} onClick={(event) => { event.preventDefault(); event.stopPropagation(); onSave(); }}>
        {saved ? <><Svg markup={ICONS.bookmarkFilled} />Saved</> : <><Svg markup={ICONS.bookmarkOutline} />Save</>}
      </button>
    </>
  );
}

function useVideoStageSizing(layoutVersion: number, measured: boolean) {
  const stage = useRef<HTMLDivElement>(null);
  // In a carousel the slide gives the video its box, so the stage is not measured.
  const size = useCallback(() => {
    if (measured && stage.current) sizeVideoStage(stage.current, window.matchMedia(MOBILE_QUERY).matches);
  }, [measured]);
  useLayoutEffect(() => { size(); }, [size, layoutVersion]);
  return { stage, size };
}

function PhotoCarousel({ listing, photos, priority, videoAt }: {
  listing: FeedListing; photos: Array<{ url: string; width: number; height: number }>; priority: boolean;
  /** The video's slide and its place among the photos, when the listing has both. */
  videoAt: { node: React.ReactNode; at: number } | null;
}) {
  // CSS gives the stage its shape and the track its step; the ref is only the drag's target.
  const stage = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const [loaded, setLoaded] = useState<ReadonlySet<number>>(new Set());
  const [drag, setDrag] = useState<number | null>(null);
  const start = useRef(0);
  const current = useRef(0);
  const dragging = useRef(false);
  const count = photos.length + (videoAt ? 1 : 0);
  const goTo = (index: number) => setActive(Math.max(0, Math.min(count - 1, index)));
  const markLoaded = (index: number) => setLoaded((set) => (set.has(index) ? set : new Set(set).add(index)));
  const single = count === 1;
  // On the last slide the peek flips to the left, so the stage never ends on empty space.
  const atEnd = active === count - 1;
  // The track steps by a slide plus the gutter (CSS holds both, since the peek
  // makes them differ from the stage's width); the drag rides on top in pixels.
  const trackStyle = {
    '--active': active,
    '--drag': `${drag !== null && Math.abs(drag) > 6 ? drag : 0}px`,
    ...(drag !== null ? { transition: 'none' } : {}),
  } as CSSProperties;

  // Every slide keeps its <img>, but only the shown photo and its neighbours
  // have a source; the rest load as the carousel moves towards them.
  const slides: React.ReactNode[] = photos.map((photo, index) => {
    const slide = videoAt && index >= videoAt.at ? index + 1 : index;
    const near = isSlideNear(slide, active) || loaded.has(index);
    return (
    <div className="media-slide" key={`${photo.url}-${index}`}>
      {!loaded.has(index) && <div className="media-image-skeleton" aria-hidden="true" />}
      <img
        src={near ? photo.url : undefined}
        srcSet={near ? feedPhotoSrcSet(photo.url) : undefined}
        sizes={FEED_PHOTO_SIZES}
        alt={near ? listing.title : ''}
        {...feedImageHints(priority && index === 0)}
        data-listing-id={listing.id}
        data-photo-index={index}
        ref={(image) => { if (image && image.complete && image.getAttribute('src') && !loaded.has(index)) setTimeout(() => markLoaded(index), 0); }}
        onLoad={() => markLoaded(index)}
        onError={() => markLoaded(index)}
      />
    </div>
    );
  });
  if (videoAt) slides.splice(videoAt.at, 0, <div className="media-slide is-video" key="video">{videoAt.node}</div>);

  if (single) {
    return (
      <div className="media-carousel single-media" data-listing-id={listing.id} data-photo-count="1" ref={stage}>
        <div className="media-slide-track" style={trackStyle}>{slides}</div>
      </div>
    );
  }
  return (
    <div
      className={`media-carousel${atEnd ? ' at-end' : ''}`}
      data-listing-id={listing.id}
      data-photo-count={count}
      data-discover-active-index={active}
      ref={stage}
      style={drag !== null ? { cursor: 'grabbing' } : undefined}
      onPointerDown={(event) => {
        if ((event.target as Element).closest('[data-carousel-prev], [data-carousel-next], .media-dot')) return;
        dragging.current = true;
        start.current = event.clientX;
        current.current = event.clientX;
        setDrag(0);
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => { if (dragging.current) { current.current = event.clientX; setDrag(event.clientX - start.current); } }}
      onPointerUp={(event) => {
        if (!dragging.current) return;
        dragging.current = false;
        const delta = current.current - start.current;
        setDrag(null);
        if (Math.abs(delta) > 40) goTo(active + (delta < 0 ? 1 : -1));
        try { event.currentTarget.releasePointerCapture(event.pointerId); } catch { /* not captured */ }
      }}
      onPointerLeave={() => { if (dragging.current) { dragging.current = false; setDrag(null); } }}
    >
      <div className="media-index-pill">{active + 1}/{count}</div>
      {active > 0 && <button type="button" className="media-carousel-arrow prev" data-carousel-prev="" aria-label="Previous photo" onClick={() => goTo(active - 1)}>‹</button>}
      {!atEnd && <button type="button" className="media-carousel-arrow next" data-carousel-next="" aria-label="Next photo" onClick={() => goTo(active + 1)}>›</button>}
      <div className="media-slide-track" style={trackStyle}>{slides}</div>
      <div className="media-dots">
        {slides.map((_, index) => <span key={index} className={`media-dot ${index === active ? 'active' : ''}`} data-index={index} onClick={() => goTo(index)} />)}
      </div>
    </div>
  );
}

function CardVideoStage({ listing, index, video, hostName, hostVerified, username, avatarUrl, actions, layoutVersion, refreshVideo, inSlide = false }: {
  listing: FeedListing; index?: number; video: CardVideo; hostName: string; hostVerified: boolean; username: string; avatarUrl: string | null; actions: React.ReactNode; layoutVersion: number; refreshVideo: () => Promise<string | null>;
  /** In the carousel: the slide gives it its box, so it is not sized or bordered itself. */
  inSlide?: boolean;
}) {
  const { stage, size } = useVideoStageSizing(layoutVersion, !inSlide);
  const [state, setState] = useState<'loading' | 'loaded' | 'failed' | 'blocked'>('loading');
  // The player's code loads with the feed's first video (components/media/lazyVideoPlayer.ts).
  const { Player, failed: playerFailed } = useVideoPlayer();
  useEffect(() => { if (playerFailed) setState('failed'); }, [playerFailed]);

  // The player's own <video>: its first frame, failure and autoplay events, and its size once known.
  useEffect(() => {
    const element = stage.current && stage.current.querySelector('video');
    if (!element) return undefined;
    const loaded = () => setState((current) => (current === 'failed' ? current : 'loaded'));
    const failed = () => setState('failed');
    const blocked = () => setState('blocked');
    const playing = () => setState((current) => (current === 'blocked' ? 'loaded' : current));
    element.addEventListener('loadeddata', loaded);
    element.addEventListener('error', failed);
    element.addEventListener('varoomautoplayblocked', blocked);
    element.addEventListener('varoomvideoplaying', playing);
    // Always re-fit once the video's own size is known (it can differ from the stored one).
    element.addEventListener('loadedmetadata', size);
    // The player can mount after the stage (it loads on demand): fit it from the stored size now.
    if (element.readyState < 1) size();
    if (element.readyState >= 1) size();
    if (element.readyState >= 2) loaded();
    return () => {
      element.removeEventListener('loadeddata', loaded);
      element.removeEventListener('error', failed);
      element.removeEventListener('varoomautoplayblocked', blocked);
      element.removeEventListener('varoomvideoplaying', playing);
      element.removeEventListener('loadedmetadata', size);
    };
  }, [stage, size, video.url, video.width, video.height, Player]);

  const classes = ['card-video', inSlide ? 'in-slide' : 'single', state === 'loaded' ? 'is-loaded' : '', state === 'failed' ? 'is-failed' : '', state === 'blocked' ? 'is-autoplay-blocked' : ''].filter(Boolean).join(' ');
  return (
    <div className={classes} ref={stage} {...(video.width && video.height ? { 'data-media-width': video.width, 'data-media-height': video.height } : {})}>
      <div className="media-loading-indicator" aria-hidden="true" />
      {Player && <Player
        src={video.url}
        poster={video.thumbnailUrl}
        listingId={listing.id}
        details={{ hostName, hostVerified, username, avatarUrl, caption: listing.description || listing.title, actions }}
        refreshSrc={refreshVideo}
        retainKey={listing.id}
        order={index}
      />}
    </div>
  );
}

export default function FeedCard(props: Props) {
  const { listing, index, userId, photoUrl, avatarUrl, like, saved, video, mediaState, layoutVersion, menuOpen, onMenu, onLike, onSave, onChat, onReport, notify, onChange, onDeleted, refreshVideo } = props;
  const host = listing.host || { full_name: null, verified: null, avatar_url: null, username: null };
  const own = listing.host_id === userId;
  const hostName = host.full_name || 'Host';
  const hostAvatar = avatarUrl(host.avatar_url);
  const profileHref = own ? '/profile' : hostProfilePath(listing.host_id, host.username);
  const photos = (listing.listing_photos || []).map((photo) => ({ url: photoUrl(photo.storage_path) || '', width: Number(photo.width) || 0, height: Number(photo.height) || 0 }));
  const unavailableListing = Boolean(listing.availability_status && listing.availability_status !== 'available');

  const actionProps = { listing, own, like, saved, onLike, onSave, onChat };
  // A video is the listing's cover unless the host dragged a photo in front of
  // it; either way it takes one slide and the photos keep theirs. A video with
  // no photos still has the card to itself.
  const videoStage = (inSlide: boolean) => (
    <CardVideoStage listing={listing} index={index} video={video as CardVideo} hostName={hostName} hostVerified={Boolean(host.verified)} username={host.username ? `@${host.username}` : ''} avatarUrl={hostAvatar} actions={<ActionRow {...actionProps} extraClass=" varoom-video-viewer-action" />} layoutVersion={layoutVersion} refreshVideo={refreshVideo} inSlide={inSlide} />
  );
  let media: React.ReactNode;
  if (video && photos.length === 0) {
    media = videoStage(false);
  } else if (photos.length === 0 && (mediaState === 'unknown' || mediaState === 'loading')) {
    media = <div className="card-media-loading" role="status" aria-label="Preparing listing media" />;
  } else if (photos.length === 0 && mediaState === 'unavailable') {
    media = <div className="card-media-unavailable" role="status">Video unavailable</div>;
  } else if (photos.length === 0) {
    media = <div className="card-photos card-media-empty" role="img" aria-label="No media available for this listing" />;
  } else {
    media = <PhotoCarousel listing={listing} photos={photos} priority={index === 0} videoAt={video ? { node: videoStage(true), at: videoSlide(video.position, photos.length) } : null} />;
  }

  return (
    <div className="card" data-listing-card={listing.id} data-listing-id={listing.id}>
      <div className="card-head">
        <Link className="card-avatar" href={profileHref} aria-label={own ? 'Edit your profile' : `View ${hostName}'s profile`}>
          {hostAvatar ? <img src={hostAvatar} alt="" /> : (host.full_name || '?').charAt(0).toUpperCase()}
        </Link>
        <div>
          <Link className="card-host-name" href={profileHref} aria-label={own ? 'Edit your profile' : undefined}>
            {hostName}<VerifiedBadge verified={host.verified} />
          </Link>
          <div className="card-location">
            {host.username ? `@${host.username} · ` : ''}{listing.location_text || ''}<VerifiedListingMark verified={host.verified && listing.rights_verified} size={14} />
            {' · '}<MapLink target={{ kind: 'listing', id: listing.id }} className="card-map-link">View on Map</MapLink>
          </div>
        </div>
        <div className="card-time">{timeAgo(postedAt(listing))}</div>
        {own ? (
          <HostListingMenu listing={listing} notify={notify} onChange={onChange} onDeleted={onDeleted} />
        ) : (
          <div className="card-menu-wrap">
            <button type="button" className="card-menu-btn" data-menu-toggle={listing.id} aria-label="More options" onClick={(event) => { event.stopPropagation(); onMenu(!menuOpen); }}>
              <Svg markup={ICONS.dots} />
            </button>
            <div className={`card-menu-dropdown${menuOpen ? ' open' : ''}`} id={`menu-${listing.id}`}>
              <button type="button" className="card-menu-item report-trigger" data-listing-id={listing.id} data-host-id={listing.host_id} onClick={(event) => { event.stopPropagation(); onMenu(false); onReport(); }}>Report</button>
            </div>
          </div>
        )}
      </div>
      <p className="card-caption" data-listing-caption="">{listing.description || listing.title}</p>
      {unavailableListing ? <div className="listing-status-banner" data-listing-status=""> Status: {statusLabel(listing.availability_status)}</div>
        : listing.under_offer && <div className="listing-status-banner" data-listing-status="">Under offer</div>}
      {media}
      <div className="action-row"><ActionRow {...actionProps} /></div>
    </div>
  );
}
