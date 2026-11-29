// Story links: /property-news/<first 8 characters of the id>-<headline words>,
// e.g. /property-news/cfa7e8fd-appeal-court-declines-to-halt-sale. The short
// id finds the story; the words make the link readable and pick the right
// story in the rare case two ids share their first 8 characters.

export const STORY_ROUTE = '/property-news/[story]';
const SHORT_ID_LENGTH = 8;
const MAX_SLUG_LENGTH = 60;
const REF_PATTERN = /^([0-9a-f]{8})(?:-([a-z0-9-]*))?$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** "Appeal court declines KANU's sale" → "appeal-court-declines-kanus-sale", cut at a word. */
export function slugifyTitle(title: string | null | undefined): string {
  const slug = (title || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (slug.length <= MAX_SLUG_LENGTH) return slug;
  const cut = slug.slice(0, MAX_SLUG_LENGTH + 1);
  return cut.slice(0, cut.lastIndexOf('-') > 0 ? cut.lastIndexOf('-') : MAX_SLUG_LENGTH);
}

/** The address of a story. */
export function newsHref(item: { id: string | number; title?: string | null }): string {
  const shortId = String(item.id).toLowerCase().slice(0, SHORT_ID_LENGTH);
  const slug = slugifyTitle(item.title);
  return `/property-news/${shortId}${slug ? `-${slug}` : ''}`;
}

export interface NewsRef {
  shortId: string;
  slug: string;
  /** Set when the link carries a story's whole id (an old link). */
  fullId: string | null;
}

/** Reads a story link's last part; null when it is not a story link. */
export function parseNewsRef(value: unknown): NewsRef | null {
  if (typeof value !== 'string') return null;
  const ref = value.toLowerCase();
  if (UUID_PATTERN.test(ref)) return { shortId: ref.slice(0, SHORT_ID_LENGTH), slug: '', fullId: ref };
  const match = REF_PATTERN.exec(ref);
  return match ? { shortId: match[1], slug: match[2] || '', fullId: null } : null;
}
