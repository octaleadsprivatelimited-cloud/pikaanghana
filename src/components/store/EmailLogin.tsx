import { useEffect, useRef, useState, type FormEvent } from "react";
import { commerceApi } from "@/lib/commerce-api";

type Mode = "LOGIN" | "PASSWORD" | "RESET";
type Session = { accessToken: string; user: { role: string } };

function post<T>(action: "login" | "request" | "verify", data: object) {
  return commerceApi<T>("/api/v1/auth/email/" + action, {
    method: "POST", body: JSON.stringify(data),
  });
}

export function EmailLogin({ onSignedIn }: { onSignedIn: (session: Session) => void }) {
  const [mode, setMode] = useState<Mode>("LOGIN");
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!seconds) return;
    const timer = window.setTimeout(() => setSeconds(value => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [seconds]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const code = useRef<HTMLInputElement>(null);
  const reset = mode === "RESET";
  const passwordLogin = mode === "PASSWORD";

  useEffect(() => { if (sent) code.current?.focus(); }, [sent]);

  function change(next: Mode) {
    setMode(next);
    setSent(false);
    setError("");
    setNotice("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const address = email.trim();
    const password = fields.get("password");
    const resend = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("name") === "resend";
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (passwordLogin) {
        onSignedIn(await post<Session>("login", { email: address, password }));
      } else if (!sent || resend) {
        await post("request", { email: address, purpose: mode });
        setSent(true);
        setSeconds(60);
        setNotice(reset ? "If your account is eligible, check your inbox for a reset code." : "If you have an account, check your inbox for a six-digit code. It expires in 10 minutes.");
        if (code.current) {
          code.current.value = "";
          code.current.focus();
        }
      } else {
        const verification = { email: address, purpose: mode, code: fields.get("code") };
        if (reset) {
          if (password !== fields.get("confirm")) throw new Error("The passwords do not match.");
          await post("verify", { ...verification, password });
          change("PASSWORD");
          setNotice("Your password has been saved. Sign in with your new password.");
        } else {
          onSignedIn(await post<Session>("verify", verification));
        }
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return <form className="email-login" onSubmit={submit} aria-busy={busy}>
    {reset && <h2>Set or reset your password</h2>}
    <label>Email address
      <input required type="email" name="email" autoComplete="username" maxLength={254}
        value={email} readOnly={sent || busy} onChange={event => setEmail(event.target.value)} />
    </label>
    {notice && <p role="status">{notice}</p>}
    {sent && <label>Six-digit code
      <input ref={code} name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required />
    </label>}
    {passwordLogin && <label key="current">Password
      <input type="password" name="password" autoComplete="current-password" required />
    </label>}
    {reset && sent && <>
      <label>New password (14–128 characters)
        <input type="password" name="password" autoComplete="new-password" minLength={14} maxLength={128} required />
      </label>
      <label>Confirm new password
        <input type="password" name="confirm" autoComplete="new-password" minLength={14} maxLength={128} required />
      </label>
    </>}
    {error && <p role="alert">{error}</p>}
    <button type="submit" disabled={busy}>{busy ? "Please wait…" : passwordLogin ? "Sign in" : reset ? sent ? "Save new password" : "Email me a reset code" : sent ? "Verify and sign in" : "Email me a sign-in code"}</button>
    <div>
      {sent && <>
        <button type="submit" name="resend" formNoValidate disabled={busy || seconds > 0}>{seconds ? `Resend in ${seconds}s` : "Resend code"}</button>
        <button type="button" disabled={busy} onClick={() => change(mode)}>Change email</button>
      </>}
      {passwordLogin && <button type="button" disabled={busy} onClick={() => change("RESET")}>Forgot password?</button>}
      {mode !== "LOGIN" && <button type="button" disabled={busy} onClick={() => change("LOGIN")}>Sign in with a code</button>}
      {!passwordLogin && <button type="button" disabled={busy} onClick={() => change("PASSWORD")}>Sign in with a password</button>}
    </div>
  </form>;
}
