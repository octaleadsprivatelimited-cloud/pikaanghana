import { useEffect, useState, type FormEvent } from "react";
import { browserSupportsWebAuthn, startAuthentication, startRegistration,
  type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/browser";
import { toast } from "sonner";
import { commerceApi, CommerceApiError } from "@/lib/commerce-api";
import { staffPasskeyPath, type StaffPasskeyState } from "../../../commerce-api/src/local-staff-contract";
import "./admin-commerce-evidence.css";

const message = (reason: unknown) => reason instanceof Error && reason.name !== "NotAllowedError"
  ? reason.message : "The browser did not complete the passkey request. Try again with your registered device.";
const localHost = () => typeof window !== "undefined" && window.location.hostname === "localhost" && window.isSecureContext;
const post = <T,>(method: string, data?: unknown) => commerceApi<T>(`${staffPasskeyPath}/${method}`, {
  method: "POST", body: JSON.stringify(data ?? {}),
});

async function verify() {
  if (!localHost() || !browserSupportsWebAuthn()) throw new Error("Open the staff portal at localhost in a browser with passkey support.");
  const optionsJSON = await post<PublicKeyCredentialRequestOptionsJSON>("verify/options");
  return post<StaffPasskeyState>("verify", await startAuthentication({ optionsJSON }));
}

async function createPasskey(label: string) {
  if (!localHost() || !browserSupportsWebAuthn()) throw new Error("Open the staff portal at localhost in a browser with passkey support.");
  const optionsJSON = await post<PublicKeyCredentialCreationOptionsJSON>("enroll/options");
  const response = await startRegistration({ optionsJSON });
  return post<StaffPasskeyState>("enroll", { label, response });
}

export function StaffPasskeyChallenge({ enroll = false, onVerified, onSignOut }: { enroll?: boolean; onVerified: () => void; onSignOut: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <section className="portal-access" aria-labelledby="staff-passkey-required">
    <h1 id="staff-passkey-required">{enroll ? "Set up your staff passkey" : "Verify your staff passkey"}</h1>
    <p>{enroll ? "Registration completes your first Google sign-in to the staff portal." : "Complete your sign-in with a passkey registered to this staff account."}</p>
    {error && <p role="alert">{error}</p>}
    <form onSubmit={async event => {
      event.preventDefault();
      const label = String(new FormData(event.currentTarget).get("label") ?? "").trim();
      setBusy(true); setError("");
      try {
        if (enroll) await createPasskey(label);
        else await verify();
        onVerified();
      } catch (reason) { setError(message(reason)); }
      finally { setBusy(false); }
    }}>
      {enroll && <label>Passkey label<input name="label" minLength={2} maxLength={70} autoComplete="off" placeholder="Laptop or security key" required /></label>}
      <button className="primary" disabled={busy}>{busy ? "Waiting for your device…" : enroll ? "Register passkey" : "Verify passkey"}</button>
    </form>
    <button type="button" className="secondary" disabled={busy} onClick={onSignOut}>Sign out</button>
  </section>;
}

export function StaffPasskeys() {
  const [state, setState] = useState<StaffPasskeyState>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!import.meta.env.DEV || !localHost()) return;
    let active = true;
    void commerceApi<StaffPasskeyState>(staffPasskeyPath).then(data => { if (active) setState(data); })
      .catch(reason => {
        if (active && !(reason instanceof CommerceApiError && (reason.status === 404 || reason.code === "STAFF_PASSKEY_SESSION"))) setError(message(reason));
      });
    return () => { active = false; };
  }, []);
  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget, label = String(new FormData(form).get("label") ?? "").trim();
    setBusy(true); setError("");
    try {
      setState(await createPasskey(label));
      form.reset(); toast.success("Staff passkey saved");
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }
  async function remove(credentialId: string) {
    setBusy(true); setError("");
    try {
      setState(await commerceApi<StaffPasskeyState>(staffPasskeyPath, { method: "DELETE", body: JSON.stringify({ credentialId }) }));
      toast.success("Staff passkey removed");
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }
  async function reverify() {
    setBusy(true); setError("");
    try { setState(await verify()); toast.success("Staff passkey verified"); }
    catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }
  if (!state && !error) return null;
  return <section className="panel admin-commerce-evidence" aria-label="Staff passkeys">
    <h2>Staff passkeys</h2>
    <p>Enable a passkey after signing in with Google. Once enrolled, each new device session requires passkey verification. Add a second key for recovery if your primary device is unavailable.</p>
    {error && <p role="alert">{error}</p>}
    {state?.enrolled && <button type="button" className="secondary" onClick={() => void reverify()} disabled={busy}>Verify an existing passkey</button>}
    {state && state.keys.length > 0 && <ul>{state.keys.map(key => <li key={key.id}>
      <strong>{key.label}</strong> · Added {new Date(key.createdAt).toLocaleDateString()}
      {key.lastUsedAt && ` · Last used ${new Date(key.lastUsedAt).toLocaleString()}`}
      {state.keys.length > 1 && <button type="button" className="secondary" onClick={() => void remove(key.id)} disabled={busy}>Remove {key.label}</button>}
    </li>)}</ul>}
    {state && (!state.enrolled || state.verified) && state.keys.length < 5 && <form onSubmit={add}>
      <label>Passkey label<input name="label" minLength={2} maxLength={70} placeholder="Laptop or security key" required /></label>
      <button className="primary" disabled={busy}>{busy ? "Waiting for your device…" : "Register passkey"}</button>
    </form>}
  </section>;
}
