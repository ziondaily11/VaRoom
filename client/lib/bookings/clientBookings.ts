import type { SupabaseClient } from '@supabase/supabase-js';
import type { Booking } from './format';
import { startListingChat } from '../chat/startChat';

// The client's bookings: list pages, the 48-hour expiry of unanswered
// requests, cancelling, reviews and opening the host conversation. Ported
// from legacy-pages/bookings.html and booking-approved.html.

export const CLIENT_BOOKINGS_SELECT = 'id,status,start_date,end_date,hours,start_time,end_time,lease_start_date,lease_months,guest_count,event_type,event_notes,total_price,price_unit,created_at,'
  + 'listing:listings(id,title,location_text,rights_verified,listing_photos(storage_path,created_at)),'
  + 'host:profiles!bookings_host_id_fkey(id,full_name,avatar_url,username,verified)';

export const BOOKINGS_PAGE_SIZE = 8;
export const PENDING_EXPIRY_MS = 48 * 3600 * 1000;

export interface BookingPage {
  bookings: Booking[];
  hasMore: boolean;
  reviewedIds: string[];
}

/**
 * One page of the client's bookings, newest first, with which of them were
 * reviewed. Asks for one extra row to learn whether another page exists.
 */
export async function fetchClientBookingPage(client: SupabaseClient, userId: string, offset: number, limit = BOOKINGS_PAGE_SIZE): Promise<BookingPage> {
  const { data, error } = await client
    .from('bookings')
    .select(CLIENT_BOOKINGS_SELECT)
    .eq('client_id', userId)
    .order('created_at', { ascending: false })
    .range(offset, offset + limit);
  if (error) throw error;
  const rows = (data || []) as unknown as Booking[];
  const bookings = rows.slice(0, limit);
  let reviewedIds: string[] = [];
  if (bookings.length) {
    const { data: reviews, error: reviewError } = await client
      .from('reviews')
      .select('booking_id')
      .in('booking_id', bookings.map((b) => b.id));
    if (!reviewError && reviews) reviewedIds = (reviews as Array<{ booking_id: string }>).map((r) => r.booking_id);
  }
  return { bookings, hasMore: rows.length > limit, reviewedIds };
}

/** Requests the host never answered expire after 48 hours. */
export function isExpiredRequest(b: Pick<Booking, 'status' | 'created_at'>, now: number = Date.now()): boolean {
  return b.status === 'pending' && new Date(b.created_at).getTime() < now - PENDING_EXPIRY_MS;
}

/** Show unanswered requests as expired while the server's hourly sweep catches up (guests and hosts). */
export function applyExpiry<T extends Pick<Booking, 'status' | 'created_at'>>(bookings: T[], now: number = Date.now()): T[] {
  return bookings.map((b) => (isExpiredRequest(b, now) ? { ...b, status: 'expired' } : b));
}

/** The lazy 48-hour sweep (same update as before). */
export async function expirePendingBookings(client: SupabaseClient, userId: string, now: number = Date.now()): Promise<void> {
  const nowIso = new Date(now).toISOString();
  await client
    .from('bookings')
    .update({ status: 'expired', responded_at: nowIso })
    .eq('status', 'pending')
    .lt('created_at', new Date(now - PENDING_EXPIRY_MS).toISOString())
    .eq('client_id', userId);
}

/** Cancel one of the client's own pending or approved bookings (the database tells the host). */
export async function cancelClientBooking(client: SupabaseClient, { booking, userId }: { booking: Booking; userId: string }): Promise<void> {
  const { data, error } = await client
    .from('bookings')
    .update({ status: 'cancelled' })
    .eq('id', booking.id)
    .eq('client_id', userId)
    .in('status', ['pending', 'approved'])
    .select('id')
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('This booking can no longer be cancelled.');
}

/** The chat with the booking's host, ready to ask about its listing (lib/chat/startChat). */
export function openBookingConversation(listingId: string): Promise<string> {
  return startListingChat(listingId);
}

export interface BookingReview { id?: string; rating: number; comment: string | null }

export const REVIEW_FALLBACK_ERROR = 'We couldn’t submit your review. Please try again.';

/** Submit a verified review (POST /api/bookings/:id/review). */
export async function submitBookingReview(
  { bookingId, rating, comment, token }: { bookingId: string; rating: number; comment: string; token: string | null },
  fetchFn: typeof fetch = fetch,
): Promise<BookingReview | null> {
  const response = await fetchFn(`/api/bookings/${encodeURIComponent(bookingId)}/review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ rating, comment }),
  });
  const payload = await response.json().catch(() => ({})) as { error?: string; review?: BookingReview };
  if (!response.ok) throw new Error(payload.error || REVIEW_FALLBACK_ERROR);
  return payload.review || { rating, comment };
}

/** The client's review of a booking, if there is one. */
export async function fetchBookingReview(client: SupabaseClient, bookingId: string): Promise<BookingReview | null> {
  const { data } = await client
    .from('reviews')
    .select('id,rating,comment,created_at')
    .eq('booking_id', bookingId)
    .maybeSingle();
  return (data as BookingReview | null) || null;
}

export type OwnBookingResult =
  | { kind: 'ok'; booking: Booking }
  | { kind: 'missing' }
  | { kind: 'not-yours' };

/** One booking for the detail page, only when it belongs to the signed-in client. */
export async function fetchOwnBooking(client: SupabaseClient, bookingId: string, userId: string): Promise<OwnBookingResult> {
  const { data, error } = await client
    .from('bookings')
    .select(`${CLIENT_BOOKINGS_SELECT},client_id`)
    .eq('id', bookingId)
    .maybeSingle();
  if (error || !data) return { kind: 'missing' };
  const row = data as unknown as Booking & { client_id: string };
  if (row.client_id !== userId) return { kind: 'not-yours' };
  return { kind: 'ok', booking: row };
}
