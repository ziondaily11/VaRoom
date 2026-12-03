// The Discover video stage's size on Host Home. A video keeps its own
// proportions — a portrait phone video cropped to a landscape frame loses
// most of itself — capped at 460px tall on desktop (560px, or 1.6× the
// width, on phones).
//
// Photos are no longer measured here. They are cropped to one ratio by CSS
// (hostHomeStyles, .media-carousel), so there is nothing to fit and no
// blurred backdrop to fill a gap with.

export const MOBILE_QUERY = '(max-width:860px)';

export interface Frame { width: number; height: number }

/** The frame for media of width × height in the space available. */
export function fitFrame(width: number, height: number, availableWidth: number, maxHeight: number, fallback: Frame): Frame {
  if (!width || !height) return fallback;
  const ratio = width / height;
  const fittedHeight = Math.min(maxHeight, availableWidth / ratio);
  return { height: fittedHeight, width: Math.min(availableWidth, fittedHeight * ratio) };
}

/** The 4:3 frame used until the video's own size is known. */
export function fallbackFrame(availableWidth: number, isMobile: boolean): Frame {
  const fallbackWidth = Math.min(availableWidth, 414);
  const maxHeight = isMobile ? Math.min(560, availableWidth * 1.6) : 460;
  const height = Math.min(maxHeight, fallbackWidth / (4 / 3));
  return { height, width: Math.min(fallbackWidth, height * (4 / 3)) };
}

/** Sizes one `.card-video` stage inside the Discover feed. */
export function sizeVideoStage(stage: HTMLElement, isMobile: boolean): void {
  if (!stage.parentElement) return;
  const video = stage.querySelector('video');
  const contentInset = parseFloat(getComputedStyle(stage).getPropertyValue('--discover-content-inset')) || 0;
  const availableWidth = Math.max(1, stage.parentElement.clientWidth - contentInset - (isMobile ? contentInset : 0));
  const fallback = fallbackFrame(availableWidth, isMobile);
  const maxHeight = isMobile ? Math.min(560, availableWidth * 1.6) : 460;

  // A loaded video's own size wins over the stored one: stored sizes can be
  // the unrotated encoding (a portrait phone video saved as 1920×1080),
  // which framed the video in the wrong shape and stretched it.
  const natural = { width: video?.videoWidth || 0, height: video?.videoHeight || 0 };
  const metaWidth = Number(stage.getAttribute('data-media-width'));
  const metaHeight = Number(stage.getAttribute('data-media-height'));
  const hasMeta = Number.isFinite(metaWidth) && metaWidth > 0 && Number.isFinite(metaHeight) && metaHeight > 0;
  const width = natural.width > 0 ? natural.width : hasMeta ? metaWidth : 0;
  const height = natural.height > 0 ? natural.height : hasMeta ? metaHeight : 0;

  const frame = fitFrame(width, height, availableWidth, maxHeight, fallback);
  stage.style.setProperty('--discover-media-height', `${Math.round(frame.height)}px`);
  stage.style.setProperty('--discover-media-width', `${Math.round(frame.width)}px`);
  if (video) {
    video.style.width = `${Math.round(frame.width)}px`;
    video.style.height = 'auto';
  }
}
