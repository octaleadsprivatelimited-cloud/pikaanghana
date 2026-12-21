import { useState, type ChangeEvent } from "react";
import { toast } from "sonner";
import { commerceApi, saveCommerceDownload } from "@/lib/commerce-api";
import { staffCsvMaxBytes, staffCsvMaxRows, staffCsvPath, type StaffImportPreview, type StaffImportResult } from "../../../commerce-api/src/local-staff-contract";

const message = (failure: unknown) => failure instanceof Error ? failure.message : "The staff import could not be completed.";

export function AdminStaffImport({ onComplete }: { onComplete: () => Promise<void> }) {
  const [source, setSource] = useState("");
  const [preview, setPreview] = useState<StaffImportPreview>();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function select(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    setSource(""); setPreview(undefined); setConfirmed(false); setError("");
    if (!file) return;
    if (file.size > staffCsvMaxBytes) { setError("Choose a CSV under 80 KB."); return; }
    setBusy(true);
    try { setSource(await file.text()); }
    catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }
  async function runPreview() {
    setBusy(true); setPreview(undefined); setConfirmed(false); setError("");
    try {
      setPreview(await commerceApi<StaffImportPreview>(`${staffCsvPath}/preview`, {
        method: "POST", body: JSON.stringify({ csv: source }),
      }));
    } catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }
  async function apply() {
    if (!preview?.previewId || !confirmed) return;
    setBusy(true); setError("");
    try {
      const result = await commerceApi<StaffImportResult>(`${staffCsvPath}/apply`, {
        method: "POST", body: JSON.stringify({ csv: source, previewId: preview.previewId, confirmed: true }),
      });
      toast.success(`${result.count} staff invitation${result.count === 1 ? "" : "s"} saved`);
      setPreview(undefined); setConfirmed(false); setSource("");
      await onComplete();
    } catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }
  return <details>
    <summary>Import staff invitations</summary>
    <p>Preview up to {staffCsvMaxRows} staff invitations. Use an exact role name or <code>custom:</code> followed by the role ID. Use UTC timestamps for optional expiry and separate network ranges with semicolons. Enter true to require passkey enrollment before staff access.</p>
    <button className="secondary" type="button" onClick={() => void saveCommerceDownload(`${staffCsvPath}/template.csv`, "pikaanghana-staff-invitations.csv")
      .catch(failure => setError(message(failure)))}>Download invitation template</button>
    <form onSubmit={event => { event.preventDefault(); void runPreview(); }}>
      <label>Staff CSV<input type="file" accept=".csv,text/csv" onChange={event => void select(event)} disabled={busy} /></label>
      <button className="secondary" disabled={!source || busy}>Preview invitations</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {preview && <section aria-live="polite">
      {preview.issues.length ? <ul aria-label="Import validation issues">{preview.issues.map((issue, index) =>
        <li key={`${issue.row}-${index}`}>Row {issue.row} · {issue.message}</li>)}</ul>
        : <p>{preview.rows.length} ready to invite. Preview expires {preview.validUntil && new Date(preview.validUntil).toLocaleTimeString()}.</p>}
      {preview.rows.length > 0 && <ul aria-label="Invitation preview">{preview.rows.map(row => <li key={row.number}>
        <strong>{row.displayName}</strong> · {row.email} · {row.role}
        {row.expiresAt && ` · Expires ${new Date(row.expiresAt).toLocaleString()}`}
        {row.restrictedNetwork && " · Network restricted"}{row.requirePasskey && " · Passkey required"}
      </li>)}</ul>}
      {preview.previewId && <form onSubmit={event => { event.preventDefault(); void apply(); }}>
        <label><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} required /> Create these invitations in the local staff directory</label>
        <button className="primary" disabled={!confirmed || busy}>Apply previewed invitations</button>
      </form>}
    </section>}
  </details>;
}
