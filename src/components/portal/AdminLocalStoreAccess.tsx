import { useEffect, useState, type FormEvent } from "react";
import { commerceApi, CommerceApiError } from "@/lib/commerce-api";

const endpoint = "/api/v1/admin/local-store-access";
const labels = { OPEN: "Open", PASSWORD: "Password protected", MAINTENANCE: "Maintenance", CLOSED: "Closed" } as const;
type Mode = keyof typeof labels;
type State = { mode: Mode; revision: number };

export function AdminLocalStoreAccess() {
  const [saved, setSaved] = useState<State>();
  const [mode, setMode] = useState<Mode>("OPEN");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void commerceApi<State>(endpoint, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) { setSaved(data); setMode(data.mode); }
    }).catch(reason => {
      if (!controller.signal.aborted && !(reason instanceof CommerceApiError && reason.status === 404))
        setError(reason instanceof Error ? reason.message : "Unable to load store access.");
    });
    return () => controller.abort();
  }, []);
  if (!saved && !error) return null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!saved || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const data = await commerceApi<State>(endpoint, { method: "PUT",
        body: JSON.stringify({ mode, revision: saved.revision, ...(mode === "PASSWORD" && password ? { password } : {}) }) });
      setSaved(data); setPassword(""); setNotice(`Store access is now ${labels[data.mode].toLowerCase()}.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to save store access.");
    } finally { setBusy(false); }
  }

  return <section className="panel" aria-label="Local store access">
    <div className="panel-head"><h2>Test storefront access</h2></div>
    {error && <p className="settings-error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {saved && <form className="campaign-form" onSubmit={event => void submit(event)}>
      <fieldset disabled={busy}>
        <label>Store state <select value={mode} onChange={event => { setMode(event.target.value as Mode); setPassword(""); }}>
          {(Object.keys(labels) as Mode[]).map(value => <option key={value} value={value}>{labels[value]}</option>)}
        </select></label>
        {mode === "PASSWORD" && <label>Store password <input type="password" autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)}
          minLength={12} maxLength={100} required={saved.mode !== "PASSWORD"} />{saved.mode === "PASSWORD" && <small>Leave blank to keep the current password.</small>}</label>}
        <button className="primary" disabled={mode === saved.mode && !password}>Save store state</button>
      </fieldset>
    </form>}
  </section>;
}
