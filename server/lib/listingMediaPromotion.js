'use strict';

const supabaseDefault = require('./supabaseClient');
const storageDefault = require('./mediaStorageService');
const { scheduleVariants: scheduleVariantsDefault } = require('./photoVariants');
const { IN_FLIGHT_VIDEO_STATUSES } = require('./videoEntitlement');

// A photo upload goes straight from the browser to R2 right after upload-init.
const ABANDONED_UPLOAD_MS = 2 * 60 * 1000;

function publishedObjectKey(key) {
  if (key.startsWith('drafts/videos/')) return key.replace(/^drafts\/videos\//, 'videos/');
  if (key.startsWith('drafts/photos/')) {
    const parts = key.split('/');
    if (parts.length < 7) throw new Error('Invalid draft photo key');
    return `photos/${parts[2]}/listing-photos/${parts[3]}/${parts[5]}/${parts.slice(6).join('/')}`;
  }
  return null;
}

async function promoteListingMedia(listingId, {
  supabaseAdmin = supabaseDefault,
  mediaStorageService = storageDefault,
  hostId,
  scheduleVariants = scheduleVariantsDefault,
} = {}) {
  const { data: sessions, error: sessionsError } = await supabaseAdmin.from('draft_media_upload_sessions')
    .select('object_key,expires_at,completed_at,created_at').eq('listing_id', listingId);
  if (sessionsError) throw new Error(`Unable to verify pending photo uploads: ${sessionsError.message}`);
  const { data: photos, error: photosError } = await supabaseAdmin.from('listing_photos')
    .select('storage_path').eq('listing_id', listingId);
  if (photosError) throw new Error(`Unable to load listing photos: ${photosError.message}`);
  const attachedPhotoKeys = new Set((photos || []).map((photo) => photo.storage_path));
  // Only a photo can still be landing here. A video's upload has its own row in
  // property_media, and the two draft objects it reserves (the file and its
  // picture) are listed here only so the retention can clean them up — they are
  // never attached to listing_photos, so counting them as photos still being
  // uploaded refused every listing with a video: its file is in R2, which this
  // check reads as an upload in progress.
  const pending = (sessions || []).filter((session) => String(session.object_key || '').startsWith('drafts/photos/')
    && new Date(session.expires_at).getTime() > Date.now()
    && (!session.completed_at || !attachedPhotoKeys.has(session.object_key)));
  for (const session of pending) {
    // An upload that failed or was abandoned (its file never reached R2, or was
    // refused and removed) no longer blocks publishing once it can't still be landing.
    const recent = Date.now() - new Date(session.created_at).getTime() < ABANDONED_UPLOAD_MS;
    if (recent || await mediaStorageService.verifyR2ObjectExists(session.object_key)) {
      throw new Error('Listing media upload is still in progress');
    }
  }

  const { data: media, error: mediaError } = await supabaseAdmin.from('property_media')
    .select('id,host_id,storage_key,thumbnail_key,status')
    .eq('property_id', listingId).eq('storage_provider', 'r2').is('deleted_at', null);
  if (mediaError) throw new Error(`Unable to load listing media: ${mediaError.message}`);

  for (const item of media || []) {
    // Still being finished: it joins the listing when it is done, promoted by
    // the finalizer itself (lib/videoFinalization.js). Failed: nothing to
    // promote, and the publish route has cleared it out of the way. Neither
    // holds a publication back.
    if (item.status !== 'ready') continue;
    const changes = {};
    for (const field of ['storage_key', 'thumbnail_key']) {
      const sourceKey = item[field];
      if (!sourceKey) continue;
      const destinationKey = publishedObjectKey(sourceKey);
      if (!destinationKey) continue;
      await retainPromotionSource(supabaseAdmin, sourceKey, listingId, item.host_id);
      await mediaStorageService.copyR2Object(sourceKey, destinationKey);
      changes[field] = destinationKey;
    }
    if (!Object.keys(changes).length) continue;
    const { data: changed, error: updateError } = await supabaseAdmin.from('property_media')
      .update(changes).eq('id', item.id).eq('property_id', listingId).eq('status', 'ready')
      .select('id').maybeSingle();
    if (updateError || !changed) throw new Error(`Unable to update promoted video media: ${updateError?.message || 'media state changed'}`);
  }

  for (const photo of photos || []) {
    const sourceKey = photo.storage_path;
    if (!sourceKey || !sourceKey.startsWith('drafts/photos/')) continue;
    const destinationKey = publishedObjectKey(sourceKey);
    await retainPromotionSource(supabaseAdmin, sourceKey, listingId, hostId);
    await mediaStorageService.copyR2Object(sourceKey, destinationKey);
    const { data: updated, error: updateError } = await supabaseAdmin.from('listing_photos')
      .update({ storage_path: destinationKey })
      .eq('listing_id', listingId).eq('storage_path', sourceKey)
      .select('storage_path').maybeSingle();
    if (updateError || !updated) throw new Error(`Unable to update promoted photo: ${updateError?.message || 'photo state changed'}`);
    // The published photo's feed sizes, in the background (lib/photoVariants.js).
    scheduleVariants(mediaStorageService, 'listing-photos', destinationKey);
  }
}

async function retainPromotionSource(supabaseAdmin, sourceKey, listingId, hostId) {
  const { error } = await supabaseAdmin.from('draft_media_upload_sessions').upsert({
    object_key: sourceKey,
    listing_id: listingId,
    host_id: hostId,
    expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    completed_at: new Date().toISOString(),
  });
  if (error) throw new Error(`Unable to schedule safe promotion source cleanup: ${error.message}`);
}

/**
 * Moves one finished video out of the draft area and makes it public, for a
 * listing that is already online. Without this a video finished after its
 * listing went online would keep a `drafts/videos/…` key on a live listing,
 * and the draft retention would delete the object from under it.
 */
async function promoteFinishedVideo(media, {
  supabaseAdmin = supabaseDefault,
  mediaStorageService = storageDefault,
} = {}) {
  const changes = { visibility: 'public' };
  for (const field of ['storage_key', 'thumbnail_key']) {
    const sourceKey = media[field];
    if (!sourceKey) continue;
    const destinationKey = publishedObjectKey(sourceKey);
    if (!destinationKey) continue;
    await retainPromotionSource(supabaseAdmin, sourceKey, media.property_id, media.host_id);
    await mediaStorageService.copyR2Object(sourceKey, destinationKey);
    changes[field] = destinationKey;
  }
  const { data: changed, error } = await supabaseAdmin.from('property_media')
    .update(changes).eq('id', media.id).eq('property_id', media.property_id)
    .eq('status', 'ready').is('deleted_at', null)
    .select('id').maybeSingle();
  if (error) throw new Error(`Unable to publish the finished video: ${error.message}`);
  return Boolean(changed);
}

module.exports = { promoteListingMedia, promoteFinishedVideo, publishedObjectKey };
