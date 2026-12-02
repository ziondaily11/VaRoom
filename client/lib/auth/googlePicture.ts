import type { SupabaseClient } from '@supabase/supabase-js';

// Google gives every account a picture: the person's photo, or one Google
// draws (a letter or a figure on a plain colour). The drawn ones are flat:
// every pixel is one colour, another, or a blend of the two. VaRoom shows its
// own default picture instead of those, so it never saves one as a photo.

const SIZE = 24;
const TOLERANCE = 40;
const CHECKED_KEY = 'varoom_google_photo_ok';

/** A Google-hosted https link, or null. */
export function googleHostedUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname.endsWith('.googleusercontent.com') ? url.toString() : null;
  } catch {
    return null;
  }
}

/** True when every pixel (RGBA bytes) is a blend of two colours, as in a picture Google drew. */
export function isFlatPicture(rgba: ArrayLike<number>): boolean {
  const at = (i: number) => [rgba[i], rgba[i + 1], rgba[i + 2]];
  const gap = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const back = at(0);
  let front = back;
  for (let i = 4; i < rgba.length; i += 4) if (gap(at(i), back) > gap(front, back)) front = at(i);
  const span = gap(front, back) ** 2;
  let off = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const p = at(i);
    const t = span ? Math.min(1, Math.max(0, ((p[0] - back[0]) * (front[0] - back[0]) + (p[1] - back[1]) * (front[1] - back[1]) + (p[2] - back[2]) * (front[2] - back[2])) / span)) : 0;
    if (gap(p, back.map((c, k) => c + t * (front[k] - c))) > TOLERANCE) off += 1;
  }
  return off <= rgba.length / 4 / 200;
}

/** True for a picture Google drew, false for a photo, null when it could not be checked. */
export function isDrawnGooglePicture(url: string, timeoutMs = 5000): Promise<boolean | null> {
  if (typeof document === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    const done = (value: boolean | null) => {
      window.clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(value);
    };
    const timer = window.setTimeout(() => done(null), timeoutMs);
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = SIZE;
        canvas.height = SIZE;
        const ctx = canvas.getContext('2d');
        if (!ctx) return done(null);
        ctx.drawImage(img, 0, 0, SIZE, SIZE);
        done(isFlatPicture(ctx.getImageData(0, 0, SIZE, SIZE).data));
      } catch {
        done(null);
      }
    };
    img.onerror = () => done(null);
    img.src = url;
  });
}

/** The account's saved photo, cleared when it is a picture Google drew. Checks each Google link once per browser. */
export async function clearDrawnGooglePicture(client: SupabaseClient, userId: string, avatarUrl: string | null | undefined): Promise<boolean> {
  const url = googleHostedUrl(avatarUrl);
  if (!url) return false;
  try {
    if (window.localStorage.getItem(CHECKED_KEY) === url) return false;
  } catch { /* Storage unavailable: check again. */ }
  const drawn = await isDrawnGooglePicture(url);
  if (drawn === false) {
    try { window.localStorage.setItem(CHECKED_KEY, url); } catch { /* Storage unavailable. */ }
  }
  if (!drawn) return false;
  const { error } = await client.from('profiles').update({ avatar_url: null }).eq('id', userId).eq('avatar_url', avatarUrl as string);
  return !error;
}
