import type { SupabaseClient } from '@supabase/supabase-js';
import { putListingPhoto, type UploadedPhoto } from './api';
import { discardPhoto } from '../supabase/r2PhotoStorage';

// The picked photos' uploads, started as the host picks them rather than when
// they publish. The bytes are the slow part of publishing, and they are in R2
// before the host reaches the review; publishing then only adds each photo's
// row, in the order the picker shows (which is what decides the cover photo).
//
// Nothing here can stop a host publishing: a photo that failed to upload
// early is simply uploaded again at publish (publish.ts uploadPendingMedia),
// and a photo taken back out of the picker has its bytes and its draft
// reservation discarded (/api/photos/upload-discard).

/** Uploads at once: enough to keep a connection busy, few enough not to swamp a phone's. */
const AT_ONCE = 3;

interface Entry {
  /** Settles when this photo's upload has finished, failed or been discarded; never rejects. */
  upload: Promise<void>;
  done: UploadedPhoto | null;
  dropped: boolean;
}

export interface PhotoUploads {
  /** Starts uploading photos the host has just picked (videos are left to publish). */
  start(files: File[], listingId: string): void;
  /** This photo in R2 already, or null when it was never started, is still going, or failed. */
  done(file: File): UploadedPhoto | null;
  /** Waits for every upload still in flight, so publishing knows what it has. */
  settled(): Promise<void>;
  /** A photo removed from the picker: its bytes do not stay in R2. */
  drop(file: File): void;
  /** Forgets every photo, without discarding: what is published belongs to the listing. */
  clear(): void;
}

export function createPhotoUploads(client: SupabaseClient, hostId: string): PhotoUploads {
  const entries = new Map<File, Entry>();
  const waiting: Array<() => void> = [];
  let active = 0;

  const pump = () => {
    while (active < AT_ONCE && waiting.length) {
      active += 1;
      (waiting.shift() as () => void)();
    }
  };
  /** Runs `job` once a place is free; `job` never rejects. */
  const queued = (job: () => Promise<void>): Promise<void> => new Promise<void>((resolve) => {
    waiting.push(() => { void job().then(() => { active -= 1; pump(); resolve(); }); });
    pump();
  });

  const discard = async (uploaded: UploadedPhoto) => {
    try { await discardPhoto(client, 'listing-photos', uploaded.key); } catch (error) {
      console.warn('A photo taken out of the listing will be removed by its upload reservation instead:', error);
    }
  };

  return {
    start(files, listingId) {
      files.forEach((file, position) => {
        if (entries.has(file)) return;
        const entry: Entry = { upload: Promise.resolve(), done: null, dropped: false };
        entries.set(file, entry);
        entry.upload = queued(async () => {
          if (entry.dropped) return;
          try {
            const uploaded = await putListingPhoto(client, hostId, file, listingId, position);
            if (entry.dropped) await discard(uploaded);
            else entry.done = uploaded;
          } catch (error) {
            console.warn('This photo will be uploaded when the listing is published:', error);
          }
        });
      });
    },
    done(file) {
      const entry = entries.get(file);
      return entry && !entry.dropped ? entry.done : null;
    },
    settled() {
      const all: Array<Promise<void>> = [];
      entries.forEach((entry) => all.push(entry.upload));
      return Promise.all(all).then(() => undefined);
    },
    drop(file) {
      const entry = entries.get(file);
      if (!entry) return;
      entry.dropped = true;
      entries.delete(file);
      if (entry.done) void discard(entry.done);
    },
    clear() {
      entries.clear();
    },
  };
}
