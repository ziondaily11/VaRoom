import { useEffect, useState } from 'react';
import { shrinkPhoto } from '../listWizard/photoQuality';

// Host verification (docs/host-verification/PLAN.md) for Airbnb and Event
// Venue hosts: step 1, who the host or business is (the seal), step 2, per
// listing, that the verified host may list it (the roof mark), and step 3, a
// clean record: holds pause the marks while they last. The server
// (routes/hostVerificationRoutes.js) keeps both; this file reads the status
// for the pill (profile), Host Home's row and the /get-verified page, and
// sends them. The status is cached per account for this tab session, so the
// pill shows at once on later pages; only hosts in those niches ask for it.

export const VERIFY_NICHES = ['airbnb', 'venue'];
export type Subject = 'person' | 'business';
export type IdType = 'national_id' | 'passport' | 'alien_id';
export type Holding = 'owner' | 'tenant';
export type FileKind = 'id_front' | 'id_back' | 'selfie' | 'registration_certificate' | 'kra_pin'
  | 'title_document' | 'utility_bill' | 'lease_agreement' | 'owner_consent' | 'business_permit';
/** What the pill and row say: start, waiting for VaRoom, sent back with a reason, (verified) listings to prove, or marks paused. */
export type VerifyState = 'start' | 'review' | 'rejected' | 'rights' | 'paused';
export interface VerifyPrompt { state: VerifyState; /** Listings still to prove (rights). */ count: number }

interface Decision { id: string; status: 'submitted' | 'approved' | 'rejected'; reason: string | null; submitted_at: string; decided_at: string | null }
export interface Application extends Decision { subject: Subject }
export interface RightsCheck extends Decision { listing_id: string }
/** A verified host's Airbnb or Event Venue listing and its latest step 2 check. */
export interface ListingRights {
  id: string; title: string | null; category: string; location_text: string | null; rights_verified: boolean;
  check: Omit<RightsCheck, 'listing_id'> | null;
}
/** Step 3: why a verified host's marks are paused, and until when (null: until the cause clears or an admin lifts it). */
export interface Hold { cause: 'report' | 'scam_report' | 'rating' | 'account'; reason: string; until: string | null }
export interface VerificationStatus { eligible: boolean; verified: boolean; holds?: Hold[]; application: Application | null; listings?: ListingRights[] }
export interface Details { subject: Subject; idType: IdType; legalName: string; businessName: string }

interface ProfileLike { role?: string | null; verified?: boolean | null; listing_categories?: string[] | null }

const inNiche = (profile: ProfileLike | null | undefined): boolean => Boolean(profile && profile.role === 'host'
  && (profile.listing_categories || []).some((niche) => VERIFY_NICHES.includes(niche)));
/** Step 1 is open: an unverified host in a niche verification has opened for (the server checks again). */
export const canApply = (profile: ProfileLike | null | undefined): boolean => inNiche(profile) && profile?.verified !== true;

/** Step 1's files: a passport has no back. */
export const requiredKinds = (subject: Subject, idType: IdType): FileKind[] => [
  'id_front', ...(idType === 'passport' ? [] : ['id_back' as const]), 'selfie',
  ...(subject === 'business' ? ['registration_certificate' as const, 'kra_pin' as const] : []),
];
/** Step 2's files for one listing: how the host holds it, and a venue's permit. */
export const rightsKinds = (category: string, holding: Holding): FileKind[] => [
  ...(holding === 'owner' ? ['title_document' as const, 'utility_bill' as const] : ['lease_agreement' as const, 'owner_consent' as const]),
  ...(category === 'venue' ? ['business_permit' as const] : []),
];

/** Listings with nothing checked or waiting: the host still has to send proof. */
export const listingsToProve = (status: VerificationStatus | null): ListingRights[] => (status?.listings || [])
  .filter((listing) => !listing.rights_verified && listing.check?.status !== 'submitted');

export function promptOf(status: VerificationStatus | null): VerifyPrompt | null {
  if (!status) return null;
  if (status.holds?.length) return { state: 'paused', count: 0 };
  if (status.verified) {
    const count = listingsToProve(status).length;
    return count ? { state: 'rights', count } : null;
  }
  if (!status.eligible) return null;
  const decided = status.application?.status;
  return { state: decided === 'submitted' ? 'review' : decided === 'rejected' ? 'rejected' : 'start', count: 0 };
}

// ---------- Status: one request per account, cached for 5 minutes ----------

const TTL_MS = 5 * 60 * 1000;
const cacheKey = (userId: string) => `varoom:host-verification:${userId}`;
const inFlight = new Map<string, Promise<VerificationStatus>>();
const session = (): Storage | null => { try { return window.sessionStorage; } catch { return null; } };

export function cachedStatus(userId: string, fresh = false): VerificationStatus | null {
  try {
    const saved = JSON.parse(session()?.getItem(cacheKey(userId)) || 'null') as { at: number; status: VerificationStatus } | null;
    return saved && (!fresh || Date.now() - saved.at < TTL_MS) ? saved.status : null;
  } catch {
    return null;
  }
}

export function rememberStatus(userId: string, status: VerificationStatus): void {
  try { session()?.setItem(cacheKey(userId), JSON.stringify({ at: Date.now(), status })); } catch { /* Storage unavailable: asked again next time. */ }
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  return (await response.json().catch(() => ({}))) as Record<string, unknown>;
}
const errorOf = (body: Record<string, unknown>, fallback: string) => (typeof body.error === 'string' && body.error) || fallback;
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const jsonAuth = (token: string) => ({ ...auth(token), 'Content-Type': 'application/json' });

export function loadStatus(token: string, userId: string, force = false): Promise<VerificationStatus> {
  const cached = force ? null : cachedStatus(userId, true);
  if (cached) return Promise.resolve(cached);
  const pending = inFlight.get(userId);
  if (pending) return pending;
  const request = fetch('/api/host-verification', { headers: auth(token) }).then(async (response) => {
    const body = await readJson(response);
    if (!response.ok) throw new Error(errorOf(body, 'Verification is unavailable right now.'));
    const status = body as unknown as VerificationStatus;
    rememberStatus(userId, status);
    return status;
  }).finally(() => inFlight.delete(userId));
  inFlight.set(userId, request);
  return request;
}

/**
 * The pill's and row's prompt for this account: null while unknown, when
 * there is nothing to do, and for hosts verification has not opened for
 * (those never ask the server).
 */
export function useVerifyPrompt(profile: ProfileLike | null | undefined, userId: string | null, token: string | null): VerifyPrompt | null {
  const open = inNiche(profile);
  const [known, setKnown] = useState<{ userId: string; prompt: VerifyPrompt | null } | null>(null);
  useEffect(() => {
    if (!open || !userId || !token) return undefined;
    let cancelled = false;
    const cached = cachedStatus(userId);
    if (cached) setKnown({ userId, prompt: promptOf(cached) });
    loadStatus(token, userId).then((status) => { if (!cancelled) setKnown({ userId, prompt: promptOf(status) }); })
      .catch((error: unknown) => console.warn('Verification status could not load:', error));
    return () => { cancelled = true; };
  }, [open, userId, token]);
  return open && known && known.userId === userId ? known.prompt : null;
}

// ---------- Sending ----------

const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

/** Uploads one file (photos made smaller first) and returns its id. */
async function uploadFile(token: string, kind: FileKind, original: File): Promise<string> {
  const file = original.type.startsWith('image/') ? await shrinkPhoto(original).catch(() => original) : original;
  if (!ALLOWED.includes(file.type)) throw new Error('Choose a JPEG, PNG or WebP photo, or a PDF for documents.');
  const reserve = await fetch('/api/host-verification/files', {
    method: 'POST', headers: jsonAuth(token), body: JSON.stringify({ kind, mimeType: file.type, fileSize: file.size }),
  });
  const body = await readJson(reserve);
  if (!reserve.ok || typeof body.id !== 'string' || typeof body.uploadUrl !== 'string') throw new Error(errorOf(body, 'A file could not be prepared. Please try again.'));
  const put = await fetch(body.uploadUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
  if (!put.ok) throw new Error('A file could not be uploaded. Please check your connection and try again.');
  return body.id;
}

/** Uploads each needed file in order; `progress(done, total)` after each. */
async function uploadAll(token: string, kinds: FileKind[], files: Partial<Record<FileKind, File>>, progress: (done: number, total: number) => void) {
  const ids: Partial<Record<FileKind, string>> = {};
  for (let index = 0; index < kinds.length; index += 1) {
    const file = files[kinds[index]];
    if (!file) throw new Error('Add every document this check needs.');
    ids[kinds[index]] = await uploadFile(token, kinds[index], file);
    progress(index + 1, kinds.length);
  }
  return ids;
}

async function post<T>(token: string, path: string, payload: unknown, key: string, fallback: string): Promise<T> {
  const response = await fetch(path, { method: 'POST', headers: jsonAuth(token), body: JSON.stringify(payload) });
  const body = await readJson(response);
  if (!response.ok || !body[key]) throw new Error(errorOf(body, fallback));
  return body[key] as T;
}

/** Step 1: uploads the files, then sends the application. */
export async function sendApplication(
  token: string, userId: string, details: Details, files: Partial<Record<FileKind, File>>, progress: (done: number, total: number) => void,
): Promise<Application> {
  const ids = await uploadAll(token, requiredKinds(details.subject, details.idType), files, progress);
  const application = await post<Application>(token, '/api/host-verification',
    { ...details, businessName: details.subject === 'business' ? details.businessName : undefined, consent: true, files: ids },
    'application', 'Your verification could not be sent. Please try again.');
  rememberStatus(userId, { eligible: true, verified: false, holds: [], application, listings: [] });
  return application;
}

/** Step 2: uploads one listing's proof, then sends it; returns the status with that listing in review. */
export async function sendRightsCheck(
  token: string, userId: string, status: VerificationStatus, listing: ListingRights, holding: Holding,
  files: Partial<Record<FileKind, File>>, progress: (done: number, total: number) => void,
): Promise<VerificationStatus> {
  const ids = await uploadAll(token, rightsKinds(listing.category, holding), files, progress);
  const check = await post<RightsCheck>(token, '/api/host-verification/rights', { listingId: listing.id, holding, consent: true, files: ids },
    'check', 'Your proof could not be sent. Please try again.');
  const next = { ...status, listings: (status.listings || []).map((item) => (item.id === listing.id ? { ...item, check } : item)) };
  rememberStatus(userId, next);
  return next;
}
