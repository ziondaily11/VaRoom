// VaRoom Google Maps Integration, Phase 1: backend access levels.
//
// Per the Google Maps Flow spec (section 14 / 16): the backend — not the
// frontend — decides whether a requesting user receives general or exact
// location data. The exact point lives in public.listing_locations, which only
// the owning host and the service role may read (migration 000108); nothing in
// client/ should ever read listing_locations or bookings.location_snapshot for
// someone else's listing. Every location read and write for a listing goes
// through this file.
//
// What is public on listings, and safe to read straight from the browser:
// neighborhood, city, country, location_status, and approx_lat / approx_lng —
// the pin snapped to a ~1.1 km grid cell centre, which is what draws the
// general-area circle and orders the Marketplace by distance.
//
// Access levels:
//   1  Public            — neighborhood, city, approximate status only
//   2  Interested client — same as Level 1 for now. Nothing in the app
//                          today defines a distinct "interested" state
//                          (e.g. a saved/favourited listing), so this is
//                          intentionally not implemented as anything more
//                          than Level 1 until that concept exists.
//   3  Approved booking  — exact coordinates + address, taken from the
//                          booking's location_snapshot (not the live
//                          listing), so a later host edit never moves an
//                          already-approved booking's destination.
//   4  Host              — full listing location record. (There is no
//                          admin-role concept in profiles yet, so Level 4
//                          currently means "is this listing's host".)

const APPROVED_BOOKING_STATUS = 'approved';

// The listing's own (public) area, plus the pinned point from listing_locations.
const LISTING_LOCATION_COLUMNS =
  'id, host_id, neighborhood, city, country, location_status, approx_lat, approx_lng, pin:listing_locations(latitude, longitude, place_id, formatted_address)';

// The pin row of an embedded listing_locations read (one row, or none).
const pinOf = (listing) => {
  const pin = listing && (Array.isArray(listing.pin) ? listing.pin[0] : listing.pin);
  return pin || null;
};

// Whether a listing's host is deactivated (hidden from everyone else).
const HOST_STATE = 'live_until, host:profiles!listings_host_id_fkey(deactivated_at)';
// Offline (its Silver / Gold term or plan ended): hidden like an unlisted listing.
const offline = (listing) => !(listing.live_until && new Date(listing.live_until).getTime() > Date.now());
const hostDeactivated = (listing) => {
  const host = listing && (Array.isArray(listing.host) ? listing.host[0] : listing.host);
  return Boolean(host && host.deactivated_at);
};

/**
 * Returns the location data a given user is authorized to see for a listing.
 * requestingUserId may be null (anonymous / not logged in) — treated as
 * Level 1 Public.
 */
async function getListingLocation(supabaseAdmin, { listingId, requestingUserId }) {
  const { data: listing, error } = await supabaseAdmin
    .from('listings')
    .select(`${LISTING_LOCATION_COLUMNS}, ${HOST_STATE}`)
    .eq('id', listingId)
    .single();

  if (error || !listing) {
    return { error: 'Listing not found' };
  }

  // Level 4: the listing's own host.
  if (requestingUserId && requestingUserId === listing.host_id) {
    return { level: 4, location: fullListingLocation(listing) };
  }

  // Level 3: requesting user has an approved booking on this listing.
  if (requestingUserId) {
    const { data: approvedBooking } = await supabaseAdmin
      .from('bookings')
      .select('id, location_snapshot')
      .eq('listing_id', listingId)
      .eq('client_id', requestingUserId)
      .eq('status', APPROVED_BOOKING_STATUS)
      .not('location_snapshot', 'is', null)
      .limit(1)
      .maybeSingle();

    if (approvedBooking && approvedBooking.location_snapshot) {
      return { level: 3, location: approvedBooking.location_snapshot };
    }
  }

  // A deactivated host's listing is hidden from everyone else (an approved booking keeps its snapshot above).
  if (hostDeactivated(listing) || offline(listing)) return { error: 'Listing not found' };

  // Level 1 / 2 (currently identical): general area only, never coordinates.
  return { level: 1, location: publicListingLocation(listing) };
}

/**
 * Returns the location data a given user is authorized to see for a
 * specific booking. Only the booking's client or the listing's host may
 * call this — anyone else gets an authorization error, not a downgraded
 * response, since a booking (unlike a public listing) isn't meant to be
 * viewable by arbitrary users at all.
 */
async function getBookingLocation(supabaseAdmin, { bookingId, requestingUserId }) {
  const { data: booking, error } = await supabaseAdmin
    .from('bookings')
    .select('id, client_id, listing_id, status, location_snapshot, listing:listings(host_id, neighborhood, city, country, location_status, approx_lat, approx_lng)')
    .eq('id', bookingId)
    .single();

  if (error || !booking) {
    return { error: 'Booking not found' };
  }

  const isClient = requestingUserId === booking.client_id;
  const isHost = requestingUserId === booking.listing?.host_id;

  if (!isClient && !isHost) {
    return { error: 'Not authorized to view this booking' };
  }

  if (isHost) {
    // Host always gets full listing location regardless of booking status.
    const { data: listing } = await supabaseAdmin
      .from('listings')
      .select(LISTING_LOCATION_COLUMNS)
      .eq('id', booking.listing_id)
      .single();
    return { level: 4, location: fullListingLocation(listing) };
  }

  // Client: exact location only once approved and snapshotted (spec
  // section 9/10 — pending keeps exact location protected).
  if (booking.status === APPROVED_BOOKING_STATUS && booking.location_snapshot) {
    return { level: 3, location: booking.location_snapshot };
  }

  return {
    level: 1,
    location: publicListingLocation(booking.listing || {}),
    pendingApproval: booking.status === 'pending',
  };
}

/**
 * NOTE: normal snapshotting happens automatically via the
 * varoom_snapshot_booking_location_trigger database trigger (see
 * server/migrations/20260825_000001_location.sql), since booking approval
 * currently happens as a direct client-side write with no server endpoint
 * to hook into. This function is a manual backfill/repair utility — e.g.
 * to snapshot a booking that was approved before its listing's location
 * was confirmed, once the host finishes setting the location later. It is
 * not currently called from anywhere automatically.
 */
async function snapshotBookingLocationOnApproval(supabaseAdmin, bookingId) {
  const { data: booking, error: bookingError } = await supabaseAdmin
    .from('bookings')
    .select('id, listing_id, location_snapshot')
    .eq('id', bookingId)
    .single();

  if (bookingError || !booking) {
    return { error: 'Booking not found' };
  }
  if (booking.location_snapshot) {
    return { alreadySnapshotted: true };
  }

  const { data: listing, error: listingError } = await supabaseAdmin
    .from('listings')
    .select(LISTING_LOCATION_COLUMNS)
    .eq('id', booking.listing_id)
    .single();

  if (listingError || !listing || !pinOf(listing)) {
    return { error: 'Listing has no confirmed location to snapshot' };
  }

  const snapshot = {
    ...fullListingLocation(listing),
    snapshotted_at: new Date().toISOString(),
  };

  const { error: updateError } = await supabaseAdmin
    .from('bookings')
    .update({ location_snapshot: snapshot })
    .eq('id', bookingId);

  if (updateError) {
    return { error: updateError.message };
  }
  return { snapshot };
}

// The general area: its name, and the ~1.1 km cell the pin sits in so the map
// draws its circle in the right place. Never an address or the exact point.
function publicListingLocation(listing) {
  return {
    neighborhood: listing.neighborhood || null,
    city: listing.city || null,
    country: listing.country || null,
    location_status: listing.location_status || 'unset',
    approx_lat: listing.approx_lat == null ? null : Number(listing.approx_lat),
    approx_lng: listing.approx_lng == null ? null : Number(listing.approx_lng),
  };
}

function fullListingLocation(listing) {
  const pin = pinOf(listing) || {};
  return {
    latitude: pin.latitude == null ? null : Number(pin.latitude),
    longitude: pin.longitude == null ? null : Number(pin.longitude),
    place_id: pin.place_id || null,
    formatted_address: pin.formatted_address || null,
    neighborhood: listing.neighborhood,
    city: listing.city,
    country: listing.country,
    location_status: listing.location_status,
  };
}

/**
 * Haversine distance in kilometers between two lat/lng points. Used so the
 * client can be told "4.8 km away" without ever receiving the listing's
 * actual coordinates (spec section 5/9/11 — distance is a derived number,
 * not a reason to expose the source coordinates).
 */
function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371; // Earth radius, km
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Returns { distance_km } for a listing given the requesting user's own
 * coordinates, or { distance_km: null } if the listing has no confirmed
 * location yet. Never returns the listing's own lat/lng.
 */
async function getListingDistance(supabaseAdmin, { listingId, userLat, userLng }) {
  const { data: listing, error } = await supabaseAdmin
    .from('listings')
    .select(`pin:listing_locations(latitude, longitude), ${HOST_STATE}`)
    .eq('id', listingId)
    .single();

  if (error || !listing || hostDeactivated(listing) || offline(listing)) {
    return { error: 'Listing not found' };
  }
  const pin = pinOf(listing);
  if (!pin || pin.latitude == null || pin.longitude == null) {
    return { distance_km: null };
  }
  const distance_km = haversineKm(userLat, userLng, Number(pin.latitude), Number(pin.longitude));
  return { distance_km: Math.round(distance_km * 10) / 10 };
}

/**
 * Saves (or moves) a listing's pin. The database trigger
 * varoom_listing_location_sync then refreshes the listing's public
 * approx_lat / approx_lng and sets location_status to 'confirmed'.
 * The caller has already established that this user owns the listing.
 */
async function saveListingLocation(supabaseAdmin, { listingId, latitude, longitude, placeId = null, formattedAddress = null }) {
  const { error } = await supabaseAdmin
    .from('listing_locations')
    .upsert({
      listing_id: listingId,
      latitude,
      longitude,
      place_id: placeId,
      formatted_address: formattedAddress,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'listing_id' });
  return error ? { error: error.message } : { saved: true };
}

/** Whether a listing has been pinned (the publish gate). */
async function listingHasLocation(supabaseAdmin, listingId) {
  const { count, error } = await supabaseAdmin
    .from('listing_locations')
    .select('listing_id', { count: 'exact', head: true })
    .eq('listing_id', listingId);
  if (error) return { error: error.message };
  return { pinned: (count || 0) > 0 };
}

module.exports = {
  getListingLocation,
  getBookingLocation,
  snapshotBookingLocationOnApproval,
  getListingDistance,
  saveListingLocation,
  listingHasLocation,
};
