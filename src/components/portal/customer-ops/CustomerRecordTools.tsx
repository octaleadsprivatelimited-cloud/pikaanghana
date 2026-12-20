import { useState, type FormEvent } from "react";
import { commerceApi, commerceDownload } from "@/lib/commerce-api";
import { toast } from "sonner";
import type { CustomerGroupFilters, CustomerGroups } from "./types";

const errorMessage = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;
const customerPath = "/api/v1/admin/customers";
const groupPath = "/api/v1/admin/customer-groups";
type Preview = { createCount: number; updateCount: number; issues: { row: number; message: string }[]; previewToken: string | null };

async function downloadCustomers(template: boolean) {
  const blob = await commerceDownload(`${customerPath}/csv?template=${template}`);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = template ? "pikaanghana-customer-template.csv" : "pikaanghana-customers.csv";
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function CustomerRecordTools({ onCreated, onChanged, groups, groupFilters, onGroupLoad, onGroupsChanged }: {
  onCreated: (id: string) => void;
  onChanged: () => void;
  groups: CustomerGroups;
  groupFilters: CustomerGroupFilters;
  onGroupLoad: (filters: CustomerGroupFilters) => void;
  onGroupsChanged: () => void;
}) {
  const [busy, setBusy] = useState("");
  const [csv, setCsv] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  async function run(key: string, action: () => Promise<void>) {
    setBusy(key);
    setError("");
    try { await action(); } catch (reason) { setError(errorMessage(reason, "Customer records could not be updated.")); }
    finally { setBusy(""); }
  }
  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    void run("create", async () => {
      const customer = await commerceApi<{ id: string }>(customerPath, {
        method: "POST", body: JSON.stringify({ name: values.get("name"), email: values.get("email"), contactMobile: values.get("phone") || null }),
      });
      form.reset();
      onCreated(customer.id);
      toast.success("Customer added");
    });
  }
  function saveGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = new FormData(form).get("name");
    void run("group", async () => {
      await commerceApi(groupPath, { method: "POST", body: JSON.stringify({ name, filters: groupFilters }) });
      form.reset();
      onGroupsChanged();
      toast.success("Customer group saved");
    });
  }
  async function chooseFile(file?: File) {
    setPreview(null);
    setCsv("");
    if (!file) return;
    await run("file", async () => {
      if (file.size > 100 * 1024) throw new Error("Choose a CSV file up to 100 KB.");
      setCsv(await file.text());
    });
  }
  function previewImport(apply = false) {
    void run("csv", async () => {
      const token = apply ? preview?.previewToken : undefined;
      if (apply) setPreview(null);
      const result = await commerceApi<Preview>(`${customerPath}/csv/import`, { method: "POST", body: JSON.stringify({ csv, previewToken: token }) });
      if (apply) { setCsv(""); onChanged(); toast.success("Customer CSV imported"); }
      else setPreview(result);
    });
  }
  return <section className="panel ops-detail-stack" aria-label="Customer administration tools">
    <details>
      <summary>Add a customer</summary>
      <form className="ops-form-grid" onSubmit={create}>
        <label>Name<input name="name" minLength={2} maxLength={100} required /></label>
        <label>Email<input name="email" type="email" maxLength={254} required /></label>
        <label>Delivery phone<input name="phone" type="tel" maxLength={16} /></label>
        <button className="secondary" disabled={Boolean(busy)}>Add customer</button>
      </form>
    </details>
    <details>
      <summary>Saved customer groups</summary>
      <p>Save the search and filters currently applied to the customer list.</p>
      <form className="ops-form-grid" onSubmit={saveGroup}>
        <label>Group name<input name="name" minLength={2} maxLength={80} required /></label>
        <button className="secondary" disabled={Boolean(busy) || !Object.values(groupFilters).some(Boolean)}>Save group</button>
      </form>
      <ul>{groups.map(group => <li key={group.id}>
        <button type="button" className="secondary" onClick={() => onGroupLoad(group.filters)}>{group.name}</button>
        <button type="button" onClick={() => {
          if (!window.confirm(`Remove the saved group “${group.name}”?`)) return;
          void run("remove", async () => { await commerceApi(`${groupPath}/${group.id}`, { method: "DELETE" }); onGroupsChanged(); });
        }} disabled={Boolean(busy)} aria-label={`Remove ${group.name}`}>Remove</button>
      </li>)}</ul>
    </details>
    <details>
      <summary>Import or export customers</summary>
      <p>CSV import updates records by email. Consent and sign-in details stay in their own workflows.</p>
      <button type="button" className="secondary" disabled={Boolean(busy)} onClick={() => void run("template", () => downloadCustomers(true))}>Download template</button>
      <button type="button" className="secondary" disabled={Boolean(busy)} onClick={() => void run("export", () => downloadCustomers(false))}>Export customers</button>
      <label>Customer CSV<input type="file" accept=".csv,text/csv" disabled={Boolean(busy)} onChange={event => { void chooseFile(event.target.files?.[0]); event.target.value = ""; }} /></label>
      <button type="button" className="secondary" disabled={!csv || Boolean(busy)} onClick={() => previewImport()}>Preview import</button>
      {preview && <div aria-live="polite">
        <p>{preview.createCount} new, {preview.updateCount} updates.</p>
        {preview.issues.length > 0 && <ul>{preview.issues.map(issue => <li key={issue.row}>Row {issue.row} — {issue.message}</li>)}</ul>}
        <button type="button" className="primary" disabled={Boolean(busy) || !preview.previewToken} onClick={() => previewImport(true)}>Apply import</button>
      </div>}
    </details>
    {busy && <p role="status">Working…</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}

export function ResolveCustomerRecord({ id, email, onResolved }: { id: string; email: string; onResolved: () => void }) {
  const [operation, setOperation] = useState("delete");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <details className="ops-detail-card">
    <summary>Remove or merge an unclaimed record</summary>
    <p>Use this for a manually entered record that has no identity, order or account activity.</p>
    <form className="ops-form-grid" onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      if (!window.confirm(operation === "merge" ? "Merge this unclaimed record into the selected customer?" : "Permanently remove this unclaimed record?")) return;
      setBusy(true);
      setError("");
      const base = `${customerPath}/${encodeURIComponent(id)}`;
      const confirmationEmail = data.get("confirm");
      const request = operation === "merge"
        ? { url: `${base}/merge`, method: "POST", body: { confirmationEmail, targetEmail: data.get("target") } }
        : { url: base, method: "DELETE", body: { confirmationEmail } };
      commerceApi(request.url, { method: request.method, body: JSON.stringify(request.body) }).then(() => { toast.success("Customer records updated"); onResolved(); })
        .catch(reason => setError(errorMessage(reason, "Customer records could not be updated."))).finally(() => setBusy(false));
    }}>
      <label>Action<select value={operation} onChange={event => setOperation(event.target.value)}><option value="delete">Remove record</option><option value="merge">Merge into another customer</option></select></label>
      {operation === "merge" && <label>Destination email<input name="target" type="email" required /></label>}
      <label>Confirm source email ({email})<input name="confirm" type="email" required /></label>
      <button type="submit" className="secondary danger" disabled={busy}>{operation === "merge" ? "Merge duplicate" : "Remove record"}</button>
      {error && <p role="alert">{error}</p>}
    </form>
  </details>;
}
