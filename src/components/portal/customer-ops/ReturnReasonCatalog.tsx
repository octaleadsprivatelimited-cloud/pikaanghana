import { useId, useState, type FormEvent } from "react";
import { ListChecks, Plus } from "lucide-react";
import { commerceApi } from "@/lib/commerce-api";
import type { ReturnReasonCatalog as Catalog, ReturnReasonOption } from "../../../../commerce-api/src/return-reason-contract";
import "../admin-commerce-report.css";
import "./return-reason-catalog.css";

const endpoint = "/api/v1/admin/returns/reason-catalog";
const maxReasons = 30;
type DraftReason = ReturnReasonOption & { saved: boolean };
const editableRows = (catalog: Catalog): DraftReason[] => catalog.reasons.map(reason => ({ ...reason, saved: true }));

export function ReturnReasonCatalog({ canEdit }: { canEdit: boolean }) {
  const title = useId();
  const [catalog, setCatalog] = useState<Catalog>();
  const [rows, setRows] = useState<DraftReason[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function load() {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await commerceApi<Catalog>(endpoint);
      setCatalog(result);
      setRows(editableRows(result));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Return reasons could not be loaded.");
    } finally { setBusy(false); }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!catalog || busy || !canEdit) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const reasons = rows.map(({ code, label, enabled }) => ({ code, label, enabled }));
      const result = await commerceApi<Catalog>(endpoint, { method: "PUT", body: JSON.stringify({ revision: catalog.revision, reasons }) });
      setCatalog(result);
      setRows(editableRows(result));
      setNotice("Return reasons saved.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Return reasons could not be saved.");
    } finally { setBusy(false); }
  }

  function update(index: number, patch: Partial<ReturnReasonOption>) {
    setRows(current => current.map((reason, i) => i === index ? { ...reason, ...patch } : reason));
    setError("");
    setNotice("");
  }

  return <section className="panel admin-commerce-report" aria-labelledby={title}>
    <details onToggle={event => { if (event.currentTarget.open && !catalog) void load(); }}>
      <summary id={title}><ListChecks aria-hidden="true" /> Return reasons</summary>
      <div className="admin-commerce-report-body" aria-busy={busy}>
        <p>Enabled reasons appear on new staff and customer requests. Past requests keep the wording they were submitted with.</p>
        {busy && !catalog && <p role="status">Loading reasons…</p>}
        {catalog && <form onSubmit={event => void save(event)}>
          <fieldset className="return-reason-catalog-rows" disabled={busy || !canEdit}>
            <legend>Reason options</legend>
            {rows.map((row, index) => <div className="return-reason-catalog-row" key={index}>
              <label>Code<input value={row.code} onChange={event => update(index, { code: event.target.value.toUpperCase() })} required pattern="[A-Z][A-Z0-9_]{1,47}" maxLength={48} readOnly={row.saved} /></label>
              <label>Label<input value={row.label} onChange={event => update(index, { label: event.target.value })} required minLength={3} maxLength={90} /></label>
              <label className="return-reason-catalog-toggle"><input type="checkbox" checked={row.enabled} onChange={event => update(index, { enabled: event.target.checked })} /> Enabled</label>
              {canEdit && !row.saved && <button className="secondary" type="button" onClick={() => setRows(current => current.filter((_, i) => i !== index))}>Remove new reason</button>}
            </div>)}
          </fieldset>
          {canEdit && <div className="admin-commerce-report-actions">
            <button className="secondary" type="button" disabled={busy || rows.length >= maxReasons} onClick={() => setRows(current => [...current, { code: "", label: "", enabled: true, saved: false }])}><Plus aria-hidden="true" /> Add reason</button>
            <button className="primary" type="submit" disabled={busy || !rows.some(reason => reason.enabled)}>Save return reasons</button>
          </div>}
        </form>}
        {error && <p role="alert" className="admin-commerce-report-error">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        <button className="secondary" type="button" disabled={busy} onClick={() => void load()}>Reload reasons</button>
      </div>
    </details>
  </section>;
}
