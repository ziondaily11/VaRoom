import { CACHE_NAMESPACES } from '../cache/namespaces';

// The last few searches made on Stays and Properties, on this browser: per
// account, or 'guest' for a visitor. Cleared with the account's other private
// data at sign-out (lib/auth/clearUserData).

const MAX_RECENT = 5;
const recentKey = (userId: string | null) => `${CACHE_NAMESPACES.marketplaceRecent}${userId || 'guest'}`;

export function readRecentSearches(userId: string | null): string[] {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(recentKey(userId)) || '[]');
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim() !== '').slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

/** Puts a search first, once (the same words in other capitals are the same search). */
export function rememberSearch(userId: string | null, words: string): void {
  const q = words.trim();
  if (!q) return;
  const next = [q, ...readRecentSearches(userId).filter((item) => item.toLowerCase() !== q.toLowerCase())].slice(0, MAX_RECENT);
  try { window.localStorage.setItem(recentKey(userId), JSON.stringify(next)); } catch { /* Storage unavailable: nothing is remembered. */ }
}
