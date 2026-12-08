'use strict';

// Putting one listing online. Moved out of the publish route unchanged,
// because it now has two callers: the host pressing Publish, and the video
// finalizer completing a publication the host asked for while the listing's
// only media was still being prepared (listings.publish_when_media_ready,
// docs/listing-media/PLAN.md part D).
//
// Everything a host supplies — the pin, the photos, the Office/Shop details —
// is checked by the route before this runs, and cannot change by itself. What
// is checked here is what can: the plan, its listing and video places, and the
// paid term. So a deferred publication is checked at the moment it happens,
// not at the moment it was asked for, and it is the activation that consumes a
// Silver or Gold credit.
//
// Answers { ok: true, listing } or { ok: false, status, error, code } — the
// status and words the route already returned.

const supabaseDefault = require('./supabaseClient');
const { promoteListingMedia: promoteDefault } = require('./listingMediaPromotion');
const { planAllowance: planAllowanceDefault } = require('./listingLive');
const { getPropertyVideoCount, videoListingAllowance } = require('./videoEntitlement');

const GONE = ['discarded', 'cleanup_pending', 'expired'];
const PAID_NICHES = ['property', 'shop', 'office'];

const refuse = (status, error, code) => ({ ok: false, status, error, code });

async function putListingOnline(listing, hostId, {
  supabaseAdmin = supabaseDefault,
  promoteListingMedia = promoteDefault,
  planAllowance = planAllowanceDefault,
} = {}) {
  const listingId = listing.id;
  if (GONE.includes(listing.publication_state)) {
    return refuse(409, 'This listing can no longer be published', 'LISTING_NOT_PUBLISHABLE');
  }

  // Silver / Gold: the database decides, inside one transaction, which paid
  // term or credit puts this listing online (activate_listing_with_entitlement).
  if (PAID_NICHES.includes(listing.category)) {
    try {
      await promoteListingMedia(listingId, { hostId });
    } catch (promotionError) {
      console.error('Listing media promotion failed:', promotionError.message);
      return refuse(409, 'Listing media is not ready to publish', 'MEDIA_PROMOTION_FAILED');
    }
    const { data: result, error: activationError } = await supabaseAdmin.rpc('activate_listing_with_entitlement', {
      p_listing_id: listingId,
      p_host_id: hostId,
    });
    if (activationError) return refuse(500, 'Unable to verify listing entitlement');
    if (result && result.code === 'LISTING_PAYMENT_REQUIRED') return refuse(402, result.error, result.code);
    if (result && result.code === 'LISTING_LIMIT_REACHED') return refuse(409, result.error, result.code);
    if (result && result.code === 'LISTING_MEDIA_NOT_READY') return refuse(409, result.error, result.code);
    if (result && result.code === 'LISTING_INVALID') return refuse(422, result.error, result.code);
    if (!result || !result.listing) return refuse(404, 'Listing not found or could not be activated');
    // The publication the host asked for has happened.
    await supabaseAdmin.from('listings').update({ publish_when_media_ready: null })
      .eq('id', listingId).not('publish_when_media_ready', 'is', null);
    // Until when it is online (its new 30 days), so the host's card can show it at once.
    const { data: online } = await supabaseAdmin.from('listings').select('live_until').eq('id', listingId).maybeSingle();
    return { ok: true, listing: { ...result.listing, live_until: online ? online.live_until : undefined } };
  }

  // Airbnb, Hotel, Venue: online only while the host's plan runs (listings.live_until),
  // and no more listings online than the plan includes (pausing one frees its place).
  const changes = { availability_status: 'available' };
  let plan;
  try { plan = await planAllowance(supabaseAdmin, hostId, listing.category, { exceptId: listingId }); }
  catch { return refuse(503, 'Unable to check your plan right now'); }
  if (!plan) return refuse(402, 'Choose a plan to put this listing online.', 'PLAN_REQUIRED');
  if (plan.limit && plan.used >= plan.limit) {
    return refuse(409, `Your ${plan.planName} plan includes ${plan.limit} listing${plan.limit === 1 ? '' : 's'} online, and all are in use. Upgrade your plan, or pause a listing first.`, 'LISTING_LIMIT_REACHED');
  }
  // A listing with a video needs one of the plan's video places (pausing another listing frees one).
  try {
    const videoCount = await getPropertyVideoCount(supabaseAdmin, listingId);
    if (videoCount > 0) {
      const allowance = await videoListingAllowance(supabaseAdmin, hostId, listingId, { category: listing.category });
      if (allowance.used >= allowance.limit) {
        return refuse(409, allowance.limit
          ? `Your plan includes video on ${allowance.limit} listing${allowance.limit === 1 ? '' : 's'}, and all are in use. Upgrade, pause a listing that has a video, or remove this listing's video.`
          : 'Your plan does not include video. Upgrade, or remove this listing\'s video.', 'VIDEO_LIMIT_REACHED');
      }
    }
  } catch { return refuse(503, 'Unable to check your plan right now'); }
  changes.live_until = plan.end;
  // Discover counts from now when the listing comes (back) online.
  if (!(listing.live_until && new Date(listing.live_until).getTime() > Date.now())) changes.live_since = new Date().toISOString();
  try {
    await promoteListingMedia(listingId, { hostId });
  } catch (promotionError) {
    console.error('Listing media promotion failed:', promotionError.message);
    return refuse(409, 'Listing media is not ready to publish', 'MEDIA_PROMOTION_FAILED');
  }
  const { error: visibilityError } = await supabaseAdmin.from('property_media')
    .update({ visibility: 'public' }).eq('property_id', listingId)
    .eq('status', 'ready').is('deleted_at', null);
  if (visibilityError) return refuse(500, 'Unable to prepare listing media for publication');
  changes.publication_state = 'published';
  // The publication the host asked for has happened.
  changes.publish_when_media_ready = null;

  const { data, error } = await supabaseAdmin.from('listings')
    .update(changes).eq('id', listingId).eq('host_id', hostId)
    .not('publication_state', 'in', '("discarded","cleanup_pending","expired")')
    .select('id,availability_status,publication_state,live_until').maybeSingle();
  if (error) {
    if (error.message && error.message.includes('availability_status')) {
      return refuse(503, 'Listing status controls are not enabled yet. Apply the listing-controls migration.');
    }
    return refuse(500, 'Unable to update listing status');
  }
  if (!data) return refuse(409, 'This listing can no longer be changed');
  return { ok: true, listing: data };
}

module.exports = { putListingOnline };
