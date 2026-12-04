// What the host reads about each photo and video they have picked.
//
// Every state says what is happening, whose turn it is, and what to do next.
// "Your video could not be prepared" said none of those things: the host never
// asked for anything to be prepared, and was not told whether to wait, to try
// again, or to use a different file (docs/listing-media/PLAN.md part F).

import type { MediaState } from './mediaUploads';
import { videoLengthWords } from './photoQuality';

export interface MediaNote {
  /** A few words on the tile itself. */
  label: string;
  /** The sentence under the picker, when there is something to say. */
  detail?: string;
  /** Whether the host can do something about it. */
  retry?: boolean;
  tone: 'working' | 'done' | 'failed';
}

const percent = (progress: number) => `${Math.min(99, Math.max(1, Math.round(progress * 100)))}%`;

/** What to say about one picked file. */
export function mediaNote(state: MediaState, video: boolean): MediaNote | null {
  if (state.stage === 'waiting') return null;
  if (state.stage === 'uploading') {
    return {
      label: state.progress > 0 ? `Uploading ${percent(state.progress)}` : 'Uploading',
      detail: video ? 'Uploading your video. You can carry on filling in the listing.' : undefined,
      tone: 'working',
    };
  }
  if (state.stage === 'preparing') {
    return {
      label: 'Getting it ready',
      detail: 'Getting your video ready — usually about a minute. You can leave this page; it goes on the listing when it is done.',
      tone: 'working',
    };
  }
  if (state.stage === 'ready') return { label: video ? 'Ready' : 'Uploaded', tone: 'done' };
  return {
    label: 'Not uploaded',
    detail: failureWords(state.reason, video),
    retry: state.reason !== 'too-long' && state.reason !== 'unreadable',
    tone: 'failed',
  };
}

/** Why it failed, and what the host can do about it. */
export function failureWords(reason: string | null | undefined, video: boolean): string {
  if (reason === 'too-long') return `This video is longer than ${videoLengthWords()}. Trim it and add it again.`;
  if (reason === 'unreadable' || reason === 'no-duration') {
    return 'This file could not be read as a video. One recorded by a phone camera, as MP4 or MOV, works best.';
  }
  if (reason === 'preparing') return 'This video could not be got ready. Select it again to try once more, or publish with photos instead.';
  return video
    ? 'This video did not finish uploading. Check your connection and select it again.'
    : 'This photo did not finish uploading. Check your connection and select it again.';
}
