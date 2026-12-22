import { useEffect, useRef, useState } from "react";
import { socialCredential, prepareFirebaseAuth, type SocialProvider } from "@/lib/firebase-auth";

export function SocialCredentialButton({ provider, onCredential, disabled = false }: {
  onCredential: (credential: string) => void | Promise<void>; provider: Exclude<SocialProvider, "google">; disabled?: boolean;
}) {
  const name = provider.charAt(0).toUpperCase() + provider.slice(1);
  const [ready, setReady] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  useEffect(() => {
    let active = true;
    void prepareFirebaseAuth(provider).then(() => {
      if (active) setReady(true);
    }).catch(() => { if (active) setError(name + " sign-in could not be prepared. Reload the page to try again."); });
    return () => { active = false; };
  }, [provider, name]);
  if (!ready && !error) return null;
  return <div className="google-login-shell">
    {ready && <button type="button" className="google-login-button" disabled={working || disabled} onClick={async () => {
      if (inFlight.current) return;
      inFlight.current = true;
      setWorking(true); setError("");
      try { await onCredential(await socialCredential(provider)); }
      catch { setError(name + " verification or account deletion could not be completed."); }
      finally { inFlight.current = false; setWorking(false); }
    }}>{working ? "Verifying account…" : "Verify " + name + " account and delete"}</button>}
    {error && <p role="alert" className="auth-provider-note is-error">{error}</p>}
  </div>;
}
