import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { commerceApi } from "@/lib/commerce-api";
import { localCampaignHost } from "@/lib/local-campaign-tracking";
import "./trade-workspace.css";

const admin = "/api/v1/admin/retail-backorders";
const account = "/api/v1/account/retail-backorders";
const message = (reason: unknown) => reason instanceof Error ? reason.message : "The backorder request could not be completed.";
const request = <T,>(path: string, method: "POST" | "PUT", body: unknown) => commerceApi<T>(path, { method, body: JSON.stringify(body) });
const date = (value: string) => new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" }).format(new Date(value));
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(new Date());
export type RetailBackorderSummary = { id: string; variantId: string; name: string; slug: string; title: string; sku: string; quantity: number; status: string;
  available: number; expired: boolean; readyUntil: string | null; order: { number: string; status: string } | null };
type ProductOption = { id: string; name: string; title: string; sku: string; available: number; policy: { enabled: boolean; maximum: number; expectedOn: string; revision: number } | null };
type Workspace = { variants: ProductOption[]; records: RetailBackorderSummary[]; page: number; pages: number };

export function AdminRetailBackorders({ canWrite }: { canWrite: boolean }) {
  const [local, setLocal] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<Workspace>();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const uri = `${admin}?${new URLSearchParams({ page: String(page), ...(status && { status }), ...(search && { q: search }) })}`;
  useEffect(() => { setLocal(localCampaignHost()); }, []);
  useEffect(() => {
    if (!open || !local) return;
    const controller = new AbortController();
    void commerceApi<Workspace>(uri, { signal: controller.signal }).then(data => { if (!controller.signal.aborted) setView(data); })
      .catch(reason => { if (!controller.signal.aborted) setError(message(reason)); });
    return () => controller.abort();
  }, [open, local, uri]);
  const mutate = async (path: string, body: object, feedback: string) => {
    if (busy) return;
    setBusy(true); setError(""); setResult("");
    try { await request(path, "PUT", body); setView(await commerceApi<Workspace>(uri)); setResult(feedback); }
    catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  };
  if (!local) return null;
  return <details className="panel trade-workspace trade-block" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Retail backorders</summary>
    {open && <div className="trade-workspace">
      <p>Enable capped requests for sold-out items. Mark requests ready when stock arrives. Customers then check out using current prices and delivery rates.</p>
      {error && <p role="alert">{error}</p>}{result && <p role="status">{result}</p>}
      <form className="trade-form" onSubmit={event => {
        event.preventDefault(); setError(""); setPage(1); const fields = new FormData(event.currentTarget);
        setSearch(String(fields.get("q") ?? "").trim()); setStatus(String(fields.get("status") ?? ""));
      }}><label>Search product name or SKU<input name="q" type="search" maxLength={80} /></label>
        <label>Request status<select name="status" defaultValue=""><option value="">All</option>{["QUEUED", "READY", "ORDERED", "CANCELLED"].map(value => <option key={value} value={value}>{value.toLowerCase()}</option>)}</select></label>
        <button type="submit" disabled={busy}>Search</button></form>
      <h3>SKU policies</h3>
      {view?.variants.length === 0 && <p>Search for a published product to enable backorders.</p>}
      {view?.variants.map(option => <details className="trade-block" key={option.id}>
        <summary>{option.name} · {option.title} · {option.sku} · {option.available} in stock{option.policy?.enabled ? " · Backorders enabled" : ""}</summary>
        {canWrite && <form key={option.policy?.revision ?? 0} className="trade-form" onSubmit={event => {
          event.preventDefault(); const data = new FormData(event.currentTarget);
          void mutate(`${admin}/variants/${option.id}`, { enabled: data.has("enabled"), maximum: Number(data.get("maximum")), expectedOn: data.get("expectedOn"), revision: option.policy?.revision ?? 0 }, "Backorder policy saved.");
        }}><label><input name="enabled" type="checkbox" defaultChecked={option.policy?.enabled ?? false} /> Accept new backorder requests</label>
          <label>Maximum queued units<input type="number" name="maximum" required min="1" max="1000" defaultValue={option.policy?.maximum ?? 10} /></label>
          <label>Expected availability<input type="date" name="expectedOn" required defaultValue={option.policy?.expectedOn ?? today()} /></label>
          <button type="submit" className="trade-primary" disabled={busy}>Save policy</button></form>}
      </details>)}
      <h3>Recent requests</h3>
      {view?.records.length === 0 && <p>No requests match this search.</p>}
      <ul className="trade-list">{view?.records.map(row => <li className="trade-line" key={row.id}>
        <span>{row.name} · {row.sku} · {row.quantity} units · {row.expired ? "ready window expired" : row.status.toLowerCase()}{row.order ? ` · Order ${row.order.number}` : ""}</span>
        {canWrite && ["QUEUED", "READY"].includes(row.status) && <div className="trade-actions">
          {(row.status === "QUEUED" || row.expired) && <button type="button" disabled={busy || row.available < row.quantity} onClick={() => void mutate(`${admin}/${row.id}`, { state: "READY" }, "Backorder available to the customer for 48 hours.")}>Mark ready</button>}
          <button type="button" disabled={busy} onClick={() => void mutate(`${admin}/${row.id}`, { state: "CANCELLED" }, "Backorder cancelled.")}>Cancel request</button>
        </div>}
      </li>)}</ul>
      {view && view.pages > 1 && <div className="trade-actions"><button type="button" disabled={page <= 1 || busy} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page} of {view.pages}</span><button type="button" disabled={page >= view.pages || busy} onClick={() => setPage(page + 1)}>Next</button></div>}
    </div>}
  </details>;
}

export function AccountRetailBackorders() {
  const [local, setLocal] = useState(false);
  const [open, setOpen] = useState(false);
  const [records, setRecords] = useState<RetailBackorderSummary[]>();
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    setProblem("");
    try { setRecords(await commerceApi<RetailBackorderSummary[]>(account)); }
    catch (reason) { setProblem(message(reason)); }
  };
  useEffect(() => { setLocal(localCampaignHost()); }, []);
  if (!local) return null;
  return <details className="panel trade-workspace trade-block" onToggle={event => { setOpen(event.currentTarget.open); if (event.currentTarget.open) void refresh(); }}>
    <summary>Retail backorder requests</summary>
    {open && <section className="trade-workspace" aria-label="Your backorders">
      {problem && <p role="alert">{problem}</p>}
      {!records && !problem && <p role="status">Loading backorders…</p>}
      {records?.length === 0 && <p>No backorders requested.</p>}
      <ul className="trade-list">{records?.map(row => <li className="trade-line" key={row.id}>
        <span>{row.quantity} × {row.name} · {row.title} · {row.expired ? "checkout window expired" : row.status.toLowerCase()}{row.order ? ` · Order ${row.order.number}` : ""}</span>
        <div className="trade-actions">
          {row.status === "READY" && !row.expired && row.readyUntil && <><small>Available through {date(row.readyUntil)}, subject to stock.</small><Link to="/checkout" search={{ backorder: row.id }} className="trade-link">Check out this backorder</Link></>}
          {["QUEUED", "READY"].includes(row.status) && <button type="button" disabled={busy} onClick={() => {
            setBusy(true); setProblem("");
            void request(`${account}/${row.id}/cancel`, "POST", { confirmed: true }).then(refresh).catch(reason => setProblem(message(reason))).finally(() => setBusy(false));
          }}>Cancel request</button>}
        </div>
      </li>)}</ul>
      <button type="button" onClick={() => void refresh()} disabled={busy}>Refresh backorders</button>
    </section>}
  </details>;
}
