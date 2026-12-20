import { Link } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";
import { firebaseMobileChallenge, mobileAuthMessage, normalizeSignInMobile, prepareFirebaseAuth, type MobileAuthChallenge } from "@/lib/firebase-auth";

export function MobileCredentialForm({ onCredential, disabled = false, lockedMobile, onBusyChange, actionLabel = "Verify and continue" }: {
  onCredential: (credential: string) => Promise<void>;
  disabled?: boolean;
  lockedMobile?: string | null;
  onBusyChange?: (busy: boolean) => void;
  actionLabel?: string;
}) {
  const id = useId();
  const [mobile, setMobile] = useState(lockedMobile || "");
  const [code, setCode] = useState("");
  const [ready, setReady] = useState(false);
  const [stage, setStage] = useState<"phone" | "code" | "verified">("phone");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("Preparing mobile verification…");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const captcha = useRef<HTMLDivElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const challenge = useRef<MobileAuthChallenge | null>(null);
  const running = useRef(false);
  const version = useRef(0);
  const mounted = useRef(true);
  const busyCallback = useRef(onBusyChange);
  busyCallback.current = onBusyChange;
  const remaining = Math.max(0, Math.ceil((resendAt - now) / 1000));

  useEffect(() => {
    let active = true;
    setReady(false);
    setMessage("Preparing mobile verification…");
    prepareFirebaseAuth("mobile").then(() => { if (active) { setReady(true); setMessage(""); } }).catch(reason => { if (active) setMessage(mobileAuthMessage(reason)); });
    return () => { active = false; };
  }, [retry]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; version.current += 1; challenge.current?.clear(); busyCallback.current?.(false); };
  }, []);
  useEffect(() => {
    if (!resendAt) return;
    const timer = window.setInterval(() => {
      const time = Date.now();
      setNow(time);
      if (time >= resendAt) setResendAt(0);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendAt]);
  useEffect(() => { if (stage === "code") codeInput.current?.focus(); }, [stage]);

  const requestCode = async () => {
    if (running.current || disabled || !ready || remaining > 0 || !captcha.current) return;
    let normalized: string;
    try { normalized = normalizeSignInMobile(lockedMobile || mobile); }
    catch (reason) { setError(mobileAuthMessage(reason)); return; }
    const attempt = ++version.current;
    running.current = true; setBusy(true); busyCallback.current?.(true); setError("");
    try {
      challenge.current?.clear();
      const next = await firebaseMobileChallenge(normalized, captcha.current);
      if (!mounted.current || version.current !== attempt) { next.clear(); return; }
      challenge.current = next; setMobile(normalized); setCode(""); setStage("code"); setMessage(`A verification code was sent to ${normalized}.`);
      const time = Date.now(); setNow(time); setResendAt(time + 60_000);
    } catch (reason) { if (mounted.current && version.current === attempt) setError(mobileAuthMessage(reason)); }
    finally { running.current = false; if (mounted.current) { setBusy(false); busyCallback.current?.(false); } }
  };
  const verifyCode = async () => {
    if (running.current || disabled || !challenge.current) return;
    if (!/^\d{6}$/.test(code)) { setError("Enter the six-digit code from your SMS."); return; }
    const attempt = ++version.current;
    running.current = true; setBusy(true); busyCallback.current?.(true); setError("");
    try {
      const credential = await challenge.current.confirm(code);
      if (!mounted.current || version.current !== attempt) return;
      await onCredential(credential);
      if (mounted.current && version.current === attempt) { setStage("verified"); setMessage("Mobile verification completed."); setCode(""); }
    } catch (reason) { if (mounted.current && version.current === attempt) setError(mobileAuthMessage(reason)); }
    finally { running.current = false; if (mounted.current) { setBusy(false); busyCallback.current?.(false); } }
  };

  return <form className="mobile-auth-form" aria-label="Mobile verification" aria-busy={busy} onSubmit={event => { event.preventDefault(); void (stage === "code" ? verifyCode() : requestCode()); }}>
    <fieldset disabled={disabled || busy || !ready || stage === "verified"}>
      <label htmlFor={`${id}-mobile`}>Mobile number</label>
      <div className="mobile-auth-number"><span aria-hidden="true">IN</span><input id={`${id}-mobile`} type="tel" inputMode="tel" autoComplete="tel" placeholder="10-digit mobile number" value={lockedMobile || mobile} readOnly={Boolean(lockedMobile) || stage === "code"} maxLength={18} onChange={event => { setMobile(event.target.value); setError(""); }} aria-describedby={`${id}-status`} /></div>
      {stage === "code" && <><label htmlFor={`${id}-code`}>SMS verification code</label><input ref={codeInput} className="mobile-auth-code" id={`${id}-code`} type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={event => { setCode(event.target.value.replace(/\D/g, "")); setError(""); }} aria-describedby={`${id}-status`} /></>}
      <button className="mobile-auth-submit" type="submit" disabled={stage === "phone" && remaining > 0}>{busy ? stage === "code" ? "Verifying…" : "Requesting code…" : stage === "verified" ? "Mobile verified" : stage === "code" ? actionLabel : remaining > 0 ? `Send code in ${remaining}s` : "Send verification code"}</button>
      {stage === "code" && <div className="mobile-auth-actions"><button type="button" disabled={remaining > 0} onClick={() => void requestCode()}>{remaining > 0 ? `Resend in ${remaining}s` : "Resend code"}</button>{!lockedMobile && <button type="button" onClick={() => { version.current += 1; challenge.current?.clear(); challenge.current = null; setStage("phone"); setCode(""); setMessage(""); setError(""); }}>Change number</button>}</div>}
    </fieldset>
    <div ref={captcha} className="mobile-auth-captcha" />
    {message && <p id={`${id}-status`} className="auth-provider-note" role="status">{message}</p>}
    {error && <p className="auth-provider-note is-error" role="alert">{error}</p>}
    {!ready && message && <button type="button" className="mobile-auth-retry" onClick={() => setRetry(value => value + 1)}>Check availability again</button>}
    <p className="mobile-auth-consent">Request a code only for a number you own. Google processes your number for sign-in and abuse prevention. <Link to="/privacy">Privacy policy</Link></p>
  </form>;
}
