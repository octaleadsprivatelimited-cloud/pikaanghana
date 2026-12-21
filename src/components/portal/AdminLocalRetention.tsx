import { useEffect, useState, type FormEvent } from "react";
import { commerceApi, CommerceApiError } from "@/lib/commerce-api";

const path = "/api/v1/admin/local-retention";
type Policy = { enabled: boolean; revision: number; analyticsDays: number; sessionDays: number; previewDays: number };
type Status = { config: Policy; eligible: Record<string, number> };

export function AdminLocalRetention() {
  const [data, setData] = useState<Status>();
  const [draft, setDraft] = useState<Policy>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const abort = new AbortController();
    void commerceApi<Status>(path, { signal: abort.signal }).then(value => {
      if (!abort.signal.aborted) { setData(value); setDraft(value.config); }
    }).catch(reason => {
      if (!abort.signal.aborted && !(reason instanceof CommerceApiError && reason.status === 404))
        setError(reason instanceof Error ? reason.message : "Unable to load local retention.");
    });
    return () => abort.abort();
  }, []);
  if ((!data || !draft) && !error) return null;

  async function run(action: () => Promise<void>) {
    setBusy(true); setError(""); setNotice("");
    try { await action(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "The retention action failed."); }
    finally { setBusy(false); }
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      if (!draft) return;
      const saved = await commerceApi<Status>(path, { method: "PUT", body: JSON.stringify(draft) });
      setData(saved); setDraft(saved.config); setConfirm(false); setNotice("Retention policy saved.");
    });
  }
  return <details className="panel admin-commerce-evidence">
    <summary>Local data retention</summary>
    <p>The local policy removes aged analytics, expired sessions and guest bags, and old notification previews. Orders, invoices, refunds and audit records are preserved.</p>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {draft && data && <>
      <form onSubmit={save}>
        <fieldset disabled={busy}>
          <label><input type="checkbox" checked={draft.enabled} onChange={event => setDraft({ ...draft, enabled: event.target.checked })} /> Enable local retention</label>
          <label>Keep analytics for days <input type="number" min={30} max={365} required value={draft.analyticsDays}
            onChange={event => setDraft({ ...draft, analyticsDays: event.target.valueAsNumber })} /></label>
          <label>Keep expired sessions and guest bags for days <input type="number" min={7} max={90} required value={draft.sessionDays}
            onChange={event => setDraft({ ...draft, sessionDays: event.target.valueAsNumber })} /></label>
          <label>Keep notification previews for days <input type="number" min={7} max={90} required value={draft.previewDays}
            onChange={event => setDraft({ ...draft, previewDays: event.target.valueAsNumber })} /></label>
          <button type="submit" className="secondary">Save retention settings</button>
        </fieldset>
      </form>
      <ul aria-label="Records eligible for cleanup">{Object.entries(data.eligible).map(([name, count]) => <li key={name}>{name} · {count}</li>)}</ul>
      {data.config.enabled && <>
        <label><input type="checkbox" checked={confirm} onChange={event => setConfirm(event.target.checked)} /> Delete eligible test records</label>
        <button type="button" className="secondary" disabled={busy || !confirm} onClick={() => void run(async () => {
          await commerceApi(path + "/run", { method: "POST", body: JSON.stringify({ confirm: true, revision: data.config.revision }) });
          const status = await commerceApi<Status>(path);
          setData(status); setConfirm(false); setNotice("Retention run completed.");
        })}>Run local retention</button>
      </>}
    </>}
  </details>;
}
