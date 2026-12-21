import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { clearAccessToken, CommerceApiError, commerceApi, saveAccessToken } from "@/lib/commerce-api";
import { localPasswordFixtureDomain, localPasswordMaximum, localPasswordMinimum, localPasswordOwnerPath,
  localPasswordPath, type LocalPasswordDelivery, type LocalPasswordStatus, type LocalPasswordLink,
} from "../../../commerce-api/src/local-password-contract";
import "./admin-commerce-evidence.css";

const post = <T,>(path: string, body: object) => commerceApi<T>(path, { method: "POST", body: JSON.stringify(body) });
const errorMessage = (message: unknown) => message instanceof Error ? message.message : "The local password request failed.";
const field = (data: FormData, name: string) => String(data.get(name) ?? "");
const isLocal = () => typeof window !== "undefined" && ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);

function readFragment() {
  if (!isLocal()) return null;
  const params = new URLSearchParams(window.location.hash.slice(1));
  const token = params.get("fixture-password");
  const purpose = params.get("purpose");
  return token && /^(REGISTER|RECOVER)$/.test(purpose || "") ? { token, purpose } : null;
}

type Mode = "LOGIN" | "REGISTER" | "RECOVER" | "FINISH_REGISTER" | "FINISH_RECOVER";
type LocalSession = { accessToken: string; user: { role: string } };

function PasswordField({ name = "password", label = "Password", existing = false }: { name?: string; label?: string; existing?: boolean }) {
  return <label>{label}<input type="password" name={name} autoComplete={existing ? "current-password" : "new-password"}
    minLength={existing ? 1 : localPasswordMinimum} maxLength={localPasswordMaximum} required /></label>;
}

export function LocalPasswordLogin({ onSignedIn }: { onSignedIn?: (session: LocalSession) => void }) {
  const [enabled, setEnabled] = useState(false);
  const [source, setSource] = useState<ReturnType<typeof readFragment>>(null);
  const [mode, setMode] = useState<Mode>("LOGIN");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!import.meta.env.DEV || !isLocal()) return;
    let active = true;
    void commerceApi<{ password?: { enabled: boolean } }>("/api/v1/auth/providers")
      .then(result => { if (active) setEnabled(Boolean(result.password?.enabled)); }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const pending = readFragment();
    if (!pending) return;
    setSource(pending);
    setMode(pending.purpose === "REGISTER" ? "FINISH_REGISTER" : "FINISH_RECOVER");
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  }, []);
  function choose(value: Mode) {
    setError(""); setNotice(""); setMode(value);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget, data = new FormData(form);
    setBusy(true); setError(""); setNotice("");
    try {
      if (mode === "LOGIN") {
        const result = await post<LocalSession>(`${localPasswordPath}/login`, { email: field(data, "email"), password: field(data, "password") });
        if (onSignedIn) onSignedIn(result);
        else { saveAccessToken(result.accessToken); window.location.assign(result.user.role === "CUSTOMER" ? "/account" : "/admin"); }
        return;
      }
      const confirmed = data.has("confirmed");
      if (mode === "REGISTER" || mode === "RECOVER") {
        await post(`${localPasswordPath}/${mode === "REGISTER" ? "register" : "recovery"}/request`, { email: field(data, "email"), confirmed });
        setNotice("Request saved. Ask the local store owner to open the fixture outbox for the test link.");
      } else if (source) {
        await post(`${localPasswordPath}/${mode === "FINISH_REGISTER" ? "register" : "recovery"}/confirm`, {
          token: source.token, password: field(data, "password"), confirmed,
          ...(mode === "FINISH_REGISTER" && { displayName: field(data, "name") }),
        });
        setMode("LOGIN");
        setNotice(mode === "FINISH_REGISTER" ? "Fixture account created. Sign in with your new password." : "Local password reset. Sign in again to continue.");
      }
      form.reset();
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }
  if (!enabled) return null;
  const finishing = mode === "FINISH_REGISTER" || mode === "FINISH_RECOVER";
  return <details open={source ? true : undefined} className="panel admin-commerce-evidence">
    <summary>Local test email and password</summary>
    <p>Use a synthetic @{localPasswordFixtureDomain} account. The store owner opens registration and recovery links from the local fixture outbox.</p>
    <div className="pos-actions">
      <button type="button" className="secondary" disabled={busy || mode === "LOGIN"} onClick={() => choose("LOGIN")}>Sign in</button>
      <button type="button" className="secondary" disabled={busy || mode === "REGISTER"} onClick={() => choose("REGISTER")}>Register</button>
      <button type="button" className="secondary" disabled={busy || mode === "RECOVER"} onClick={() => choose("RECOVER")}>Reset password</button>
    </div>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    <form key={mode} onSubmit={submit}>
      {!finishing && <label>Email<input type="email" autoComplete="username" name="email" maxLength={254} required /></label>}
      {mode === "FINISH_REGISTER" && <label>Name<input name="name" autoComplete="name" minLength={2} maxLength={80} required /></label>}
      {(mode === "LOGIN" || finishing) && <PasswordField existing={mode === "LOGIN"} />}
      {mode !== "LOGIN" && <label><input type="checkbox" name="confirmed" required /> Confirm this local fixture operation</label>}
      <button className="primary" disabled={busy}>
        {busy ? "Working…" : mode === "LOGIN" ? "Sign in with test password" : mode === "REGISTER" ? "Request registration link"
          : mode === "RECOVER" ? "Request recovery link" : mode === "FINISH_REGISTER" ? "Create test account" : "Save new password"}
      </button>
    </form>
  </details>;
}

export function LocalPasswordAccount() {
  const [status, setStatus] = useState<LocalPasswordStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!import.meta.env.DEV || !isLocal()) return;
    let active = true;
    void commerceApi<LocalPasswordStatus>(localPasswordPath).then(data => { if (active) setStatus(data); })
      .catch(reason => { if (active && !(reason instanceof CommerceApiError && reason.status === 404)) setError(errorMessage(reason)); });
    return () => { active = false; };
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget, data = new FormData(form);
    setBusy(true); setError("");
    try {
      const confirmed = data.has("confirmed");
      if (status?.enrolled) {
        await post(`${localPasswordPath}/change`, { currentPassword: field(data, "current"), newPassword: field(data, "password"), confirmed });
        clearAccessToken();
        window.location.assign("/login");
      } else {
        await post(`${localPasswordPath}/enroll`, { password: field(data, "password"), confirmed });
        setStatus({ enabled: true, enrolled: true, canEnroll: false });
        toast.success("Local fixture password added");
      }
      form.reset();
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }
  if (!status?.enabled && !error) return null;
  return <section className="panel admin-commerce-evidence" aria-label="Local fixture password">
    <h2>Local fixture password</h2>
    {error && <p role="alert">{error}</p>}
    {status?.enabled && (status.enrolled || status.canEnroll ? <form onSubmit={submit}>
      {status.enrolled && <PasswordField name="current" label="Current password" existing />}
      <PasswordField label={status.enrolled ? "New password" : "Choose a password"} />
      <label><input type="checkbox" name="confirmed" required /> Confirm this local fixture operation</label>
      <button className="secondary" disabled={busy}>{status.enrolled ? "Change password and sign out other devices" : "Add local password"}</button>
    </form> : <p>Sign in again with Google before adding a local password. Staff also need an enrolled passkey.</p>)}
  </section>;
}

export function LocalPasswordOutbox() {
  const [items, setItems] = useState<LocalPasswordDelivery[]>([]);
  const [open, setOpen] = useState(false);
  const [available, setAvailable] = useState(false);
  const [issue, setIssue] = useState("");
  const [link, setLink] = useState<{ id: string; url: string }>();
  const [busy, setBusy] = useState(false);
  async function reload() { setItems(await commerceApi<LocalPasswordDelivery[]>(localPasswordOwnerPath)); }
  useEffect(() => {
    if (!isLocal() || !import.meta.env.DEV) return;
    let active = true;
    void commerceApi<{ password?: { enabled: boolean } }>("/api/v1/auth/providers")
      .then(result => { if (active) setAvailable(Boolean(result.password?.enabled)); }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!open) return;
    let active = true;
    void commerceApi<LocalPasswordDelivery[]>(localPasswordOwnerPath)
      .then(data => { if (active) { setItems(data); setIssue(""); } })
      .catch(reason => { if (active) setIssue(errorMessage(reason)); });
    return () => { active = false; };
  }, [open]);
  async function act(id: string, operation: "reveal" | "revoke") {
    setBusy(true); setIssue(""); setLink(undefined);
    try {
      if (operation === "reveal") {
        const payload = await post<LocalPasswordLink>(`${localPasswordOwnerPath}/reveal`, { id, confirmed: true });
        const fragment = new URLSearchParams({ "fixture-password": payload.token, purpose: payload.purpose });
        setLink({ id, url: `${window.location.origin}/login#${fragment}` });
      } else await post(`${localPasswordOwnerPath}/revoke`, { id, confirmed: true });
      await reload();
    } catch (reason) { setIssue(errorMessage(reason)); }
    finally { setBusy(false); }
  }
  if (!available) return null;
  return <details className="panel admin-commerce-evidence" onToggle={event => {
    const visible = event.currentTarget.open;
    setOpen(visible);
    if (!visible) setLink(undefined);
  }}>
    <summary>Local password fixture outbox</summary>
    <p>Open a synthetic registration or recovery link. Each link is shown once and expires after 20 minutes.</p>
    {issue && <p role="alert">{issue}</p>}
    {open && !items.length && !issue && <p>No active fixture links.</p>}
    {items.length > 0 && <ul>{items.map(item => <li key={item.id}>
      <strong>{item.email}</strong> · {item.purpose === "REGISTER" ? "Registration" : "Recovery"} · expires {new Date(item.expiresAt).toLocaleTimeString()}
      <div className="pos-actions">
        <button className="secondary" type="button" onClick={() => void act(item.id, "reveal")} disabled={busy || item.revealed}>Reveal fixture link</button>
        <button className="secondary" type="button" onClick={() => void act(item.id, "revoke")} disabled={busy}>Revoke link</button>
        {link?.id === item.id && <a href={link.url} target="_blank" rel="noreferrer">Open one-time fixture link</a>}
      </div>
    </li>)}</ul>}
  </details>;
}
