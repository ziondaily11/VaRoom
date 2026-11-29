import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { OutlineSeal, VerifiedBadge } from '../ui/VerifiedMarks';
import SelfieCapture from './SelfieCapture';
import {
  requiredKinds, sendApplication, stateOf,
  type Details, type FileKind, type IdType, type Subject, type VerificationStatus,
} from '../../lib/verification/hostVerification';

// /get-verified (docs/host-verification/PLAN.md, step 1): who the host or
// business is. Shows the host's status (verified, in review, not open for
// their niche yet) or the form: person or business, the name on the ID, the
// ID type, the photos and certificates, and consent. A rejected application
// shows the admin's reason above the form, to fix and send again.

const FILES: Record<FileKind, { title: string; hint: string; accept: string }> = {
  id_front: { title: 'Front of the ID', hint: 'All four corners in the photo, nothing covered.', accept: 'image/jpeg,image/png,image/webp' },
  id_back: { title: 'Back of the ID', hint: 'The whole back, sharp and readable.', accept: 'image/jpeg,image/png,image/webp' },
  selfie: { title: 'A selfie holding the ID', hint: 'Your face and the ID’s photo side, both clear.', accept: 'image/jpeg,image/png,image/webp' },
  registration_certificate: { title: 'Certificate of registration', hint: 'Business name or company certificate. Photo or PDF.', accept: 'image/jpeg,image/png,image/webp,application/pdf' },
  kra_pin: { title: 'KRA PIN certificate', hint: 'The business’s PIN certificate. Photo or PDF.', accept: 'image/jpeg,image/png,image/webp,application/pdf' },
};
const ID_TYPES: Array<[IdType, string]> = [['national_id', 'National ID'], ['passport', 'Passport'], ['alien_id', 'Alien ID']];
const SUBJECTS: Array<[Subject, string, string]> = [
  ['person', 'I’m a person', 'You host in your own name.'],
  ['business', 'I’m a business', 'A registered company or business name.'],
];
const longDate = (value: string | null | undefined) => (value ? new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : '');

function Status({ seal, title, children }: { seal: React.ReactNode; title: string; children: React.ReactNode }) {
  return <section className="verify-card verify-status">{seal}<h2>{title}</h2>{children}</section>;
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

export default function GetVerified({ status, token, userId, onSent }: {
  status: VerificationStatus; token: string; userId: string; onSent: (status: VerificationStatus) => void;
}) {
  const [details, setDetails] = useState<Details>({ subject: 'person', idType: 'national_id', legalName: '', businessName: '' });
  const [files, setFiles] = useState<Partial<Record<FileKind, File>>>({});
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const state = stateOf(status);
  const kinds = requiredKinds(details.subject, details.idType);
  const set = (patch: Partial<Details>) => setDetails((current) => ({ ...current, ...patch }));

  if (status.verified) {
    return (
      <Status seal={<VerifiedBadge verified size={48} />} title="You’re verified">
        <p>Guests see the VaRoom seal after your name and the roof mark on your listings.</p>
        <Link href="/profile" className="verify-btn">See your profile</Link>
      </Status>
    );
  }
  if (!status.eligible) {
    return (
      <Status seal={<OutlineSeal size={48} />} title="Verification is opening niche by niche">
        <p>It is open to Airbnb and Event Venue hosts first. We’ll let you know when it opens for yours.</p>
        <Link href="/host-home" className="verify-btn">Back to Home</Link>
      </Status>
    );
  }
  if (state === 'review') {
    return (
      <Status seal={<OutlineSeal size={48} />} title="We’re checking your documents">
        <p>Sent on {longDate(status.application?.submitted_at)}. You’ll get a notification when VaRoom decides.</p>
        <Link href="/host-home" className="verify-btn">Back to Home</Link>
      </Status>
    );
  }

  const missing = kinds.filter((kind) => !files[kind]);
  const nameOk = details.legalName.trim().length >= 2 && (details.subject === 'person' || details.businessName.trim().length >= 2);
  const ready = nameOk && missing.length === 0 && consent && !busy;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    setError(null);
    setBusy('Uploading…');
    try {
      const application = await sendApplication(token, userId, details, files, (done, total) => setBusy(done < total ? `Uploading ${done + 1} of ${total}…` : 'Sending…'));
      onSent({ ...status, application });
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : 'Your verification could not be sent. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <form onSubmit={(event) => { void submit(event); }} noValidate>
      {state === 'rejected' && status.application?.reason && (
        <div className="verify-note" role="status"><strong>What to fix</strong>{status.application.reason}</div>
      )}
      <section className="verify-card">
        <h2>Who are you verifying?</h2>
        <p className="verify-hint">A business also sends its certificates, with the ID of its owner or a director.</p>
        <div className="verify-choices">
          {SUBJECTS.map(([value, title, note]) => (
            <button key={value} type="button" className="verify-choice" aria-pressed={details.subject === value} onClick={() => set({ subject: value })}>
              <strong>{title}</strong><small>{note}</small>
            </button>
          ))}
        </div>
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
        <div className="verify-choices" role="group" aria-label="ID type">
          {ID_TYPES.map(([value, label]) => (
            <button key={value} type="button" className="verify-choice" aria-pressed={details.idType === value} onClick={() => set({ idType: value })}><strong>{label}</strong></button>
          ))}
        </div>
        <div style={{ marginTop: '.75rem' }}>
          {kinds.map((kind) => <FileRow key={kind} kind={kind} file={files[kind]} onFile={(file) => setFiles((current) => ({ ...current, [kind]: file }))} />)}
        </div>
      </section>

      <label className="verify-consent">
        <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
        <span>I agree that VaRoom may check these documents to verify me. They stay private and are deleted 90 days after VaRoom decides (<Link href="/privacy#host-verification" target="_blank">Privacy Policy</Link>).</span>
      </label>
      <button type="submit" className="verify-btn verify-btn--primary" disabled={!ready} aria-busy={Boolean(busy)}>{busy || (state === 'rejected' ? 'Send again' : 'Send for review')}</button>
      {error && <p className="verify-error" role="alert">{error}</p>}
    </form>
  );
}
