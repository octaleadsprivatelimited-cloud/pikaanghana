import { Link, createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { money } from "@/data/commerce";
import { CommerceApiError, commerceApi, sessionExpiredEvent } from "@/lib/commerce-api";
import { localCampaignHost } from "@/lib/local-campaign-tracking";
import "@/components/portal/trade-workspace.css";

export const Route = createFileRoute("/vendor")({ component: VendorPage, head: () => ({ meta: [{ title: "Supplier portal | pikaanghana" }, { name: "robots", content: "noindex, nofollow" }] }) });
const endpoint = "/api/v1/account/vendor";
const errorText = (reason: unknown) => reason instanceof Error ? reason.message : "The supplier portal did not complete the request.";
type Supplier = { id: string; name: string; code: string };
type Acknowledgement = { dispatchedBy: string; acknowledgedAt: string };
type Order = { id: string; reference: string; status: string; expectedAt: string; createdAt: string; destination: { label: string; address: string };
  acknowledgement: Acknowledgement | null; lines: { sku: string; name: string; option: string; quantity: number; received: number; unitCostMinor: number }[] };
type Orders = { orders: Order[]; page: number; pages: number };
const indiaDate = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(new Date());

function Purchase({ order }: { order: Order }) {
  const [acknowledgement, setAck] = useState(order.acknowledgement);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return <details className="trade-block">
    <summary>{order.reference} · {order.status.toLowerCase()} · Expected {order.expectedAt}</summary>
    <p>{order.destination.label} · {order.destination.address}</p>
    <ul className="trade-list">{order.lines.map(line => <li className="trade-line" key={line.sku}>
      <span>{line.name} · {line.option} · {line.sku}</span><span>Ordered {line.quantity} · Received {line.received} · {money(line.unitCostMinor / 100)} per unit</span>
    </li>)}</ul>
    {error && <p role="alert">{error}</p>}
    {acknowledgement ? <p role="status">Acknowledged · Dispatch by {acknowledgement.dispatchedBy}</p> : ["EXPECTED", "PARTIAL"].includes(order.status) && <form className="trade-form" onSubmit={event => {
      event.preventDefault();
      if (busy) return;
      const data = new FormData(event.currentTarget);
      setBusy(true); setError("");
      void commerceApi<Acknowledgement>(`${endpoint}/orders/${order.id}/acknowledge`, { method: "POST", body: JSON.stringify({ dispatchedBy: data.get("dispatchedBy"), confirmed: data.has("confirmed") }) })
        .then(setAck).catch(reason => setError(errorText(reason))).finally(() => setBusy(false));
    }}><label>Expected dispatch date<input name="dispatchedBy" type="date" min={indiaDate()} required /></label>
      <label><input type="checkbox" name="confirmed" required /> I confirm the listed items and dispatch date</label><button className="trade-primary" disabled={busy}>Acknowledge purchase order</button></form>}
  </details>;
}

function PurchaseOrders({ supplier }: { supplier: Supplier }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Orders>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ supplierId: supplier.id, page: String(page) });
    void commerceApi<Orders>(`${endpoint}/orders?${query}`, { signal: controller.signal }).then(result => { if (!controller.signal.aborted) setData(result); })
      .catch(reason => { if (!controller.signal.aborted) setError(errorText(reason)); });
    return () => controller.abort();
  }, [supplier.id, page]);
  const changePage = (value: number) => { setData(undefined); setError(""); setPage(value); };
  return <section className="trade-workspace" aria-label={`${supplier.name} purchase orders`}>
    <h2>Purchase orders</h2>
    {error && <p role="alert">{error}</p>}
    {!data && !error && <p role="status">Loading purchase orders…</p>}
    {data?.orders.length === 0 && <p>No purchase orders for this supplier.</p>}
    {data?.orders.map(order => <Purchase key={`${order.id}:${order.status}`} order={order} />)}
    {data && data.pages > 1 && <div className="trade-actions">
      <button type="button" disabled={page <= 1} onClick={() => changePage(page - 1)}>Previous</button><span>Page {page} of {data.pages}</span>
      <button type="button" disabled={page >= data.pages} onClick={() => changePage(page + 1)}>Next</button>
    </div>}
  </section>;
}

function VendorPage() {
  const [local, setLocal] = useState<boolean>();
  const [suppliers, setSuppliers] = useState<Supplier[]>();
  const [supplierId, setSupplierId] = useState("");
  const [login, setLogin] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const available = localCampaignHost();
    setLocal(available);
    if (!available) return;
    const controller = new AbortController();
    const expired = () => { controller.abort(); setSuppliers(undefined); setLogin(true); };
    window.addEventListener(sessionExpiredEvent, expired);
    void commerceApi<{ suppliers: Supplier[] }>(endpoint, { signal: controller.signal }).then(data => { if (!controller.signal.aborted) setSuppliers(data.suppliers); })
      .catch(reason => { if (!controller.signal.aborted) { if (reason instanceof CommerceApiError && [401, 403].includes(reason.status)) setLogin(true); else setError(errorText(reason)); } });
    return () => { controller.abort(); window.removeEventListener(sessionExpiredEvent, expired); };
  }, []);
  const current = suppliers?.find(supplier => supplier.id === supplierId) ?? suppliers?.[0];
  return <main className="trade-page trade-workspace">
    <header><h1>Supplier portal</h1><Link to="/account">My account</Link></header>
    {local === false && <p>The supplier portal is available in the local preview.</p>}
    {login && <Link className="trade-link" to="/login">Sign in with your assigned account</Link>}
    {error && <p role="alert">{error}</p>}
    {(local === undefined || local && !login && !error && !suppliers) && <p role="status">Loading supplier access…</p>}
    {suppliers?.length === 0 && <p>Ask pikaanghana to assign your account to a supplier.</p>}
    {current && <>
      <div className="trade-form"><label>Supplier<select value={current.id} onChange={event => setSupplierId(event.target.value)}>
        {suppliers?.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.name} · {supplier.code}</option>)}
      </select></label></div>
      <PurchaseOrders key={current.id} supplier={current} />
    </>}
  </main>;
}
