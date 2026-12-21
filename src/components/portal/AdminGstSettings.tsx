import { useEffect, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { commerceApi } from "@/lib/commerce-api";
import { notifyStoreCatalogChanged } from "@/lib/store-products";
import { publishStorefrontConfig, type StorefrontConfig } from "@/lib/storefront-config";
import "./gst-settings.css";
import { gstStates, type GstPolicy } from "../../../commerce-api/src/gst-contract";

type PolicyRecord = { policy: GstPolicy; revision: number };
type Customer = { id: string; name: string; email: string };
type Exemption = { userId: string; enabled: boolean; reference: string; expiresOn: string };

const errorText = (error: unknown) => error instanceof Error ? error.message : "The request could not be completed.";

export function AdminGstSettings({ editable, customerAccess, customerEdit }: { editable: boolean; customerAccess: boolean; customerEdit: boolean }) {
  const [record, setRecord] = useState<PolicyRecord>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setError("");
    void commerceApi<PolicyRecord>("/api/v1/admin/gst", { signal: abort.signal }).then(value => {
      if (!abort.signal.aborted) setRecord(value);
    }).catch(reason => { if (!abort.signal.aborted) setError(errorText(reason)); });
    return () => abort.abort();
  }, [reload]);

  const patch = (update: Partial<GstPolicy>) => setRecord(current => current && { ...current, policy: { ...current.policy, ...update } });

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!record) return;
    setPending(true);
    setError("");
    try {
      setRecord(await commerceApi<PolicyRecord>("/api/v1/admin/gst", { method: "PUT", body: JSON.stringify(record) }));
      toast.success("GST settings saved");
      notifyStoreCatalogChanged();
      try { publishStorefrontConfig(await commerceApi<StorefrontConfig>("/api/v1/storefront/config")); } catch { /* The provider refreshes storefront configuration after reconnecting. */ }
    } catch (reason) { setError(errorText(reason)); }
    finally { setPending(false); }
  }

  return <section className="panel gst-settings">
    <h2>India GST and numbering</h2>
    <p>Save your legal firm name, registered address and GSTIN in <Link to="/admin/$section" params={{ section: "invoicing" }} search={{}}>Seller details</Link> before enabling GST.</p>
    {error && <p role="alert">{error} <button className="secondary" type="button" onClick={() => setReload(attempt => attempt + 1)}>Reload settings</button></p>}
    {record ? <form onSubmit={save}>
      <fieldset disabled={pending || !editable}>
        <label className="gst-check"><input type="checkbox" checked={record.policy.enabled} onChange={event => patch({ enabled: event.target.checked })} /> Calculate India GST</label>
        <div className="form-grid">
          <label>Seller registration state<select value={record.policy.origin} onChange={event => patch({ origin: event.target.value as GstPolicy["origin"] })}>
            {Object.entries(gstStates).map(([code, name]) => <option key={code} value={code}>{name} ({code})</option>)}
          </select></label>
          <label>Listed product prices<select value={record.policy.pricing} onChange={event => patch({ pricing: event.target.value as GstPolicy["pricing"] })}>
            <option value="EXCLUSIVE">Exclude GST</option><option value="INCLUSIVE">Include GST</option>
          </select></label>
          <label>GST on delivery (%)<input required type="number" min="0" max="100" step="0.01" value={record.policy.shippingRate} onChange={event => patch({ shippingRate: Number(event.target.value) })} /></label>
          <label>GST on COD fee (%)<input required type="number" min="0" max="100" step="0.01" value={record.policy.codRate} onChange={event => patch({ codRate: Number(event.target.value) })} /></label>
          {([["invoicePrefix", "Invoice prefix"], ["creditPrefix", "Credit note prefix"], ["orderPrefix", "Order prefix"]] as const).map(([key, label]) =>
            <label key={key}>{label}<input required pattern="[A-Z0-9]{1,3}" maxLength={3} value={record.policy[key]} onChange={event => patch({ [key]: event.target.value.toUpperCase() })} /></label>)}
        </div>
        <details className="gst-hsn-rules">
          <summary>HSN tax categories{record.policy.categoryRules.length > 0 ? ` (${record.policy.categoryRules.length})` : ""}</summary>
          <p>The most specific HSN prefix takes priority. Products without a matching rule use their catalog rate.</p>
        {record.policy.categoryRules.map((rule, index) => {
          const updateRule = (change: Partial<typeof rule>) => patch({ categoryRules: record.policy.categoryRules.map((entry, at) => at === index ? { ...entry, ...change } : entry) });
          return <div className="form-grid" key={index}>
            <label>HSN prefix<input required inputMode="numeric" pattern="[0-9]{2,8}" value={rule.hsn} maxLength={8} onChange={event => updateRule({ hsn: event.target.value })} /></label>
            <label>Category name<input required maxLength={80} value={rule.label} onChange={event => updateRule({ label: event.target.value })} /></label>
            <label>GST rate (%)<input required type="number" min="0" max="100" step="0.01" value={rule.rate} onChange={event => updateRule({ rate: Number(event.target.value) })} /></label>
            <button className="secondary" type="button" onClick={() => patch({ categoryRules: record.policy.categoryRules.filter((_, at) => at !== index) })}>Remove rule</button>
          </div>;
        })}
        <button className="secondary" type="button" disabled={record.policy.categoryRules.length >= 40} onClick={() => patch({ categoryRules: [...record.policy.categoryRules, { hsn: "", label: "", rate: 0 }] })}>Add HSN rule</button>
        </details>
      </fieldset>
      {editable && <button className="primary" type="submit" disabled={pending}>{pending ? "Saving…" : "Save GST settings"}</button>}
    </form> : !error && <p role="status">Loading GST settings…</p>}
    {customerAccess && <GstCustomerExemption editable={customerEdit} />}
  </section>;
}

function GstCustomerExemption({ editable }: { editable: boolean }) {
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<Customer[]>([]);
  const [form, setForm] = useState<Exemption>();
  const [error, setError] = useState("");
  const [searched, setSearched] = useState(false);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await action(); }
    catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  }

  async function search(event: FormEvent) {
    event.preventDefault();
    setForm(undefined);
    setSearched(false);
    await run(async () => {
      const { items } = await commerceApi<{ items: Customer[] }>(`/api/v1/admin/customers?search=${encodeURIComponent(query.trim())}&status=ACTIVE&limit=20`);
      setMatches(items);
      setSearched(true);
    });
  }

  async function select(userId: string) {
    setForm(undefined);
    if (!userId) return;
    await run(async () => setForm(await commerceApi<Exemption | null>(`/api/v1/admin/gst/exemption/${userId}`) ??
      { userId, enabled: false, reference: "", expiresOn: "" }));
  }

  return <details className="gst-customer-exemptions">
    <summary>Customer GST exemptions</summary>
    <p>Record a verified exemption for a customer’s merchandise with an approval reference and expiration date.</p>
    <form onSubmit={search}>
      <label>Customer name or email<input required minLength={2} maxLength={200} value={query} onChange={event => setQuery(event.target.value)} /></label>
      <button className="secondary" disabled={busy} type="submit">Find customer</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {searched && matches.length === 0 && <p>No active customers found.</p>}
    {!!matches.length && <label>Customer<select defaultValue="" disabled={busy} onChange={event => void select(event.target.value)}>
      <option value="">Select a customer</option>
      {matches.map(customer => <option key={customer.id} value={customer.id}>{customer.name} ({customer.email})</option>)}
    </select></label>}
    {form && <form onSubmit={event => { event.preventDefault(); void run(async () => {
      setForm(await commerceApi<Exemption>("/api/v1/admin/gst/exemption", { method: "PUT", body: JSON.stringify(form) }));
      toast.success("Customer exemption saved");
    }); }}>
      <fieldset disabled={!editable || busy}>
        <label className="gst-check"><input type="checkbox" checked={form.enabled} onChange={event => setForm({ ...form, enabled: event.target.checked })} /> Exemption active</label>
        <label>Approval reference<input required minLength={3} maxLength={100} value={form.reference} onChange={event => setForm({ ...form, reference: event.target.value })} /></label>
        <label>Expires on (India time)<input required type="date" value={form.expiresOn} onChange={event => setForm({ ...form, expiresOn: event.target.value })} /></label>
      </fieldset>
      {editable && <button className="primary" type="submit" disabled={busy}>Save exemption</button>}
    </form>}
  </details>;
}
