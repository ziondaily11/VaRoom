import type { SupabaseClient } from '@supabase/supabase-js';
import { deleteListingVideo, putListingPhoto, uploadListingVideo, waitForVideoReady, type UploadedPhoto } from './api';
import { discardPhoto } from '../supabase/r2PhotoStorage';

// The picked photos' and videos' uploads, started as the host picks them
// rather than when they publish. Sending the bytes is the slow part of
// publishing, and a video is slower still: the server has to transcode it
// before a listing can go online. Both now happen while the host carries on
// with the rest of the listing, so publishing has only each photo's row left
// to write and usually nothing at all left to wait for.
//
// Nothing here can stop a host publishing: an upload that failed early is
// done again at publish (publish.ts uploadPendingMedia), and anything taken
// back out of the picker is removed from the listing and from storage.

/** Photos at once: enough to keep a connection busy, few enough not to swamp a phone's. */
const AT_ONCE = 3;

interface Entry {
  /** Settles when this file's upload has finished, failed or been discarded; never rejects. */
  upload: Promise<void>;
  /** A photo's bytes in R2, waiting for its row on the listing. */
  photo: UploadedPhoto | null;
  /** A video already on the listing, and whether it is ready to publish. */
  video: { mediaId: string; ready: boolean } | null;
  dropped: boolean;
}

export interface MediaUploads {
  /** Starts uploading photos the host has just picked. */
  startPhotos(files: File[], listingId: string): void;
  /**
   * Starts uploading videos the host has just picked, and follows each one
   * until the server has finished it. A listing holds at most two, so these
   * do not queue behind the photos.
   */
  startVideos(files: File[], listingId: string): void;
  /** This photo in R2 already, or null when it was never started, is still going, or failed. */
  uploadedPhoto(file: File): UploadedPhoto | null;
  /** This video on the listing already, or null when its upload never finished. */
  uploadedVideo(file: File): { mediaId: string; ready: boolean } | null;
  /** Waits for every upload still in flight, so publishing knows what it has. */
  settled(): Promise<void>;
  /** A file removed from the picker: it does not stay in storage or on the listing. */
  drop(file: File): void;
  /** Forgets every file, without discarding: what is published belongs to the listing. */
  clear(): void;
}

export function createMediaUploads(client: SupabaseClient, hostId: string, token: () => Promise<string | null>): MediaUploads {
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

  const track = (file: File): Entry | null => {
    if (entries.has(file)) return null;
    const entry: Entry = { upload: Promise.resolve(), photo: null, video: null, dropped: false };
    entries.set(file, entry);
    return entry;
  };

  const discardPhotoBytes = async (uploaded: UploadedPhoto) => {
    try { await discardPhoto(client, 'listing-photos', uploaded.key); } catch (error) {
      console.warn('A photo taken out of the listing will be removed by its upload reservation instead:', error);
    }
  };
  const discardVideo = async (listingId: string, mediaId: string) => {
    try {
      const accessToken = await token();
      if (accessToken) await deleteListingVideo(accessToken, listingId, mediaId);
    } catch (error) {
      console.warn('A video taken out of the listing will be removed by the media cleanup instead:', error);
    }
  };

  return {
    startPhotos(files, listingId) {
      files.forEach((file, position) => {
        const entry = track(file);
        if (!entry) return;
        entry.upload = queued(async () => {
          if (entry.dropped) return;
          try {
            const uploaded = await putListingPhoto(client, hostId, file, listingId, position);
            if (entry.dropped) await discardPhotoBytes(uploaded);
            else entry.photo = uploaded;
          } catch (error) {
            console.warn('This photo will be uploaded when the listing is published:', error);
          }
        });
      });
    },
    startVideos(files, listingId) {
      files.forEach((file) => {
        const entry = track(file);
        if (!entry) return;
        entry.upload = (async () => {
          try {
            const accessToken = await token();
            if (!accessToken || entry.dropped) return;
            const mediaId = await uploadListingVideo(accessToken, file, listingId);
            entry.video = { mediaId, ready: false };
            // Always followed to the end, even when the host has taken it out:
            // a video still being finished cannot be deleted yet.
            const ready = await waitForVideoReady(token, listingId, mediaId);
            entry.video = { mediaId, ready };
            if (entry.dropped) await discardVideo(listingId, mediaId);
          } catch (error) {
            console.warn('This video will be uploaded when the listing is published:', error);
          }
        })();
      });
    },
    uploadedPhoto(file) {
      const entry = entries.get(file);
      return entry && !entry.dropped ? entry.photo : null;
    },
    uploadedVideo(file) {
      const entry = entries.get(file);
      return entry && !entry.dropped ? entry.video : null;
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
      if (entry.photo) void discardPhotoBytes(entry.photo);
      // A video is removed by its own upload once the server has finished it.
    },
    clear() {
      entries.clear();
    },
  };
}
