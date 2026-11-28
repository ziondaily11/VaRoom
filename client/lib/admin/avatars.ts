import { useEffect, useSyncExternalStore } from 'react';
import { resolveAvatarUrl } from '../../components/resolveStoredPhotoUrl';
import { adminRequest } from './adminApi';

// Photos for the admin page's avatars, by account id: members' profile photos
// and admins' own. Ids that appear in the same render go in one request; each
// answer (a photo or none) is kept for the visit and cleared on sign-out.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const photos = new Map<string, string | null>();
const waiting = new Set<string>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
const notify = () => listeners.forEach((listener) => listener());

function flush() {
  const ids = Array.from(waiting).slice(0, 200);
  ids.forEach((id) => waiting.delete(id));
  timer = waiting.size ? setTimeout(flush, 0) : null;
  adminRequest<{ data: Record<string, string | null> }>(`/admin/avatars?ids=${ids.join(',')}`)
    .then(({ data }) => { ids.forEach((id) => photos.set(id, resolveAvatarUrl(data[id]))); notify(); })
    .catch(() => {}); // Initials stay.
}

function request(id: string) {
  if (photos.has(id)) return;
  photos.set(id, null);
  waiting.add(id);
  timer ??= setTimeout(flush, 0);
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** The photo URL for an account or admin id, once known; null shows initials. */
export function useAvatarPhoto(id: string | null | undefined): string | null {
  const key = id && UUID.test(id) ? id : null;
  useEffect(() => { if (key) request(key); }, [key]);
  return useSyncExternalStore(subscribe, () => (key && photos.get(key)) || null, () => null);
}

export function setAvatarPhoto(id: string, key: string | null) { photos.set(id, resolveAvatarUrl(key)); notify(); }
export function clearAvatarPhotos() { photos.clear(); notify(); }

/** A centred square of the photo, at most 384 px, as a JPEG. */
async function squareJpeg(file: File, side = 384): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const crop = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.min(side, crop);
  canvas.getContext('2d')?.drawImage(bitmap, (bitmap.width - crop) / 2, (bitmap.height - crop) / 2, crop, crop, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
  if (!blob) throw new Error('This photo could not be read.');
  return blob;
}

/** Uploads the signed-in admin's photo and shows it on every avatar of theirs. */
export async function uploadMyPhoto(adminId: string, file: File): Promise<void> {
  const body = await squareJpeg(file).catch(() => { throw new Error('This photo could not be read. Try a JPEG or PNG.'); });
  const { photo_key: key } = await adminRequest<{ photo_key: string }>('/admin/me/photo', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body });
  setAvatarPhoto(adminId, key);
}
