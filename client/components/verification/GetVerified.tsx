import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { OutlineSeal, VerifiedBadge, VerifiedListingMark } from '../ui/VerifiedMarks';
import SelfieCapture from './SelfieCapture';
import {
  promptOf, requiredKinds, rightsKinds, sendApplication, sendRightsCheck,
  type Details, type FileKind, type Hold, type Holding, type IdType, type ListingRights, type Subject, type VerificationStatus,
} from '../../lib/verification/hostVerification';

// /get-verified (docs/host-verification/PLAN.md). Step 1, who the host or
// business is: their status (in review, not open for their niche yet) or the
// form (person or business, the name on the ID, the ID type, photos and
// certificates, consent); a rejection's reason shows above it. Step 2, once
// verified: each Airbnb or Event Venue listing with its right-to-list status,
// and the proof form (own it, or rent or manage it) under the one opened.

const PHOTO = 'image/jpeg,image/png,image/webp';
const DOC = 'image/jpeg,image/png,image/webp,application/pdf';
const FILES: Record<FileKind, { title: string; hint: string; accept: string }> = {
  id_front: { title: 'Front of the ID', hint: 'All four corners in the photo, nothing covered.', accept: PHOTO },
  id_back: { title: 'Back of the ID', hint: 'The whole back, sharp and readable.', accept: PHOTO },
  selfie: { title: 'A selfie holding the ID', hint: 'Your face and the ID’s photo side, both clear.', accept: PHOTO },
  registration_certificate: { title: 'Certificate of registration', hint: 'Business name or company certificate. Photo or PDF.', accept: DOC },
  kra_pin: { title: 'KRA PIN certificate', hint: 'The business’s PIN certificate. Photo or PDF.', accept: DOC },
  title_document: { title: 'Title deed, certificate of lease or sale agreement', hint: 'In your name or your business’s name. Photo or PDF.', accept: DOC },
  utility_bill: { title: 'A recent utility bill', hint: 'KPLC or water, at this address, from the last 3 months.', accept: DOC },
  lease_agreement: { title: 'Lease or management agreement', hint: 'Signed, and covering this space.', accept: DOC },
  owner_consent: { title: 'The owner’s consent', hint: 'A signed letter from the owner allowing you to host guests there.', accept: DOC },
  business_permit: { title: 'County business permit', hint: 'The current permit for these premises.', accept: DOC },
};
const ID_TYPES: Array<[IdType, string]> = [['national_id', 'National ID'], ['passport', 'Passport'], ['alien_id', 'Alien ID']];
const SUBJECTS: Array<[Subject, string, string]> = [
  ['person', 'I’m a person', 'You host in your own name.'],
  ['business', 'I’m a business', 'A registered company or business name.'],
];
const HOLDINGS: Array<[Holding, string, string]> = [
  ['owner', 'I own it', 'You or your business hold the title.'],
  ['tenant', 'I rent or manage it', 'You lease it or manage it for the owner.'],
];
const longDate = (value: string | null | undefined) => (value ? new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : '');
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** When a step 3 hold ends. */
const holdEnds = (hold: Hold) => (hold.until ? `Ends on ${longDate(hold.until)}.`
  : hold.cause === 'rating' ? 'Ends when your reviews average 4.0 again.'
    : hold.cause === 'account' ? 'Ends when your account is restored.' : 'Lasts until our team reviews it.');

function Status({ seal, title, children }: { seal: React.ReactNode; title: string; children: React.ReactNode }) {
  return <section className="verify-card verify-status">{seal}<h2>{title}</h2>{children}</section>;
}

function Choices<T extends string>({ options, value, onChange, label }: { options: Array<[T, string, string?]>; value: T; onChange: (value: T) => void; label: string }) {
  return (
    <div className="verify-choices" role="group" aria-label={label}>
      {options.map(([key, title, note]) => (
        <button key={key} type="button" className="verify-choice" aria-pressed={value === key} onClick={() => onChange(key)}>
          <strong>{title}</strong>{note && <small>{note}</small>}
        </button>
      ))}
    </div>
  );
}

/** One document: a preview of the chosen file, and the way to choose or take it. */
function FileRow({ kind, file, onFile }: { kind: FileKind; file: File | undefined; onFile: (file: File) => void }) {
  const preview = useMemo(() => (file && file.type.startsWith('image/') ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  const { title, hint, accept } = FILES[kind];
  return (
    <div className="verify-file">
      {preview ? <img className="verify-thumb" src={preview} alt="" /> : <span className="verify-thumb verify-thumb--doc" aria-hidden="true">{file ? 'PDF' : ''}</span>}
      <span className="verify-file-text"><strong>{title}</strong><small>{file ? file.name : hint}</small></span>
      {kind === 'selfie' ? <SelfieCapture onPhoto={onFile} /> : (
        <label className="verify-btn">
          {file ? 'Change' : 'Choose'}
          <input type="file" accept={accept} aria-label={title} onChange={(event) => { const chosen = event.target.files?.[0]; if (chosen) onFile(chosen); event.target.value = ''; }} />
        </label>
      )}
    </div>
  );
}

/** The documents, consent and send button both steps share; `send` uploads and sends them. Chosen files are kept when `kinds` changes. */
function Documents({ kinds, sendLabel, send, canSend = true }: {
  kinds: FileKind[]; sendLabel: string; canSend?: boolean;
  send: (files: Partial<Record<FileKind, File>>, progress: (done: number, total: number) => void) => Promise<void>;
}) {
  const [files, setFiles] = useState<Partial<Record<FileKind, File>>>({});
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ready = canSend && kinds.every((kind) => files[kind]) && consent && !busy;
  const submit = async () => {
    if (!ready) return;
    setError(null);
    setBusy('Uploading…');
    try {
      await send(files, (done, total) => setBusy(done < total ? `Uploading ${done + 1} of ${total}…` : 'Sending…'));
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : 'This could not be sent. Please try again.');
    } finally {
      setBusy(null);
    }
  };
  return (
    <>
      <div style={{ marginTop: '.75rem' }}>
        {kinds.map((kind) => <FileRow key={kind} kind={kind} file={files[kind]} onFile={(file) => setFiles((current) => ({ ...current, [kind]: file }))} />)}
      </div>
      <label className="verify-consent">
        <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
        <span>I agree that VaRoom may check these documents. They stay private and are deleted 90 days after VaRoom decides (<Link href="/privacy#host-verification" target="_blank">Privacy Policy</Link>).</span>
      </label>
      <button type="button" className="verify-btn verify-btn--primary" disabled={!ready} aria-busy={Boolean(busy)} onClick={() => { void submit(); }}>{busy || sendLabel}</button>
      {error && <p className="verify-error" role="alert">{error}</p>}
    </>
  );
}

/** Step 1: who the host or business is. */
function IdentityForm({ status, token, userId, onSent }: { status: VerificationStatus; token: string; userId: string; onSent: (status: VerificationStatus) => void }) {
  const [details, setDetails] = useState<Details>({ subject: 'person', idType: 'national_id', legalName: '', businessName: '' });
  const set = (patch: Partial<Details>) => setDetails((current) => ({ ...current, ...patch }));
  const nameOk = details.legalName.trim().length >= 2 && (details.subject === 'person' || details.businessName.trim().length >= 2);
  const rejected = status.application?.status === 'rejected';
  return (
    <>
      {rejected && status.application?.reason && <div className="verify-note" role="status"><strong>What to fix</strong>{status.application.reason}</div>}
      <section className="verify-card">
        <h2>Who are you verifying?</h2>
        <p className="verify-hint">A business also sends its certificates, with the ID of its owner or a director.</p>
        <Choices options={SUBJECTS} value={details.subject} onChange={(subject) => set({ subject })} label="Who you are verifying" />
        {details.subject === 'business' && (
          <label className="verify-field">Business name, as on its certificate
            <input value={details.businessName} maxLength={160} autoComplete="organization" onChange={(event) => set({ businessName: event.target.value })} />
          </label>
        )}
        <label className="verify-field">{details.subject === 'business' ? 'Owner or director’s full name, as on their ID' : 'Your full name, as on your ID'}
          <input value={details.legalName} maxLength={120} autoComplete="name" onChange={(event) => set({ legalName: event.target.value })} />
        </label>
      </section>
      <section className="verify-card">
        <h2>The ID</h2>
        <p className="verify-hint">Clear photos in good light. Only VaRoom&apos;s verification team sees them.</p>
        <Choices options={ID_TYPES} value={details.idType} onChange={(idType) => set({ idType })} label="ID type" />
        <Documents kinds={requiredKinds(details.subject, details.idType)} canSend={nameOk} sendLabel={rejected ? 'Send again' : 'Send for review'}
          send={async (files, progress) => {
            const application = await sendApplication(token, userId, details, files, progress);
            onSent({ ...status, application });
          }} />
      </section>
    </>
  );
}

const rightsLabel = (listing: ListingRights): [string, string] => {
  if (listing.rights_verified) return ['Verified', 'Shows the roof mark'];
  if (listing.check?.status === 'submitted') return ['In review', `Sent on ${longDate(listing.check.submitted_at)}`];
  if (listing.check?.status === 'rejected') return ['Fix and resend', listing.check.reason || 'VaRoom sent it back'];
  return ['Not sent', 'Show you can list it'];
};

/** Step 2: one listing's proof. */
function RightsForm({ listing, status, token, userId, onSent }: { listing: ListingRights; status: VerificationStatus; token: string; userId: string; onSent: (status: VerificationStatus) => void }) {
  const [holding, setHolding] = useState<Holding>('owner');
  return (
    <div className="verify-rights-form">
      <Choices options={HOLDINGS} value={holding} onChange={setHolding} label="How you hold this space" />
      <Documents kinds={rightsKinds(listing.category, holding)} sendLabel={listing.check?.status === 'rejected' ? 'Send again' : 'Send for review'}
        send={async (files, progress) => onSent(await sendRightsCheck(token, userId, status, listing, holding, files, progress))} />
    </div>
  );
}

function RightsHub({ status, token, userId, onSent }: { status: VerificationStatus; token: string; userId: string; onSent: (status: VerificationStatus) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const listings = status.listings || [];
  const left = promptOf(status)?.count || 0;
  return (
    <>
      <section className="verify-card verify-done">
        <VerifiedBadge verified size={28} />
        <span><strong>You’re verified</strong><small>Guests see the VaRoom seal after your name.</small></span>
      </section>
      <section className="verify-card">
        <h2>Show you can list your spaces</h2>
        <p className="verify-hint">{left ? `${plural(left, 'listing needs', 'listings need')} proof. ` : ''}A checked listing shows the roof mark to guests. Send proof that you own the space, or that you rent or manage it with the owner’s consent{listings.some((l) => l.category === 'venue') ? '; venues also send their county business permit' : ''}.</p>
        {listings.length === 0 && <p className="verify-hint">Your published Airbnb and Event Venue listings will show here.</p>}
        {listings.map((listing) => {
          const [label, note] = rightsLabel(listing);
          const canSend = !listing.rights_verified && listing.check?.status !== 'submitted';
          return (
            <div key={listing.id} className="verify-listing">
              <div className="verify-file">
                <span className="verify-file-text">
                  <strong>{listing.title || 'Your listing'}<VerifiedListingMark verified={listing.rights_verified} size={14} /></strong>
                  <small>{[listing.category === 'venue' ? 'Event Venue' : 'Airbnb', listing.location_text].filter(Boolean).join(' · ')}</small>
                </span>
                <span className="verify-listing-status" data-state={label}><strong>{label}</strong><small>{note}</small></span>
                {canSend && open !== listing.id && <button type="button" className="verify-btn" onClick={() => setOpen(listing.id)}>Add proof</button>}
              </div>
              {canSend && open === listing.id && (
                <RightsForm listing={listing} status={status} token={token} userId={userId} onSent={(next) => { setOpen(null); onSent(next); }} />
              )}
            </div>
          );
        })}
      </section>
    </>
  );
}

export default function GetVerified({ status, token, userId, onSent }: {
  status: VerificationStatus; token: string; userId: string; onSent: (status: VerificationStatus) => void;
}) {
  if (status.holds?.length) {
    return (
      <Status seal={<OutlineSeal size={48} />} title="Your verified marks are paused">
        <p>Guests don’t see your seal or your listings’ roof marks while this lasts. They come back by themselves when it ends.</p>
        <ul className="verify-holds">
          {status.holds.map((hold) => <li key={hold.cause + hold.reason}>{hold.reason}<span>{holdEnds(hold)}</span></li>)}
        </ul>
        <a href="/support" target="_blank" rel="noopener noreferrer" className="verify-btn">Contact Support</a>
      </Status>
    );
  }
  if (status.verified) return <RightsHub status={status} token={token} userId={userId} onSent={onSent} />;
  if (!status.eligible) {
    return (
      <Status seal={<OutlineSeal size={48} />} title="Verification is opening niche by niche">
        <p>It is open to Airbnb and Event Venue hosts first. We’ll let you know when it opens for yours.</p>
        <Link href="/host-home" className="verify-btn">Back to Home</Link>
      </Status>
    );
  }
  if (status.application?.status === 'submitted') {
    return (
      <Status seal={<OutlineSeal size={48} />} title="We’re checking your documents">
        <p>Sent on {longDate(status.application.submitted_at)}. You’ll get a notification when VaRoom decides.</p>
        <Link href="/host-home" className="verify-btn">Back to Home</Link>
      </Status>
    );
  }
  return <IdentityForm status={status} token={token} userId={userId} onSent={onSent} />;
}
