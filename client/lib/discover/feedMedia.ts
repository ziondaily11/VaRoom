// Progressive media for the Discover feeds, on the photo copies /api/photos
// already makes (?w=192|480|800|1200, server/lib/photoVariants.js):
//
// - a card's photos load only once the card is near the screen (the feed
//   window mounts it), and in a carousel only the shown photo and its
//   neighbours, so the other photos of a listing wait until swiped towards;
// - the browser picks the copy for the space and screen density (srcset), so
//   phones and ordinary screens no longer always fetch the 1200 px copy;
// - the blurred backdrop behind a photo uses the 192 px copy, which is enough
//   under a 24 px blur, instead of a second full-size download;
// - the first card's first photo is fetched first; everything else is lazy
//   and decoded off the main thread.

const VARIANT_WIDTHS = [480, 800, 1200] as const;

/**
 * Desktop feed media are at most ~706 px wide — the 4:5 stage, capped against
 * the viewport, so the real box is usually narrower. `sizes` cannot express a
 * vh-dependent width, so it names the widest case: under-asking costs sharpness,
 * while over-asking costs nothing here, because no stored photo exceeds 736 px
 * and `withoutEnlargement` makes the 800 and 1200 copies the original anyway.
 * Phones use the screen width.
 */
export const FEED_PHOTO_SIZES = '(max-width: 860px) 100vw, 720px';

/** The URL without its ?w= copy, when it is an /api/photos URL (other hosts have no copies). */
function photoBase(url: string | null | undefined): string | null {
  if (!url || !url.startsWith('/api/photos/')) return null;
  const query = url.indexOf('?');
  return query === -1 ? url : url.slice(0, query);
}

/** `srcset` across the feed widths, or undefined for photos without copies. */
export function feedPhotoSrcSet(url: string | null | undefined): string | undefined {
  const base = photoBase(url);
  return base ? VARIANT_WIDTHS.map((width) => `${base}?w=${width} ${width}w`).join(', ') : undefined;
}

/** The 192 px copy for blurred backdrops and previews (the URL itself when there are no copies). */
export function previewPhotoUrl(url: string | null | undefined): string {
  const base = photoBase(url);
  return base ? `${base}?w=192` : (url || '');
}

/** The shape of every feed slide, photo or video (mediaCarouselStyles, --feed-media-ratio). */
export const FEED_MEDIA_RATIO = 4 / 5;

/** The most of either dimension a crop may take before the video is shown whole. */
const MAX_CROP = 1 / 3;

/**
 * Whether a video of this shape is cropped to the stage like a photo, rather
 * than shown whole over an ambient wash of its own first frame.
 *
 * Filling the stage costs `1 - ratio / 0.8` of the height when the video is
 * taller than the stage and `1 - 0.8 / ratio` of the width when it is wider,
 * so a third buys the band 0.533–1.2: every shape a phone records, 9:16
 * included at 30%, and nothing as wide as 4:3, which would lose 40%.
 *
 * An unknown shape is shown whole: a stored size can be the unrotated
 * encoding (a portrait video saved as 1920x1080), and a wash costs a guess
 * nothing, while a wrong crop costs the picture.
 */
export function videoCropFits(width?: number | null, height?: number | null): boolean {
  const ratio = Number(width) > 0 && Number(height) > 0 ? Number(width) / Number(height) : 0;
  if (!ratio) return false;
  const loss = ratio < FEED_MEDIA_RATIO ? 1 - ratio / FEED_MEDIA_RATIO : 1 - FEED_MEDIA_RATIO / ratio;
  return loss <= MAX_CROP + 1e-9;
}

/** Whether a carousel slide's photo should load: the shown one and its neighbours. */
export function isSlideNear(index: number, active: number): boolean {
  return Math.abs(index - active) <= 1;
}

/**
 * Loading hints for a feed photo. The first card's first photo is the
 * likely largest paint, so it is fetched eagerly at high priority; the rest
 * are lazy. React renders `fetchPriority` as the `fetchpriority` attribute.
 */
export function feedImageHints(priority: boolean): { loading: 'eager' | 'lazy'; decoding: 'async'; fetchPriority?: 'high' } {
  return priority
    ? { loading: 'eager', decoding: 'async', fetchPriority: 'high' }
    : { loading: 'lazy', decoding: 'async' };
}
