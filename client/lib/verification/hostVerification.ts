import { useEffect, useState } from 'react';
import { shrinkPhoto } from '../listWizard/photoQuality';

// Host verification, step 1 (docs/host-verification/PLAN.md): who the host or
// business is. The server (routes/hostVerificationRoutes.js) keeps the
// application; this file reads its status for the "Get verified" pill
// (profile, Host Home) and the /get-verified page, and sends applications.
// The status is cached per account for this tab session, so the pill shows at
// once on later pages; only eligible, unverified hosts ever ask for it.

export const VERIFY_NICHES = ['airbnb', 'venue'];
export type Subject = 'person' | 'business';
export type IdType = 'national_id' | 'passport' | 'alien_id';
export type FileKind = 'id_front' | 'id_back' | 'selfie' | 'registration_certificate' | 'kra_pin';
/** What the pill says: start, waiting for VaRoom, or sent back with a reason. */
export type VerifyState = 'start' | 'review' | 'rejected';

export interface Application {
  id: string;
  subject: Subject;
  status: 'submitted' | 'approved' | 'rejected';
  reason: string | null;
  submitted_at: string;
  decided_at: string | null;
}
export interface VerificationStatus { eligible: boolean; verified: boolean; application: Application | null }
export interface Details { subject: Subject; idType: IdType; legalName: string; businessName: string }

interface ProfileLike { role?: string | null; verified?: boolean | null; listing_categories?: string[] | null }

/** An unverified host in a niche verification has opened for (the server checks again). */
export const canApply = (profile: ProfileLike | null | undefined): boolean => Boolean(profile && profile.role === 'host'
  && profile.verified !== true && (profile.listing_categories || []).some((niche) => VERIFY_NICHES.includes(niche)));

/** The files an application needs: a passport has no back. */
export const requiredKinds = (subject: Subject, idType: IdType): FileKind[] => [
  'id_front', ...(idType === 'passport' ? [] : ['id_back' as const]), 'selfie',
  ...(subject === 'business' ? ['registration_certificate' as const, 'kra_pin' as const] : []),
];

export function stateOf(status: VerificationStatus | null): VerifyState | null {
  if (!status || status.verified || !status.eligible) return null;
  if (status.application?.status === 'submitted') return 'review';
  return status.application?.status === 'rejected' ? 'rejected' : 'start';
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
 * The pill's state for this account: null while unknown, for verified hosts
 * and for hosts verification has not opened for (those never ask the server).
 */
export function useVerifyState(profile: ProfileLike | null | undefined, userId: string | null, token: string | null): VerifyState | null {
  const open = canApply(profile);
  const [known, setKnown] = useState<{ userId: string; state: VerifyState | null } | null>(null);
  useEffect(() => {
    if (!open || !userId || !token) return undefined;
    let cancelled = false;
    const cached = cachedStatus(userId);
    if (cached) setKnown({ userId, state: stateOf(cached) });
    loadStatus(token, userId).then((status) => { if (!cancelled) setKnown({ userId, state: stateOf(status) }); })
      .catch((error: unknown) => console.warn('Verification status could not load:', error));
    return () => { cancelled = true; };
  }, [open, userId, token]);
  return open && known && known.userId === userId ? known.state : null;
}

// ---------- Sending an application ----------

const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

/** Uploads one file (photos made smaller first) and returns its id. */
async function uploadFile(token: string, kind: FileKind, original: File): Promise<string> {
  const file = original.type.startsWith('image/') ? await shrinkPhoto(original).catch(() => original) : original;
  if (!ALLOWED.includes(file.type)) throw new Error('Choose a JPEG, PNG or WebP photo, or a PDF for certificates.');
  const reserve = await fetch('/api/host-verification/files', {
    method: 'POST', headers: jsonAuth(token), body: JSON.stringify({ kind, mimeType: file.type, fileSize: file.size }),
  });
  const body = await readJson(reserve);
  if (!reserve.ok || typeof body.id !== 'string' || typeof body.uploadUrl !== 'string') throw new Error(errorOf(body, 'A file could not be prepared. Please try again.'));
  const put = await fetch(body.uploadUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
  if (!put.ok) throw new Error('A file could not be uploaded. Please check your connection and try again.');
  return body.id;
}

/** Uploads each file, then sends the application; `progress(done, total)` after each file. */
export async function sendApplication(
  token: string, userId: string, details: Details, files: Partial<Record<FileKind, File>>, progress: (done: number, total: number) => void,
): Promise<Application> {
  const kinds = requiredKinds(details.subject, details.idType);
  const ids: Partial<Record<FileKind, string>> = {};
  for (let index = 0; index < kinds.length; index += 1) {
    const kind = kinds[index];
    const file = files[kind];
    if (!file) throw new Error('Add every document this check needs.');
    ids[kind] = await uploadFile(token, kind, file);
    progress(index + 1, kinds.length);
  }
  const response = await fetch('/api/host-verification', {
    method: 'POST', headers: jsonAuth(token),
    body: JSON.stringify({ ...details, businessName: details.subject === 'business' ? details.businessName : undefined, consent: true, files: ids }),
  });
  const body = await readJson(response);
  if (!response.ok || !body.application) throw new Error(errorOf(body, 'Your verification could not be sent. Please try again.'));
  const application = body.application as Application;
  rememberStatus(userId, { eligible: true, verified: false, application });
  return application;
}
