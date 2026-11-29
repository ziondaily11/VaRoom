import { createCache } from './cache/createCache';
import { CACHE_NAMESPACES } from './cache/namespaces';
import { GUEST_BOOKING_NOTIFICATIONS, ownBookingHref } from './bookings/links';

export interface NotificationItem {
  id: string;
  title?: string | null;
  message?: string | null;
  type: string;
  read: boolean;
  created_at: string;
  booking_id?: string | null;
  related_entity_type?: string | null;
  related_entity_id?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface CachedNotificationsResult {
  items: NotificationItem[];
  unreadCount: number;
  isFresh: boolean;
  age: number;
}

export interface NotificationDetails {
  /** The Notifications tab it belongs to. */
  category: 'booking' | 'message' | 'other';
  title: string;
  tint: string;
  tag: string;
  /** Booking requests show a calendar, messages a speech bubble, reviews a star, team invitations people. */
  iconKind: 'approved' | 'declined' | 'request' | 'message' | 'review' | 'team' | 'update';
}

// Notifications are mutable and event-driven; 30 seconds fresh TTL
export const NOTIFICATIONS_CACHE_TTL_MS = 30 * 1000;

interface NotificationsSnapshot {
  items: NotificationItem[];
  unreadCount: number;
}

// One entry per account (keyed by user id), cleared on sign-out.
const cache = createCache<NotificationsSnapshot>({
  namespace: CACHE_NAMESPACES.notifications,
  ttlMs: NOTIFICATIONS_CACHE_TTL_MS,
  maxEntries: 5,
  userScoped: true,
  validate: (value) => Boolean(value && Array.isArray((value as NotificationsSnapshot).items)),
});

function unreadOf(items: NotificationItem[]): number {
  return items.filter((item) => !item.read).length;
}

export function getCachedNotifications(currentUserId: string): CachedNotificationsResult | null {
  if (!currentUserId) return null;
  const cached = cache.read(currentUserId);
  if (!cached) return null;
  const { items, unreadCount } = cached.value;
  return {
    items,
    unreadCount: typeof unreadCount === 'number' ? unreadCount : unreadOf(items),
    isFresh: cached.isFresh,
    age: cached.age,
  };
}

export function setCachedNotifications(
  items: NotificationItem[],
  currentUserId: string,
  unreadCount?: number
): void {
  if (!currentUserId) return;
  cache.write(currentUserId, { items, unreadCount: typeof unreadCount === 'number' ? unreadCount : unreadOf(items) });
}

export function markCachedNotificationRead(
  notificationId: string,
  currentUserId: string
): { items: NotificationItem[]; unreadCount: number } | null {
  const cached = getCachedNotifications(currentUserId);
  if (!cached) return null;

  let changed = false;
  const updatedItems = cached.items.map((item) => {
    if (item.id === notificationId && !item.read) {
      changed = true;
      return { ...item, read: true };
    }
    return item;
  });
  if (!changed) return { items: updatedItems, unreadCount: cached.unreadCount };

  const nextUnread = Math.max(0, cached.unreadCount - 1);
  setCachedNotifications(updatedItems, currentUserId, nextUnread);
  return { items: updatedItems, unreadCount: nextUnread };
}

export function markAllCachedNotificationsRead(
  currentUserId: string
): { items: NotificationItem[]; unreadCount: number } | null {
  const cached = getCachedNotifications(currentUserId);
  if (!cached) return null;
  const updatedItems = cached.items.map((item) => ({ ...item, read: true }));
  setCachedNotifications(updatedItems, currentUserId, 0);
  return { items: updatedItems, unreadCount: 0 };
}

export function clearNotificationsCache(userId?: string): void {
  if (userId) cache.remove(userId);
  else cache.clear();
}

export function detailsFor(type: string): NotificationDetails {
  if (type === 'booking_approved') {
    return { category: 'booking', title: 'Booking Confirmed', tint: 'tint-green', tag: 'Booking', iconKind: 'approved' };
  }
  if (type === 'booking_declined') {
    return { category: 'booking', title: 'Booking Declined', tint: 'tint-red', tag: 'Booking', iconKind: 'declined' };
  }
  if (type === 'booking_cancelled') {
    return { category: 'booking', title: 'Booking Cancelled', tint: 'tint-red', tag: 'Booking', iconKind: 'declined' };
  }
  if (type === 'booking_request') {
    return { category: 'booking', title: 'New Booking Request', tint: 'tint-red', tag: 'Booking', iconKind: 'request' };
  }
  if (type === 'new_message') {
    return { category: 'message', title: 'New message', tint: 'tint-amber', tag: 'Message', iconKind: 'message' };
  }
  if (type === 'new_review' || type === 'review_published') {
    return {
      category: 'other',
      title: type === 'new_review' ? 'New review' : 'Review published',
      tint: 'tint-green',
      tag: 'Review',
      iconKind: 'review',
    };
  }
  if (type === 'team_invite') return { category: 'other', title: 'Team invitation', tint: 'tint-black', tag: 'Team', iconKind: 'team' };
  // From the Calendar: tomorrow's check-ins, move-ins, viewings and events, lease ends, and double bookings.
  if (type === 'calendar_reminder') return { category: 'booking', title: 'Reminder', tint: 'tint-amber', tag: 'Calendar', iconKind: 'request' };
  // Warnings, suspensions and restores (server/lib/enforcement.js), and listings hidden after reports.
  if (type.startsWith('account_') || type === 'listing_hidden') return { category: 'other', title: 'Account notice', tint: 'tint-red', tag: 'Account', iconKind: 'declined' };
  // A free plan or V-Coins given by VaRoom (server/lib/adminMoney.js).
  if (type === 'plan_granted' || type === 'vcoins_granted') return { category: 'other', title: 'From VaRoom', tint: 'tint-green', tag: 'Billing', iconKind: 'approved' };
  if (type === 'booking_clash') return { category: 'booking', title: 'Possible double booking', tint: 'tint-red', tag: 'Calendar', iconKind: 'declined' };
  return { category: 'other', title: 'Notification', tint: 'tint-black', tag: 'Update', iconKind: 'update' };
}

export function notificationTarget(notification: NotificationItem, role: 'host' | 'client'): string | null {
  // A copy for a team member: work as the company (Settings → Team) to act on it.
  if (notification.metadata && typeof notification.metadata === 'object' && 'team_host' in notification.metadata) return '/settings?section=team';
  const bookingId = notification.related_entity_id || notification.booking_id;
  const guest = role === 'client' || GUEST_BOOKING_NOTIFICATIONS.has(notification.type);
  if (
    !guest &&
    (notification.related_entity_type === 'booking' || notification.booking_id) &&
    bookingId
  ) {
    return `/bookings?booking=${encodeURIComponent(bookingId)}`;
  }
  if (notification.related_entity_type === 'conversation' && notification.related_entity_id) {
    return `/chats?c=${encodeURIComponent(notification.related_entity_id)}`;
  }
  if (notification.related_entity_type === 'review' && notification.related_entity_id) {
    return '/profile';
  }
  if (notification.related_entity_type === 'team') return '/settings?section=team';
  // Host verification: sent back to fix → the form; approved → the profile with its seal.
  if (notification.related_entity_type === 'verification') return '/get-verified';
  if (notification.type === 'host_verified') return '/profile';
  // Calendar reminders and double bookings open that listing's calendar.
  if ((notification.type === 'calendar_reminder' || notification.type === 'booking_clash') && role === 'host') {
    return notification.related_entity_type === 'listing' && notification.related_entity_id
      ? `/calendar?listing=${encodeURIComponent(notification.related_entity_id)}` : '/calendar';
  }
  if (
    (notification.related_entity_type === 'booking' || notification.booking_id) &&
    bookingId
  ) {
    // The guest's own booking (a host's is under My trips): laptops and
    // desktops open its details in the Bookings rail; phones open the booking
    // details page.
    if (typeof window !== 'undefined' && window.matchMedia('(min-width: 861px)').matches) {
      return ownBookingHref(bookingId, role === 'host');
    }
    return `/booking-approved?id=${encodeURIComponent(bookingId)}`;
  }
  return null;
}

export function groupForDate(value: string): 'Today' | 'Yesterday' | 'Older' {
  const date = new Date(value);
  const now = new Date();
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((start(now) - start(date)) / 86400000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return 'Older';
}

export function timeAgo(value: string): string {
  const minutes = Math.floor((Date.now() - new Date(value).getTime()) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export function searchableText(notification: NotificationItem, details: NotificationDetails): string {
  const metadata = notification.metadata && typeof notification.metadata === 'object' ? notification.metadata : {};
  return [
    notification.title,
    notification.message,
    notification.type,
    details.title,
    details.tag,
    metadata.booking_name,
    metadata.booking_reference,
    metadata.listing_name,
    metadata.property_name,
    metadata.guest_name,
    ...Object.keys(metadata).map((key) => metadata[key]),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}
