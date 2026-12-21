import { useEffect, useState, type FormEvent } from "react";
import { commerceApi } from "@/lib/commerce-api";
import { money } from "@/data/commerce";
import type { PosDashboard } from "../../../commerce-api/src/local-pos-contract";
import "./trade-workspace.css";

const endpoint = "/api/v1/admin/pos/merchandise";
type MerchandiseRule = { enabled: boolean; priceMinor: number | null; stockFloor: number; revision: number };
type Merchandise = { variantId: string; sku: string; name: string; title: string; retailMinor: number; physical: number; active: boolean; policy: MerchandiseRule | null };
type Response = { site: { id: string; label: string; kind: string }; items: Merchandise[] };
const reasonText = (reason: unknown) => reason instanceof Error ? reason.message : "Merchandise policy is unavailable.";

function MerchandiseForm({ item, busy, canEdit, save }: { item: Merchandise; busy: boolean; canEdit: boolean;
  save: (data: Omit<MerchandiseRule, "revision"> & { reset?: boolean }) => void }) {
  const policy = item.policy;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const price = String(data.get("price") ?? "").trim();
    save({ enabled: data.has("enabled"), priceMinor: price ? Math.round(Number(price) * 100) : null, stockFloor: Number(data.get("floor")) });
  };
  return <details className="trade-block">
    <summary>{item.name}{item.sku ? ` · ${item.title} · ${item.sku}` : ""}{policy?.enabled === false ? " · Hidden at this POS site" : ""}</summary>
    <p>Online retail price {money(item.retailMinor / 100)} · Unreserved stock at this site {item.physical} · Available to this POS {policy?.enabled === false ? 0 : Math.max(0, item.physical - (policy?.stockFloor ?? 0))}</p>
    {canEdit && <>
      {item.active && <form className="trade-form" onSubmit={submit}>
        <label><input type="checkbox" name="enabled" defaultChecked={policy?.enabled ?? true} /> Available at this register location</label>
        <label>POS unit price in ₹<input type="number" name="price" min="0.01" max="1000000" step="0.01" defaultValue={policy?.priceMinor ? policy.priceMinor / 100 : ""} placeholder="Use online price" /></label>
        <label>Minimum units to leave unsold at this site<input name="floor" type="number" min="0" max="100000" defaultValue={policy?.stockFloor ?? 0} required /></label>
        <button type="submit" className="trade-primary" disabled={busy}>Save POS overrides</button>
      </form>}
      {policy && <button type="button" disabled={busy} onClick={() => save({ enabled: true, priceMinor: null, stockFloor: 0, reset: true })}>Reset to default availability, price and stock</button>}
    </>}
  </details>;
}
export function PosMerchandise({ sites, canEdit }: { sites: PosDashboard["sites"]; canEdit: boolean }) {
  const [open, setOpen] = useState(false);
  const [siteId, setSiteId] = useState("");
  const [search, setSearch] = useState("");
  const [data, setData] = useState<Response>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const current = sites.find(site => site.id === siteId)?.id ?? sites[0]?.id;
  const path = current ? `${endpoint}?${new URLSearchParams({ siteId: current, ...(search.length >= 2 ? { q: search } : {}) })}` : "";
  useEffect(() => {
    if (!open || !path) return;
    const controller = new AbortController();
    void commerceApi<Response>(path, { signal: controller.signal }).then(result => { if (!controller.signal.aborted) setData(result); })
      .catch(reason => { if (!controller.signal.aborted) setError(reasonText(reason)); });
    return () => controller.abort();
  }, [open, path]);
  const save = async (item: Merchandise, changes: Omit<MerchandiseRule, "revision"> & { reset?: boolean }) => {
    setBusy(true); setError(""); setNotice("");
    try {
      await commerceApi(endpoint, { method: "POST", body: JSON.stringify({ ...changes, variantId: item.variantId, siteId: current, revision: item.policy?.revision ?? 0 }) });
      setData(await commerceApi<Response>(path));
      setNotice(changes.reset ? "POS overrides reset." : "POS merchandise policy saved.");
    } catch (reason) { setError(reasonText(reason)); }
    finally { setBusy(false); }
  };
  return <details className="pos-panel trade-workspace" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>POS merchandise by location</summary>
    {open && <div className="trade-workspace">
      <p>Choose which items a location can sell, set its prices, and leave a minimum quantity available. The primary location shares online stock and reservations. Other locations use their own stock.</p>
      {!sites.length ? <p>No assigned POS locations.</p> : <form className="trade-form" onSubmit={event => {
        event.preventDefault();
        const query = String(new FormData(event.currentTarget).get("search") ?? "").trim();
        if (query !== search) { setData(undefined); setError(""); setSearch(query); }
      }}>
        <label>Location<select name="site" value={current ?? ""} disabled={busy} onChange={event => { setSiteId(event.target.value); setData(undefined); setError(""); }}>
          {sites.map(site => <option key={site.id} value={site.id}>{site.label}</option>)}
        </select></label>
        <label>Find product, SKU or barcode<input name="search" type="search" minLength={2} maxLength={80} /></label>
        <button disabled={busy} type="submit">Search merchandise</button>
      </form>}
      {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
      {current && !data && !error && <p role="status">Loading merchandise…</p>}
      {data?.items.length === 0 && <p>{search ? "No matching merchandise." : "Search for a product option to add a location override."}</p>}
      {data?.items.map(item => <MerchandiseForm key={`${data.site.id}:${item.variantId}:${item.policy?.revision ?? 0}`} item={item} busy={busy} canEdit={canEdit} save={changes => void save(item, changes)} />)}
    </div>}
  </details>;
}
