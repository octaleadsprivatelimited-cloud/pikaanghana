import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { commerceApi, CommerceApiError } from "@/lib/commerce-api";
import { money } from "@/data/commerce";
import type {
  WarehouseActionInput, WarehousePurchaseDto, WarehouseSiteDto, WarehouseSupplierDto, WarehouseVariantDto, WarehouseWorkspaceDto,
} from "../../../commerce-api/src/warehouse-contract";
import "./admin-commerce-evidence.css";
import "./warehouse-workspace.css";

const path = "/api/v1/admin/warehouse";
type WithoutRequestKey<T> = T extends object ? Omit<T, "requestKey"> : never;
type Command = WithoutRequestKey<WarehouseActionInput>;
type Submit = (command: Command) => Promise<boolean>;
function field(data: FormData, key: string) {
  return String(data.get(key) ?? "");
}
const describe = (variant: WarehouseVariantDto) => `${variant.sku} · ${variant.product.name} · ${variant.title}`;
const display = (value: string) => value.replaceAll("_", " ").toLowerCase();
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Warehouse data could not be saved.";

function VariantPicker({ siteId, value, select }: { siteId: string; value: WarehouseVariantDto | null; select: (next: WarehouseVariantDto | null) => void }) {
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<WarehouseVariantDto[]>([]);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (search.trim().length < 2 || value) return;
    let active = true;
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ siteId, search: search.trim() });
      void commerceApi<WarehouseVariantDto[]>(`${path}/variants?${params}`).then(result => {
        if (active) { setResults(result); setSearched(true); }
      }).catch(reason => { if (active) { setError(errorMessage(reason)); setSearched(true); } });
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [siteId, search, value]);

  return <div className="warehouse-variant-picker">
    {value ? <div className="warehouse-inline"><span>{describe(value)}</span><button className="secondary" type="button" onClick={() => {
      select(null); setSearch(""); setSearched(false); setResults([]); setError("");
    }}>Change item</button></div> : <>
      <label>Find by SKU, barcode or product<input type="search" value={search} onChange={event => {
        setSearch(event.target.value); setSearched(false); setResults([]); setError("");
      }} maxLength={100} /></label>
      {error ? <p role="alert">{error}</p> : searched && !results.length ? <p role="status">No matching active items</p> : null}
      <ul>{results.map(item => <li key={item.id}>
        <button type="button" className="secondary" onClick={() => select(item)}>{describe(item)}</button>
      </li>)}</ul>
    </>}
  </div>;
}

function LocationSetup({ data, busy, submit }: { data: WarehouseWorkspaceDto; busy: boolean; submit: Submit }) {
  const site = data.site;
  return <details className="warehouse-panel"><summary>Locations and staff assignments</summary>
    <form onSubmit={async event => {
      event.preventDefault();
      const form = event.currentTarget, fields = new FormData(form);
      if (await submit({ action: "SITE", kind: field(fields, "kind") as "STORE" | "WAREHOUSE", code: field(fields, "code"), label: field(fields, "name"), address: field(fields, "address") })) form.reset();
    }}>
      <div className="warehouse-grid">
        <label>Location name<input name="name" minLength={2} maxLength={100} required /></label>
        <label>Location code<input name="code" pattern="[A-Za-z0-9_-]{2,24}" required /></label>
        <label>Type<select name="kind"><option value="WAREHOUSE">Warehouse</option><option value="STORE">Store</option></select></label>
        <label>Address<input name="address" minLength={3} maxLength={300} required /></label>
      </div>
      <button className="secondary" disabled={busy}>Add location</button>
    </form>
    {site && <>
      <h3>Assigned staff at {site.label}</h3>
      {data.assignments.length ? <ul>{data.assignments.map(({ user }) => <li key={user.email ?? user.name}>{user.name} · {user.email}</li>)}</ul> : <p>No staff assignments</p>}
      <form onSubmit={async event => {
        event.preventDefault();
        const form = event.currentTarget, fields = new FormData(form);
        if (await submit({ action: "ASSIGN", siteId: site.id, email: field(fields, "email"), active: field(fields, "mode") === "add" })) form.reset();
      }}>
        <div className="warehouse-grid">
          <label>Staff sign-in email<input name="email" type="email" maxLength={254} required /></label>
          <label>Assignment<select name="mode"><option value="add">Grant site access</option><option value="remove">Remove site access</option></select></label>
        </div>
        <button className="secondary" disabled={busy}>Save assignment</button>
      </form>
    </>}
  </details>;
}

function SupplierSetup({ suppliers, busy, submit }: { suppliers: WarehouseSupplierDto[]; busy: boolean; submit: Submit }) {
  const [id, setId] = useState("");
  const current = suppliers.find(supplier => supplier.id === id);
  return <details className="warehouse-panel"><summary>Suppliers</summary>
    <label>Supplier record<select value={id} onChange={event => setId(event.target.value)}>
      <option value="">New supplier</option>{suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.name} · {supplier.code}</option>)}
    </select></label>
    <form key={current ? `${current.id}:${current.revision}` : "new-supplier"} onSubmit={async event => {
      event.preventDefault();
      const form = event.currentTarget, fields = new FormData(form);
      const saved = await submit({ action: "SUPPLIER", supplierId: current?.id, revision: current?.revision,
        code: field(fields, "code"), name: field(fields, "name"), email: field(fields, "email"), phone: field(fields, "phone"), address: field(fields, "address"), active: fields.get("active") === "on" });
      if (saved && !current) form.reset();
    }}>
      <div className="warehouse-grid">
        <label>Supplier name<input name="name" defaultValue={current?.name} minLength={2} maxLength={100} required /></label>
        <label>Supplier code<input name="code" defaultValue={current?.code} pattern="[A-Za-z0-9_-]{2,24}" required /></label>
        <label>Supplier email<input name="email" defaultValue={current?.email} type="email" maxLength={254} /></label>
        <label>Supplier phone<input name="phone" defaultValue={current?.phone} type="tel" maxLength={25} /></label>
        <label>Supplier address<input name="address" defaultValue={current?.address} maxLength={300} /></label>
        <label className="warehouse-inline"><input name="active" type="checkbox" defaultChecked={current?.active ?? true} /> Active supplier</label>
      </div>
      <button className="secondary" disabled={busy}>Save supplier</button>
    </form>
  </details>;
}

function PurchaseForm({ site, suppliers, busy, submit }: { site: WarehouseSiteDto; suppliers: WarehouseSupplierDto[]; busy: boolean; submit: Submit }) {
  const [variant, setVariant] = useState<WarehouseVariantDto | null>(null);
  const [lines, setLines] = useState<{ variant: WarehouseVariantDto; quantity: number; unitCostMinor: number }[]>([]);
  return <details className="warehouse-panel"><summary>Create a purchase order</summary>
    {!suppliers.length && <p>Add an active supplier to start.</p>}
    <form onSubmit={event => {
      event.preventDefault();
      const form = event.currentTarget, fields = new FormData(form);
      if (variant && !lines.some(line => line.variant.id === variant.id) && lines.length < 20) {
        setLines(current => [...current, { variant, quantity: Number(fields.get("quantity")), unitCostMinor: Math.round(Number(fields.get("cost")) * 100) }]);
        setVariant(null); form.reset();
      }
    }}>
      <VariantPicker siteId={site.id} value={variant} select={setVariant} />
      <div className="warehouse-grid">
        <label>Quantity<input name="quantity" type="number" min={1} max={100000} required /></label>
        <label>Unit cost (₹)<input name="cost" type="number" min={0} max={20000000} step="0.01" required /></label>
      </div>
      <button className="secondary" disabled={busy || !variant || lines.length >= 20 || lines.some(line => line.variant.id === variant?.id)}>Add item</button>
    </form>
    {lines.length > 0 && <ul>{lines.map(line => <li key={line.variant.id} className="warehouse-inline">
      {describe(line.variant)} · {line.quantity} × {money(line.unitCostMinor / 100)}
      <button type="button" className="secondary" onClick={() => setLines(current => current.filter(row => row.variant.id !== line.variant.id))}>Remove item</button>
    </li>)}</ul>}
    <form onSubmit={async event => {
      event.preventDefault();
      const form = event.currentTarget, fields = new FormData(form);
      if (await submit({ action: "PURCHASE", supplierId: field(fields, "supplier"), siteId: site.id, expectedAt: field(fields, "date"), reference: field(fields, "reference"),
        lines: lines.map(({ variant: item, ...line }) => ({ ...line, variantId: item.id })) })) { setLines([]); form.reset(); }
    }}>
      <div className="warehouse-grid">
        <label>Supplier<select name="supplier" required><option value="">Choose supplier</option>{suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select></label>
        <label>Purchase order reference<input name="reference" minLength={3} maxLength={40} required /></label>
        <label>Expected delivery<input name="date" type="date" required /></label>
      </div>
      <button className="secondary" disabled={busy || !lines.length || !suppliers.length}>Create purchase order</button>
    </form>
  </details>;
}

function ShowPurchase({ item, writable, manager, busy, submit }: { item: WarehousePurchaseDto; writable: boolean; manager: boolean; busy: boolean; submit: Submit }) {
  const active = ["EXPECTED", "PARTIAL"].includes(item.status);
  return <details className="warehouse-panel"><summary>{item.reference} · {item.supplier.name} · {display(item.status)}</summary>
    <p>Expected {item.expectedAt.slice(0, 10)}</p>
    <ul>{item.lines.map(line => <li key={line.variantId}>{describe(line.variant)} · {line.received}/{line.quantity} received
      {line.unitCostMinor !== undefined && ` · ${money(line.unitCostMinor / 100)} per unit`}</li>)}</ul>
    {active && writable && <form onSubmit={async event => {
      event.preventDefault();
      const form = event.currentTarget, fields = new FormData(form);
      const lines = item.lines.map(line => ({ variantId: line.variantId, quantity: Number(fields.get(line.variantId)) })).filter(line => line.quantity > 0);
      if (!lines.length) { toast.error("Enter the quantity received for at least one item."); return; }
      if (await submit({ action: "RECEIVE", purchaseId: item.id, lines, note: field(fields, "note") })) form.reset();
    }}>
      <div className="warehouse-grid">
        {item.lines.filter(line => line.received < line.quantity).map(line => <label key={line.variantId}>{line.variant.sku} received now
          <input name={line.variantId} type="number" min={0} max={line.quantity - line.received} defaultValue={0} /></label>)}
        <label>Receipt note<input name="note" minLength={3} maxLength={250} required /></label>
      </div>
      <button className="secondary" disabled={busy}>Receive shipment</button>
    </form>}
    {active && writable && manager && <details className="warehouse-panel"><summary>Cancel remaining quantities</summary>
      <form onSubmit={async event => {
        event.preventDefault();
        await submit({ action: "CANCEL_PURCHASE", purchaseId: item.id, note: field(new FormData(event.currentTarget), "note") });
      }}>
        <label>Cancellation reason<input name="note" minLength={3} maxLength={250} required /></label>
        <button className="secondary" disabled={busy}>Cancel remaining quantities</button>
      </form>
    </details>}
  </details>;
}

function MovementForm({ data, busy, submit }: { data: WarehouseWorkspaceDto; busy: boolean; submit: Submit }) {
  const site = data.site!;
  const [variant, setVariant] = useState<WarehouseVariantDto | null>(null);
  const [action, setAction] = useState<"STOCK_IN" | "DAMAGED" | "MISSING" | "TRANSFER">("STOCK_IN");
  return <details className="warehouse-panel"><summary>Stock-in, transfers and discrepancies</summary>
    <form onSubmit={async event => {
      event.preventDefault();
      if (!variant) return;
      const form = event.currentTarget, fields = new FormData(form);
      const common = { variantId: variant.id, quantity: Number(fields.get("quantity")), note: field(fields, "note") };
      const saved = action === "TRANSFER" ? await submit({ action: "SEND", fromId: site.id, toId: field(fields, "destination"), ...common })
        : await submit({ action: "ADJUST", siteId: site.id, kind: action, ...common });
      if (saved) { setVariant(null); form.reset(); }
    }}>
      <label>Movement type<select value={action} onChange={event => setAction(event.target.value as typeof action)}>
        <option value="STOCK_IN">Manual stock-in</option><option value="DAMAGED">Report and remove damaged stock</option><option value="MISSING">Report and remove missing stock</option>
        {data.sites.length > 1 && <option value="TRANSFER">Dispatch stock transfer</option>}
      </select></label>
      <VariantPicker siteId={site.id} value={variant} select={setVariant} />
      <div className="warehouse-grid">
        {action === "TRANSFER" && <label>Receiving location<select name="destination" required><option value="">Choose location</option>{data.sites.filter(item => item.id !== site.id).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>}
        <label>Units<input name="quantity" type="number" min={1} max={100000} required /></label>
        <label>Movement note<input name="note" minLength={3} maxLength={250} required /></label>
      </div>
      <button className="secondary" disabled={busy || !variant}>{action === "TRANSFER" ? "Dispatch transfer" : "Record movement"}</button>
    </form>
  </details>;
}

export function AdminWarehouseWorkspace({ canWrite }: { canWrite: boolean }) {
  const [data, setData] = useState<WarehouseWorkspaceDto>();
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState("");
  const [siteId, setSiteId] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const lastRequest = useRef<{ serialized: string; key: string } | null>(null);
  const working = useRef(false);
  useEffect(() => {
    let active = true;
    const delay = window.setTimeout(() => {
      const params = new URLSearchParams({ search, page: String(page), ...(siteId && { siteId }) });
      void commerceApi<WarehouseWorkspaceDto>(`${path}?${params}`).then(result => {
        if (active) { setData(result); setError(""); }
      }).catch(reason => {
        if (!active) return;
        if (reason instanceof CommerceApiError && reason.code === "WAREHOUSE_UNAVAILABLE") setMissing(true);
        else setError(errorMessage(reason));
      });
    }, search ? 200 : 0);
    return () => { active = false; window.clearTimeout(delay); };
  }, [page, search, siteId, version]);

  const submit: Submit = async command => {
    if (working.current) return false;
    const serialized = JSON.stringify(command);
    const token = lastRequest.current?.serialized === serialized ? lastRequest.current.key : crypto.randomUUID();
    lastRequest.current = { serialized, key: token };
    working.current = true;
    setBusy(true);
    try {
      await commerceApi(`${path}/actions`, { method: "POST", body: JSON.stringify({ ...command, requestKey: token }) });
      lastRequest.current = null;
      setVersion(current => current + 1);
      toast.success("Warehouse operation saved");
      return true;
    } catch (reason) {
      toast.error(errorMessage(reason));
      return false;
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  if (missing) return null;
  if (!data) return <section className="panel admin-commerce-evidence"><h2>Warehouses</h2><p role="status">{error || "Loading locations and stock…"}</p>
    {error && <button type="button" className="secondary" onClick={() => setVersion(current => current + 1)}>Refresh warehouse stock</button>}
  </section>;

  return <section className="panel admin-commerce-evidence warehouse-workspace">
    <h2>Warehouses and receiving</h2>
    {error && <p role="alert">{error}</p>}
    {data.sites.length ? <label>Stock location<select value={siteId || data.site?.id || ""} disabled={busy}
      onChange={event => { setPage(1); setSiteId(event.target.value); }}>
      {data.sites.map(site => <option key={site.id} value={site.id}>{site.label} · {site.code}</option>)}
    </select></label> : <p>No stock locations are assigned to your account.</p>}
    {data.site && <div key={data.site.id}>
      <p>{data.site.address || "Inventory used for storefront orders"}</p>
      <label>Search stock<input type="search" value={search} onChange={event => { setPage(1); setSearch(event.target.value); }} placeholder="SKU, barcode or product" maxLength={100} /></label>
      {data.stock.length ? <div className="warehouse-table" role="region" aria-label="Stock at selected location" tabIndex={0}>
        <table><thead><tr><th scope="col">Item</th><th scope="col">On hand</th><th scope="col">Available</th><th scope="col">Reserved</th><th scope="col">Committed</th><th scope="col">Incoming</th></tr></thead>
          <tbody>{data.stock.map(item => <tr key={item.variant.id}><th scope="row">{describe(item.variant)}</th><td>{item.onHand}</td><td>{item.available}</td>
            <td>{item.reserved}</td><td>{item.committed}</td><td>{item.incoming}</td></tr>)}</tbody>
        </table>
      </div> : <p>No stock matches this location and search.</p>}
      {data.pages > 1 && <nav className="warehouse-inline" aria-label="Warehouse stock pages">
        <button type="button" className="secondary" disabled={page < 2} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page} of {data.pages}</span>
        <button type="button" className="secondary" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Next</button>
      </nav>}
      {canWrite && <MovementForm data={data} busy={busy} submit={submit} />}
      {canWrite && data.canManage && <PurchaseForm site={data.site} suppliers={data.suppliers.filter(item => item.active)} busy={busy} submit={submit} />}
      <details className="warehouse-panel"><summary>Purchase orders ({data.purchases.length})</summary>
        {data.purchases.map(item => <ShowPurchase key={item.id} item={item} writable={canWrite} manager={data.canManage} busy={busy} submit={submit} />)}
      </details>
      <details className="warehouse-panel"><summary>Transfers ({data.transfers.length})</summary>
        {data.transfers.map(item => {
          const inbound = item.toId === data.site!.id;
          return <div key={item.id} className="warehouse-panel">
            <b>{item.quantity} × {describe(item.variant)}</b><p>{item.from.label} → {item.to.label} · {display(item.status)}</p><p>{item.reason}</p>
            {canWrite && item.status === "IN_TRANSIT" && <form onSubmit={async event => {
              event.preventDefault();
              await submit({ action: inbound ? "TRANSFER_RECEIPT" : "TRANSFER_RETURN", transferId: item.id, note: field(new FormData(event.currentTarget), "note") });
            }}>
              <label>{inbound ? "Receipt note" : "Returned stock note"}<input name="note" minLength={3} maxLength={250} required /></label>
              <button type="submit" className="secondary" disabled={busy}>{inbound ? "Receive stock" : "Confirm stock returned to origin"}</button>
            </form>}
          </div>;
        })}
      </details>
      <details className="warehouse-panel"><summary>Recent movements ({data.movements.length})</summary>
        <ul>{data.movements.map(item => <li key={item.id}>{describe(item.variant)} · {item.quantity > 0 ? "+" : ""}{item.quantity} · {display(item.reason)} · {item.note}</li>)}</ul>
      </details>
    </div>}
    {canWrite && data.canManage && <>
      <LocationSetup data={data} busy={busy} submit={submit} />
      <SupplierSetup suppliers={data.suppliers} busy={busy} submit={submit} />
    </>}
  </section>;
}
