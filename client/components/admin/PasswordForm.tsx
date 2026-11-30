import React, { useState } from "react";

export const MIN_PASSWORD_LENGTH = 12;

/**
 * A new password, typed twice. `current` asks for the present password too
 * (a signed-in admin changing it); after a temporary password it is not asked.
 * `onSave` resolves whether it was saved; the form clears when it was.
 */
export function PasswordForm({ current, submitLabel, onSave }: {
  current: boolean; submitLabel: string; onSave: (currentPassword: string, newPassword: string) => Promise<boolean>;
}) {
  const [present, setPresent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [saving, setSaving] = useState(false);
  const mismatch = again.length > 0 && again !== next;
  const ready = next.length >= MIN_PASSWORD_LENGTH && again === next && (!current || present.length > 0) && !saving;
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    setSaving(true);
    const saved = await onSave(present, next);
    setSaving(false);
    if (saved) { setPresent(""); setNext(""); setAgain(""); }
  };
  return (
    <form className="adm-stack" onSubmit={(event) => { void submit(event); }}>
      {current && (
        <label className="adm-field"><span className="adm-label">Current password</span>
          <input className="adm-input" type="password" autoComplete="current-password" value={present} onChange={(e) => setPresent(e.target.value)} />
        </label>
      )}
      <label className="adm-field"><span className="adm-label">New password (at least {MIN_PASSWORD_LENGTH} characters)</span>
        <input className="adm-input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
      </label>
      <label className="adm-field"><span className="adm-label">New password again</span>
        <input className="adm-input" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
      </label>
      {mismatch && <span className="adm-small adm-muted" role="status">The two passwords are not the same yet.</span>}
      <div><button type="submit" className="adm-btn adm-btn--primary" disabled={!ready}>{saving ? "Saving…" : submitLabel}</button></div>
    </form>
  );
}
