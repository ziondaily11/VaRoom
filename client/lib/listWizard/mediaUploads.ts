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

/** What a picked file is doing, in words the wizard can show. */
export type MediaStage = 'waiting' | 'uploading' | 'preparing' | 'ready' | 'failed';
export interface MediaState {
  stage: MediaStage;
  /** 0 to 1 while the bytes are going up. */
  progress: number;
  /** Why it failed, when it did (too-long, unreadable, or something to try again). */
  reason?: string | null;
}

interface Entry {
  /** Settles when this file's upload has finished, failed or been discarded; never rejects. */
  upload: Promise<void>;
  /** A photo's bytes in R2, waiting for its row on the listing. */
  photo: UploadedPhoto | null;
  /** A video already on the listing, and whether it is ready to publish. */
  video: { mediaId: string; ready: boolean } | null;
  dropped: boolean;
  state: MediaState;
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
  /** What this file is doing now; `waiting` for one nothing has started. */
  stateOf(file: File): MediaState;
  /** Called whenever any file's state changes, so the picker can show it. */
  onChange(listener: () => void): () => void;
  /**
   * Takes what the listing already has for these files, after a reload or a
   * reopened draft: a photo whose row is there, and a video by the state the
   * server reports. Anything the listing does not have is started again.
   */
  adopt(known: Map<File, MediaState & { mediaId?: string }>, listingId: string): void;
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

  const listeners = new Set<() => void>();
  const announce = () => listeners.forEach((listener) => { listener(); });
  const WAITING: MediaState = { stage: 'waiting', progress: 0 };
  /** Records what a file is doing, and tells whoever is showing it. */
  const setState = (entry: Entry, state: Partial<MediaState>) => {
    entry.state = { ...entry.state, ...state };
    announce();
  };

  const track = (file: File): Entry | null => {
    if (entries.has(file)) return null;
    const entry: Entry = { upload: Promise.resolve(), photo: null, video: null, dropped: false, state: { ...WAITING } };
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
          setState(entry, { stage: 'uploading', progress: 0 });
          try {
            const uploaded = await putListingPhoto(client, hostId, file, listingId, position);
            if (entry.dropped) await discardPhotoBytes(uploaded);
            else {
              entry.photo = uploaded;
              setState(entry, { stage: 'ready', progress: 1 });
            }
          } catch (error) {
            console.warn('This photo will be uploaded when the listing is published:', error);
            setState(entry, { stage: 'failed', progress: 0, reason: 'upload' });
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
            setState(entry, { stage: 'uploading', progress: 0 });
            const mediaId = await uploadListingVideo(accessToken, file, listingId,
              (done, total) => setState(entry, { stage: 'uploading', progress: total ? done / total : 0 }));
            entry.video = { mediaId, ready: false };
            setState(entry, { stage: 'preparing', progress: 1 });
            // Always followed to the end, even when the host has taken it out:
            // a video still being finished cannot be deleted yet.
            const ready = await waitForVideoReady(token, listingId, mediaId);
            entry.video = { mediaId, ready };
            setState(entry, ready ? { stage: 'ready' } : { stage: 'failed', reason: 'preparing' });
            if (entry.dropped) await discardVideo(listingId, mediaId);
          } catch (error) {
            console.warn('This video will be uploaded when the listing is published:', error);
            setState(entry, { stage: 'failed', progress: 0, reason: 'upload' });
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
      announce();
    },
    stateOf(file) {
      const entry = entries.get(file);
      return entry && !entry.dropped ? entry.state : WAITING;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    adopt(known, listingId) {
      known.forEach((state, file) => {
        const entry = entries.get(file) || track(file);
        if (!entry) return;
        if (state.mediaId) entry.video = { mediaId: state.mediaId, ready: state.stage === 'ready' };
        entry.state = { ...state, progress: state.progress ?? (state.stage === 'ready' ? 1 : 0) };
        // Still being prepared when the host came back: followed from here, so
        // the picker says when it is done without them refreshing anything.
        if (state.stage === 'preparing' && state.mediaId) {
          const mediaId = state.mediaId;
          entry.upload = (async () => {
            const ready = await waitForVideoReady(token, listingId, mediaId);
            entry.video = { mediaId, ready };
            setState(entry, ready ? { stage: 'ready', progress: 1 } : { stage: 'failed', reason: 'preparing' });
          })();
        }
      });
      announce();
    },
  };
}
