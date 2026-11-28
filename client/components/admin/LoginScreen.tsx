import React, { useEffect, useRef, useState } from "react";

/** Email and password; then, for an admin with two-step sign-in, the authenticator code. */
export function LoginScreen({ onLogin, error, failures, codeRequired }: {
  onLogin: (email: string, password: string, code?: string) => void; error: string; failures: number; codeRequired: boolean;
}) {
  // Each refused sign-in shakes the form once (the message says why).
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const el = form.current;
    if (!failures || !el) return;
    el.classList.remove("adm-shake");
    void el.offsetWidth; // restart the animation
    el.classList.add("adm-shake");
  }, [failures]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");

  return (
    <div className="admin-login">
      <form ref={form} className="adm-login-card" onAnimationEnd={(event) => event.currentTarget.classList.remove("adm-shake")} onSubmit={(event) => { event.preventDefault(); onLogin(email, password, codeRequired ? code : undefined); }}>
        <div className="adm-brand" style={{ padding: 0 }} aria-label="VaRoom Admin">
          <span className="adm-brand__va">Va</span><span className="adm-brand__room">Room</span>
        </div>
        <div>
          <h1 className="adm-title" style={{ fontSize: "1.5rem" }}>Sign in</h1>
          <p className="adm-subtitle">For VaRoom staff only. Admins are invited; there&apos;s no sign-up here.</p>
        </div>
        <label className="adm-field"><span className="adm-label">Email</span>
          <input className="adm-input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="adm-field"><span className="adm-label">Password</span>
          <input className="adm-input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {codeRequired && (
          <label className="adm-field"><span className="adm-label">Code from your authenticator app</span>
            <input className="adm-input" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={6} value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} placeholder="123456" style={{ letterSpacing: "0.2em" }} />
          </label>
        )}
        <button type="submit" className="adm-btn adm-btn--primary">Sign in</button>
        {error && <div className="adm-error" role="alert">{error}</div>}
      </form>
    </div>
  );
}
