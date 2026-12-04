import React, { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { MEDIA_CAROUSEL_STYLES } from './mediaCarouselStyles';
import { FEED_PHOTO_SIZES, feedImageHints, feedPhotoSrcSet, isSlideNear } from '../../lib/discover/feedMedia';

// The feed media carousel, shared by Discover on Client Home and on Host Home.
// It owns the slides, the peek, the counter, the dots and the arrows; the page
// supplies the photos and, when the listing has one, the video's slide.
//
// It also decides which slide is in hand, which is what tells a video whether
// it may play: a video half-visible in the peek used to start on its own.

const STYLE_ID = 'varoom-media-carousel-styles';
function useStyles() {
  useEffect(() => {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = MEDIA_CAROUSEL_STYLES;
    document.head.appendChild(style);
  }, []);
}

export interface CarouselPhoto {
  url: string;
}

export interface MediaCarouselProps {
  /** The listing's photos, in the host's order. */
  photos: CarouselPhoto[];
  /**
   * The video's slide, when the listing has one: where it sits among the
   * photos, and what to render there. `render` is given whether that slide is
   * the one in hand, so the player only plays when it is.
   */
  video?: { at: number; render: (active: boolean) => ReactNode } | null;
  /** Alt text for the photos. */
  alt: string;
  /** The first card in the feed: its first photo is fetched first. */
  priority?: boolean;
  /** Opens the lightbox on a photo. Without it, a photo is not clickable. */
  onOpenPhoto?: (photoIndex: number) => void;
  listingId?: string;
  className?: string;
}

/** How far a finger must travel before it counts as a swipe rather than a tap. */
const SWIPE_PX = 40;

export default function MediaCarousel({
  photos, video = null, alt, priority = false, onOpenPhoto, listingId, className = '',
}: MediaCarouselProps) {
  useStyles();
  const [active, setActive] = useState(0);
  // Keyed by photo URL, not by slide: a listing whose photos are replaced or
  // reordered must not hand one photo's loaded or failed state to another.
  const [loaded, setLoaded] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const [drag, setDrag] = useState<number | null>(null);
  const start = useRef(0);
  const current = useRef(0);
  const dragging = useRef(false);
  // A drag that happens to end over the photo is a swipe, not a tap on it.
  const dragged = useRef(false);

  // A card reused for another listing starts at its first slide.
  useEffect(() => { setActive(0); }, [listingId]);

  const videoAt = video ? Math.max(0, Math.min(video.at, photos.length)) : -1;
  const count = photos.length + (video ? 1 : 0);
  const single = count === 1;
  // On the last slide the peek flips to the left, so the stage never ends on
  // empty space.
  const atEnd = count > 1 && active === count - 1;
  const onVideo = videoAt >= 0 && active === videoAt;
  const goTo = (index: number) => setActive(Math.max(0, Math.min(count - 1, index)));
  const markLoaded = (url: string) => setLoaded((set) => (set.has(url) ? set : new Set(set).add(url)));

  const trackStyle = {
    '--active': active,
    '--drag': `${drag !== null && Math.abs(drag) > 6 ? drag : 0}px`,
    // Promoted only while a finger is on it. As a standing CSS rule this held
    // a compositing layer for every card in the feed at once, to smooth a
    // gesture that happens on one of them.
    ...(drag !== null ? { transition: 'none', willChange: 'transform' } : {}),
  } as CSSProperties;

  const slides: ReactNode[] = photos.map((photo, photoIndex) => {
    // The slide's place once the video has taken its own.
    const index = videoAt >= 0 && photoIndex >= videoAt ? photoIndex + 1 : photoIndex;
    const isActive = index === active;
    // The slide in hand and its neighbours load; the rest wait to be swiped towards.
    const near = isSlideNear(index, active) || loaded.has(photo.url);
    const isFailed = failed.has(photo.url);
    const image = (
      <img
        src={near && !isFailed ? photo.url : undefined}
        srcSet={near && !isFailed ? feedPhotoSrcSet(photo.url) : undefined}
        sizes={FEED_PHOTO_SIZES}
        alt={isActive ? alt : ''}
        {...feedImageHints(priority && index === 0)}
        data-listing-id={listingId}
        data-photo-index={photoIndex}
        data-photo-url={photo.url}
        // The slide in hand carries a button instead, for the keyboard. The
        // peek opens its own photo, as it always has.
        onClick={!isActive && onOpenPhoto ? () => { if (!dragged.current) onOpenPhoto(photoIndex); } : undefined}
        ref={(element) => {
          if (element && element.complete && element.getAttribute('src') && !loaded.has(photo.url)) {
            setTimeout(() => markLoaded(photo.url), 0);
          }
        }}
        onLoad={() => markLoaded(photo.url)}
        onError={() => { markLoaded(photo.url); setFailed((set) => (set.has(photo.url) ? set : new Set(set).add(photo.url))); }}
      />
    );
    return (
      <div
        className={`varoom-media-slide${isActive ? ' is-active' : ''}`}
        // Keyed by URL so reordering a listing's photos moves the elements
        // rather than rebuilding them, and each keeps the state it has.
        key={photo.url}
        // A slide that is not in hand holds nothing focusable and is hidden
        // from assistive technology; the arrows and dots reach it instead.
        aria-hidden={isActive ? undefined : true}
      >
        {!loaded.has(photo.url) && !isFailed && <div className="varoom-media-skeleton" aria-hidden="true" />}
        {isFailed
          ? <div className="varoom-media-unavailable" role="status">Photo unavailable</div>
          : (isActive && onOpenPhoto
            ? <button type="button" className="varoom-media-open" aria-label={`Open photo ${photoIndex + 1} full screen`} onClick={() => { if (!dragged.current) onOpenPhoto(photoIndex); }}>{image}</button>
            : image)}
      </div>
    );
  });

  if (video) {
    slides.splice(videoAt, 0, (
      <div
        className={`varoom-media-slide is-video${onVideo ? ' is-active' : ''}`}
        key="video"
      >
        {video.render(onVideo)}
      </div>
    ));
  }

  const stageClasses = [
    'varoom-media-carousel',
    single ? 'single-media' : '',
    atEnd ? 'at-end' : '',
    onOpenPhoto ? 'has-lightbox' : '',
    className,
  ].filter(Boolean).join(' ');

  if (single) {
    return (
      <div className={stageClasses} data-listing-id={listingId} data-photo-count={count}>
        <div className="varoom-media-slide-track" style={trackStyle}>{slides}</div>
      </div>
    );
  }

  return (
    <div
      className={stageClasses}
      data-listing-id={listingId}
      data-photo-count={count}
      data-discover-active-index={active}
      style={drag !== null ? { cursor: 'grabbing' } : undefined}
      onPointerDown={(event) => {
        if ((event.target as Element).closest('button')) return;
        dragging.current = true;
        dragged.current = false;
        start.current = event.clientX;
        current.current = event.clientX;
        setDrag(0);
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => { if (dragging.current) { current.current = event.clientX; if (Math.abs(event.clientX - start.current) > 6) dragged.current = true; setDrag(event.clientX - start.current); } }}
      onPointerUp={(event) => {
        if (!dragging.current) return;
        dragging.current = false;
        const delta = current.current - start.current;
        setDrag(null);
        if (Math.abs(delta) > SWIPE_PX) goTo(active + (delta < 0 ? 1 : -1));
        try { event.currentTarget.releasePointerCapture(event.pointerId); } catch { /* not captured */ }
      }}
      onPointerLeave={() => { if (dragging.current) { dragging.current = false; setDrag(null); } }}
      onPointerCancel={() => { dragging.current = false; setDrag(null); }}
    >
      <div className="varoom-media-count">{active + 1}/{count}</div>
      {active > 0 && (
        <button type="button" className="varoom-media-arrow prev" data-carousel-prev="" aria-label="Previous media" onClick={() => goTo(active - 1)}>‹</button>
      )}
      {!atEnd && (
        <button type="button" className="varoom-media-arrow next" data-carousel-next="" aria-label="Next media" onClick={() => goTo(active + 1)}>›</button>
      )}
      <div className="varoom-media-slide-track" style={trackStyle}>{slides}</div>
      <div className="varoom-media-dots">
        {Array.from({ length: count }, (_, index) => (
          <button
            key={index}
            type="button"
            data-index={index}
            aria-label={index === videoAt ? 'Show the video' : `Show photo ${videoAt >= 0 && index > videoAt ? index : index + 1}`}
            aria-current={index === active ? 'true' : undefined}
            onClick={() => goTo(index)}
          />
        ))}
      </div>
    </div>
  );
}
