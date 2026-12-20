import { useEffect, useState, useRef } from "react";
import { CommerceApiError, commerceApi, commerceDownload } from "@/lib/commerce-api";
import { notifyStoreCatalogChanged } from "@/lib/store-products";
import "./admin-inventory-report.css";

export type StockRevision = { variantId: string; onHand: number; reserved: number; available: number; lowStockAt?: number; version?: number };
type Count = { id: string; previousOnHand: number; countedOnHand: number; difference: number; note: string; createdAt: string };
type Counts = { items: Count[]; page: number; pages: number };

export function InventoryCountsPanel({ row, canUpdate, onChanged }: { row: StockRevision; canUpdate: boolean; onChanged: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [quantity, setQuantity] = useState("");
  const [note, setNote] = useState("");
  const [threshold, setThreshold] = useState(String(row.lowStockAt ?? 5));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [history, setHistory] = useState<Counts>();
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const retry = useRef<{ key: string; version: number; quantity: number; note: string } | undefined>(undefined);
  const endpoint = `/api/v1/admin/inventory/${encodeURIComponent(row.variantId)}`;
  useEffect(() => {
    if (!open) return;
    let active = true;
    void commerceApi<Counts>(`${endpoint}/counts?page=${page}`).then(result => { if (active) setHistory(result); }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "Count history could not be loaded."); });
    return () => { active = false; };
  }, [open, page, endpoint, revision]);
  const counted = Number(quantity);
  const invalid = !quantity.trim() || !Number.isInteger(counted) || counted < row.reserved || counted > 1_000_000 || note.trim().length < 3;
  async function apply(kind: "count" | "threshold") {
    if (!canUpdate || busy || row.version === undefined) return;
    const thresholdValue = Number(threshold);
    if (kind === "count" ? invalid : !threshold.trim() || !Number.isInteger(thresholdValue) || thresholdValue < 0 || thresholdValue > 1_000_000) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (kind === "count") {
        const snapshot = { version: row.version, quantity: counted, note: note.trim() };
        const saved = retry.current;
        const attempt = saved && saved.quantity === snapshot.quantity && saved.note === snapshot.note ? saved : { ...snapshot, key: crypto.randomUUID() };
        retry.current = attempt;
        await commerceApi(`${endpoint}/counts`, { method: "POST", body: JSON.stringify({ version: attempt.version, countedOnHand: attempt.quantity, note: attempt.note, requestKey: attempt.key }) });
        retry.current = undefined;
        setNotice("Physical count recorded.");
        setQuantity("");
        setNote("");
        setPage(1);
        setRevision(value => value + 1);
        notifyStoreCatalogChanged();
      } else {
        await commerceApi(`${endpoint}/threshold`, { method: "PATCH", body: JSON.stringify({ lowStockAt: thresholdValue, version: row.version }) });
        setNotice("Low-stock threshold saved.");
      }
      await onChanged();
    } catch (reason) {
      if (reason instanceof CommerceApiError && [400, 409, 422].includes(reason.status)) retry.current = undefined;
      setError(reason instanceof Error ? reason.message : "Inventory could not be updated.");
    }
    finally { setBusy(false); }
  }
  return <details className="inventory-operations" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Stock counts and threshold</summary>
    <p>Low stock at {row.lowStockAt ?? 5} available units.</p>
    {canUpdate && <>
      <form onSubmit={event => { event.preventDefault(); void apply("threshold"); }}>
        <label>Low-stock threshold<input required type="number" min="0" max="1000000" step="1" value={threshold} onChange={event => setThreshold(event.target.value)} disabled={busy} /></label>
        <button className="secondary" type="submit" disabled={busy || row.version === undefined}>Save threshold</button>
      </form>
      <form onSubmit={event => { event.preventDefault(); void apply("count"); }}>
        <label>Units counted<input required type="number" min={row.reserved} max="1000000" step="1" value={quantity} onChange={event => { retry.current = undefined; setQuantity(event.target.value); }} disabled={busy} /></label>
        <label>Count note<textarea required minLength={3} maxLength={500} value={note} onChange={event => { retry.current = undefined; setNote(event.target.value); }} disabled={busy} /></label>
        {quantity && <p>Difference {counted - row.onHand > 0 ? "+" : ""}{counted - row.onHand}</p>}
        <button className="primary" type="submit" disabled={busy || invalid || row.version === undefined}>Record physical count</button>
      </form>
    </>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {history && !history.items.length && <p>No physical counts recorded.</p>}
    {history && history.items.length > 0 && <ul>{history.items.map(item => <li key={item.id}>
      <b>{item.previousOnHand} → {item.countedOnHand}</b> · {item.difference > 0 ? "+" : ""}{item.difference} units · {new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(item.createdAt))}<br />{item.note}
    </li>)}</ul>}
    {history && history.pages > 1 && <div className="inventory-report-actions">
      <button className="secondary" type="button" disabled={page === 1} onClick={() => setPage(value => value - 1)}>Previous</button>
      <span>Page {history.page} of {history.pages}</span>
      <button className="secondary" type="button" disabled={page >= history.pages} onClick={() => setPage(value => value + 1)}>Next</button>
    </div>}
  </details>;
}

type ValuationRow = { variantId: string; product: string; title: string; sku: string; onHand: number; reserved: number; available: number; unitCost: string | null; value: string | null };
type Valuation = { items: ValuationRow[]; totals: { onHand: number; reserved: number; available: number; low: number; out: number; unpricedUnits: number; value: string }; page: number; pages: number; total: number };
export function InventoryValuationPanel({ canExport }: { canExport: boolean }) {
  const [search, setSearch] = useState("");
  const [stock, setStock] = useState("all");
  const [archived, setArchived] = useState(false);
  const [report, setReport] = useState<Valuation>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const params = () => new URLSearchParams({ search, stock, includeArchived: String(archived) });
  async function load(page: number) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const query = params();
      query.set("page", String(page));
      setReport(await commerceApi<Valuation>(`/api/v1/admin/inventory/report?${query}`));
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Inventory report could not be loaded."); }
    finally { setBusy(false); }
  }
  async function download() {
    if (!canExport || busy) return;
    setBusy(true);
    setError("");
    try {
      const blob = await commerceDownload(`/api/v1/admin/inventory/report/export?${params()}`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "pikaanghana-inventory-report.csv";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Inventory report could not be exported."); }
    finally { setBusy(false); }
  }
  return <section className="panel inventory-valuation"><details>
    <summary>Inventory valuation</summary>
    <p>On-hand value uses the current saved unit cost. Units without a cost are counted separately.</p>
    <form onSubmit={event => { event.preventDefault(); void load(1); }}>
      <label>Search report<input value={search} maxLength={120} onChange={event => { setSearch(event.target.value); setReport(undefined); }} disabled={busy} /></label>
      <label>Stock<select value={stock} onChange={event => { setStock(event.target.value); setReport(undefined); }} disabled={busy}><option value="all">All stock</option><option value="low">Low stock</option><option value="out">Out of stock</option></select></label>
      <label><input type="checkbox" checked={archived} onChange={event => { setArchived(event.target.checked); setReport(undefined); }} disabled={busy} /> Include archived products</label>
      <button className="primary" type="submit" disabled={busy}>{busy ? "Working…" : "Run report"}</button>
      {canExport && report && <button className="secondary" type="button" onClick={() => void download()} disabled={busy || !report.total}>Export CSV</button>}
    </form>
    {error && <p role="alert">{error}</p>}
    {report && <>
      <dl className="inventory-report-totals"><div><dt>On hand</dt><dd>{report.totals.onHand}</dd></div><div><dt>Reserved</dt><dd>{report.totals.reserved}</dd></div><div><dt>Available</dt><dd>{report.totals.available}</dd></div><div><dt>Low stock / out of stock</dt><dd>{report.totals.low} / {report.totals.out}</dd></div><div><dt>Current stock value</dt><dd>₹{report.totals.value}</dd></div><div><dt>Units without cost</dt><dd>{report.totals.unpricedUnits}</dd></div></dl>
      {report.items.length === 0 ? <p>No variants match these filters.</p> : <div className="catalog-table-wrap" role="region" aria-label="Inventory valuation" tabIndex={0}>
        <table className="catalog-table"><thead><tr><th>Product and variant</th><th>SKU</th><th>On hand</th><th>Reserved</th><th>Available</th><th>Unit cost</th><th>Value</th></tr></thead><tbody>{report.items.map(item => <tr key={item.variantId}>
          <th scope="row">{item.product} · {item.title}</th><td>{item.sku}</td><td>{item.onHand}</td><td>{item.reserved}</td><td>{item.available}</td><td>{item.unitCost === null ? "Unknown" : `₹${item.unitCost}`}</td><td>{item.value === null ? "Unknown" : `₹${item.value}`}</td>
        </tr>)}</tbody></table>
      </div>}
      {report.pages > 1 && <div className="inventory-report-actions"><button className="secondary" type="button" disabled={busy || report.page === 1} onClick={() => void load(report.page - 1)}>Previous</button><span>Page {report.page} of {report.pages}</span><button className="secondary" type="button" disabled={busy || report.page >= report.pages} onClick={() => void load(report.page + 1)}>Next</button></div>}
    </>}
  </details></section>;
}

type DiscrepancyResult = {
  items: Array<Count & { product: string; title: string; sku: string; reserved: number }>;
  totals: { shortageEvents: number; overageEvents: number; shortageUnits: number; overageUnits: number };
  page: number; pages: number; total: number;
};
const indiaDate = (date: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(date);
const indiaTime = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

export function InventoryDiscrepanciesPanel({ canExport }: { canExport: boolean }) {
  const [filters, setFilters] = useState(() => ({ from: indiaDate(new Date(Date.now() - 29 * 86_400_000)), to: indiaDate(new Date()), search: "", direction: "all" }));
  const [report, setReport] = useState<DiscrepancyResult>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = "/api/v1/admin/inventory/discrepancies";
  function updateFilter(key: keyof typeof filters, value: string) {
    setFilters(previous => ({ ...previous, [key]: value })); setReport(undefined); setError("");
  }
  async function run(page: number, download = false) {
    if (busy || (download && !canExport)) return;
    setBusy(true); setError("");
    const query = new URLSearchParams(filters);
    try {
      if (download) {
        const blob = await commerceDownload(`${path}/export?${query}`);
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url; link.download = "pikaanghana-stock-discrepancies.csv"; link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else {
        query.set("page", String(page));
        setReport(await commerceApi<DiscrepancyResult>(`${path}?${query}`));
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : "The discrepancy report could not be loaded."); }
    finally { setBusy(false); }
  }
  return <section className="panel inventory-valuation"><details>
    <summary>Stock discrepancies</summary>
    <p>Review physical counts that differ from recorded stock. Dates use India time.</p>
    <form onSubmit={event => { event.preventDefault(); void run(1); }}>
      <label>From<input type="date" required value={filters.from} max={filters.to} disabled={busy} onChange={event => updateFilter("from", event.target.value)} /></label>
      <label>To<input type="date" required value={filters.to} min={filters.from} disabled={busy} onChange={event => updateFilter("to", event.target.value)} /></label>
      <label>Product, SKU or barcode<input maxLength={120} value={filters.search} disabled={busy} onChange={event => updateFilter("search", event.target.value)} /></label>
      <label>Difference<select value={filters.direction} disabled={busy} onChange={event => updateFilter("direction", event.target.value)}><option value="all">All discrepancies</option><option value="shortage">Shortages only</option><option value="overage">Overages only</option></select></label>
      <button className="primary" type="submit" disabled={busy}>{busy ? "Working…" : "Run discrepancy report"}</button>
      {canExport && report && <button type="button" className="secondary" disabled={busy || !report.total} onClick={() => void run(1, true)}>Export discrepancy CSV</button>}
    </form>
    {error && <p role="alert">{error}</p>}
    {report && <>
      <dl className="inventory-report-totals"><div><dt>Shortage counts</dt><dd>{report.totals.shortageEvents}</dd></div><div><dt>Shortage units</dt><dd>{report.totals.shortageUnits}</dd></div><div><dt>Overage counts</dt><dd>{report.totals.overageEvents}</dd></div><div><dt>Overage units</dt><dd>{report.totals.overageUnits}</dd></div></dl>
      {!report.items.length ? <p>No discrepancies match these filters.</p> : <div className="catalog-table-wrap" role="region" aria-label="Physical count discrepancies" tabIndex={0}>
        <table className="catalog-table"><thead><tr><th>Counted at</th><th>Product / variant</th><th>SKU</th><th>Recorded</th><th>Counted</th><th>Reserved</th><th>Difference</th><th>Count note</th></tr></thead><tbody>{report.items.map(item => <tr key={item.id}>
          <td>{indiaTime.format(new Date(item.createdAt))}</td><th scope="row">{item.product} · {item.title}</th><td>{item.sku}</td><td>{item.previousOnHand}</td><td>{item.countedOnHand}</td><td>{item.reserved}</td><td>{item.difference > 0 ? "+" : ""}{item.difference}</td><td>{item.note}</td>
        </tr>)}</tbody></table>
      </div>}
      {report.pages > 1 && <div className="inventory-report-actions"><button type="button" className="secondary" disabled={busy || report.page === 1} onClick={() => void run(report.page - 1)}>Previous</button><span>Page {report.page} of {report.pages}</span><button type="button" className="secondary" disabled={busy || report.page >= report.pages} onClick={() => void run(report.page + 1)}>Next</button></div>}
    </>}
  </details></section>;
}
