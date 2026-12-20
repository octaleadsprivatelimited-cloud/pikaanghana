import { useState, type FormEvent } from "react";
import { money } from "@/data/commerce";
import { commerceApi, commerceDownload } from "@/lib/commerce-api";
import "./admin-payment-settlements.css";

type Confirmation = { id: string; number: string; status: string; total: number; fee: number; required: boolean; canConfirm: boolean; revision: string; confirmedAt: string | null; method: string | null };
type Transfer = { orderId: string; orderNumber: string; status: string; total: number; receipt: { reference: string; bookedDate: string } | null };
const paths = { COD: "/api/v1/admin/payments/cod-confirmation", BANK: "/api/v1/admin/payments/manual-bank" };
const label = (value: string) => value.toLowerCase().replaceAll("_", " ");
const err = (error: unknown) => error instanceof Error ? error.message : "The operation could not be completed.";

export function AdminReceipts({ canReview, canSettle }: { canReview: boolean; canSettle: boolean }) {
  const [kind, setKind] = useState<keyof typeof paths>("COD");
  const [result, setResult] = useState<Confirmation | Transfer>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setResult(undefined);
    const orderNumber = String(new FormData(event.currentTarget).get("number") ?? "").trim();
    try { setResult(await commerceApi<Confirmation | Transfer>(`${paths[kind]}?${new URLSearchParams({ orderNumber })}`)); }
    catch (reason) { setError(err(reason)); }
    finally { setBusy(false); }
  }
  async function update(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!result) return;
    const fields = new FormData(event.currentTarget);
    const data = "id" in result ? { method: fields.get("method"), revision: result.revision, confirmed: true } : { bankReference: fields.get("reference"), confirmed: true };
    const id = "id" in result ? result.id : result.orderId;
    setBusy(true); setError("");
    try { setResult(await commerceApi<Confirmation | Transfer>(`${paths[kind]}/${id}`, { method: "POST", body: JSON.stringify(data) })); }
    catch (reason) { setError(err(reason)); }
    finally { setBusy(false); }
  }

  return <section className="panel form-panel">
    <div className="panel-head"><div><h2>Verify order payments</h2><p>Record contact confirmation for COD or allocate an imported bank credit to a local transfer order.</p></div></div>
    <form className="settlement-actions settlement-list-controls" onSubmit={event => void search(event)}>
      <label>Payment method<select value={kind} disabled={busy} onChange={event => { setKind(event.target.value as keyof typeof paths); setResult(undefined); setError(""); }}>
        <option value="COD">Cash on delivery</option>
        {canSettle && <option value="BANK">Manual bank transfer (local)</option>}
      </select></label>
      <label>Order number<input name="number" required maxLength={100} disabled={busy} /></label>
      <button className="secondary" type="submit" disabled={busy}>Find order</button>
    </form>
    {result && <div className="settlement-review">
      <h3>{("number" in result ? result.number : result.orderNumber)} · {money(result.total)}</h3>
      <p>Order status {label(result.status)}</p>
      {"id" in result ? <>
        <p>Cash-on-delivery fee {money(result.fee)}. {result.required ? "Verification is required for fulfilment." : "Verification is optional for this order."}</p>
        {result.confirmedAt ? <p>Confirmed via {label(result.method || "recorded method")} at <time dateTime={result.confirmedAt}>{new Date(result.confirmedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</time> IST.</p>
          : result.canConfirm && canReview && <form className="settlement-actions" onSubmit={event => void update(event)}>
            <label>Confirmation method<select name="method"><option value="VOICE_CALL">Voice call</option><option value="IN_PERSON">In person</option><option value="CUSTOMER_SUPPORT">Customer support</option></select></label>
            <label><input type="checkbox" required /> Customer confirmed the amount and delivery</label>
            <button className="primary" type="submit" disabled={busy}>Verify and confirm COD</button>
          </form>}
      </> : result.receipt ? <p>Verified against bank credit {result.receipt.reference} · {result.receipt.bookedDate}</p>
        : result.status === "PAYMENT_PENDING" && canSettle && <form className="settlement-actions" onSubmit={event => void update(event)}>
          <label>Imported bank reference<input name="reference" maxLength={100} required disabled={busy} /></label>
          <label><input type="checkbox" required /> Confirm this exact credit belongs to the order</label>
          <button className="primary" type="submit" disabled={busy}>Allocate credit and record payment</button>
        </form>}
    </div>}
    {error && <p className="settlement-error" role="alert">{error}</p>}
  </section>;
}

const financePath = "/api/v1/admin/payments/finance-ledger";
const categories = { TAX: "Tax", CAPTURE: "Verified capture", REFUND: "Gateway refund", COD_REIMBURSEMENT: "COD reimbursement", GATEWAY_PAYOUT: "Gateway payout", COD_PAYOUT: "COD payout" };
type Ledger = { rows: { id: string; kind: keyof typeof categories; date: string; orderNumber: string | null; orderId?: string; reference: string | null; status: string; amountMinor: string }[]; totals: Record<string, string>; count: number; page: number; pages: number };
const today = () => new Date(Date.now() + 19_800_000).toISOString().slice(0, 10);

export function AdminFinanceLedger({ canExport, canReadOrders }: { canExport: boolean; canReadOrders: boolean }) {
  const [range, setRange] = useState(() => ({ from: today().slice(0, 7) + "-01", to: today(), kind: "" }));
  const [report, setReport] = useState<Ledger>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const params = () => new URLSearchParams({ from: range.from, to: range.to, ...(range.kind && { kind: range.kind }) });
  const invalidate = (key: keyof typeof range, value: string) => { setRange(old => ({ ...old, [key]: value })); setReport(undefined); };
  async function show(page: number) {
    setBusy(true); setError("");
    const query = params(); query.set("page", String(page));
    try { setReport(await commerceApi<Ledger>(`${financePath}?${query}`)); }
    catch (reason) { setError(err(reason)); }
    finally { setBusy(false); }
  }
  async function download() {
    setBusy(true); setError("");
    try {
      const url = URL.createObjectURL(await commerceDownload(`${financePath}/export?${params()}`));
      const link = document.createElement("a");
      link.href = url; link.download = "pikaanghana-finance-ledger.csv"; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) { setError(err(reason)); }
    finally { setBusy(false); }
  }

  return <section className="panel form-panel">
    <div className="panel-head"><div><h2>Finance activity ledger</h2><p>Review recorded order tax, verified payments, refunds and payout evidence by India dates.</p></div></div>
    <form className="settlement-actions settlement-list-controls" onSubmit={event => { event.preventDefault(); void show(1); }}>
      <label>From<input type="date" required value={range.from} disabled={busy} onChange={event => invalidate("from", event.target.value)} /></label>
      <label>To<input type="date" required value={range.to} disabled={busy} onChange={event => invalidate("to", event.target.value)} /></label>
      <label>Activity<select value={range.kind} disabled={busy} onChange={event => invalidate("kind", event.target.value)}><option value="">All activities</option>
        {Object.entries(categories).map(([kind, name]) => <option key={kind} value={kind}>{name}</option>)}
      </select></label>
      <button className="primary" type="submit" disabled={busy}>Show finance activity</button>
      {canExport && report && <button className="secondary" type="button" disabled={busy} onClick={() => void download()}>Download finance CSV</button>}
    </form>
    {error && <p className="settlement-error" role="alert">{error}</p>}
    {report && <>
      <p>{report.count} matching records</p>
      {Object.entries(report.totals).length > 0 && <ul>{Object.entries(report.totals).map(([key, value]) => {
        const [kind, status] = key.split(":");
        return <li key={key}>{categories[kind as keyof typeof categories]} · {label(status!)} · {money(Number(value) / 100)}</li>;
      })}</ul>}
      {report.rows.length > 0 && <div className="settlement-table-wrap"><table><thead><tr>
        <th>Date</th><th>Activity</th><th>Order or reference</th><th>State</th><th>Amount</th>
      </tr></thead><tbody>{report.rows.map(row => <tr key={`${row.kind}:${row.id}`}>
        <td>{row.date}</td><td>{categories[row.kind]}</td><td>{canReadOrders && row.orderId
          ? <a href={`/admin/orders?orderId=${encodeURIComponent(row.orderId)}`}>{row.orderNumber}</a>
          : row.orderNumber ?? row.reference ?? "—"}</td><td>{label(row.status)}</td><td>{money(Number(row.amountMinor) / 100)}</td>
      </tr>)}</tbody></table></div>}
      {report.pages > 1 && <div className="settlement-actions"><button type="button" disabled={busy || report.page === 1} onClick={() => void show(report.page - 1)}>Previous</button><span>{report.page} / {report.pages}</span><button type="button" disabled={busy || report.page === report.pages} onClick={() => void show(report.page + 1)}>Next</button></div>}
    </>}
  </section>;
}
