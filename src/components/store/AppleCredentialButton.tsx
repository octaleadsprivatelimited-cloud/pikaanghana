import { useEffect, useRef, useState } from "react";
import { firebaseAppleCredential, loadAuthProviders, prepareFirebaseAuth } from "@/lib/firebase-auth";

export function AppleCredentialButton({ onCredential, label = "Continue with Apple", disabled = false }: {
  onCredential: (credential: string) => void | Promise<void>; label?: string; disabled?: boolean;
}) {
  const [ready, setReady] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  useEffect(() => {
    let active = true, advertised = false;
    void loadAuthProviders().then(async providers => {
      if (!active || !providers.apple?.enabled) return;
      advertised = true;
      await prepareFirebaseAuth("apple");
      if (active) setReady(true);
    }).catch(() => { if (active && advertised) setError("Apple sign-in could not be prepared. Reload the page to try again."); });
    return () => { active = false; };
  }, []);
  if (!ready && !error) return null;
  return <div className="google-login-shell">
    {ready && <button type="button" className="google-login-button" disabled={working || disabled} onClick={async () => {
      if (inFlight.current) return;
      inFlight.current = true;
      setWorking(true); setError("");
      try { await onCredential(await firebaseAppleCredential()); }
      catch (reason) { setError(reason instanceof Error ? reason.message : "Apple sign-in could not be completed."); }
      finally { inFlight.current = false; setWorking(false); }
    }}>{working ? "Verifying Apple account…" : label}</button>}
    {error && <p role="alert" className="auth-provider-note is-error">{error}</p>}
  </div>;
}
