import { useState, type FormEvent } from "react";
import { Download, ReceiptText } from "lucide-react";
import { commerceApi, commerceDownload } from "@/lib/commerce-api";
import { expenseKinds, type MerchantExpenseReport, type ShipmentExpense } from "../../../commerce-api/src/carrier-expenses-contract";
import { settlementReportMoney } from "../../../commerce-api/src/settlement-report-contract";
import "./admin-commerce-report.css";

const path = "/api/v1/admin/payments/merchant-expenses";
const calendar = (days = 0) => new Date(Date.now() + 19_800_000 - days * 86_400_000).toISOString().slice(0, 10);
const money = (value: string | null) => value === null ? "Unavailable" : `₹${settlementReportMoney(value, true)}`;
const errorText = (reason: unknown) => reason instanceof Error ? reason.message : "Could not load expense evidence.";

export function AdminMerchantExpenses({ canExport, canRecord }: { canExport: boolean; canRecord: boolean }) {
  const [range, setRange] = useState(() => ({ from: calendar(29), to: calendar() }));
  const [report, setReport] = useState<MerchantExpenseReport>();
  const [awb, setAwb] = useState("");
  const [shipment, setShipment] = useState<ShipmentExpense>();
  const [date, setDate] = useState(calendar());
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function act(action: () => Promise<void>) {
    setBusy(true); setError(""); setMessage("");
    try { await action(); } catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  }
  const load = (page: number) => act(async () => setReport(await commerceApi<MerchantExpenseReport>(`${path}?${new URLSearchParams({ ...range, page: String(page) })}`)));
  const exportCsv = () => act(async () => {
    if (!report) return;
    const blob = await commerceDownload(`${path}/export?${new URLSearchParams({ from: report.from, to: report.to })}`);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a"); link.href = url; link.download = "pikaanghana-merchant-expenses.csv"; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  const showShipment = (row: ShipmentExpense) => {
    setShipment(row); setDate(row.expense?.date ?? calendar()); setReference(row.expense?.reference ?? "");
    setAmount(row.expense ? settlementReportMoney(row.expense.amountMinor) : "");
  };
  function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setShipment(undefined);
    void act(async () => showShipment(await commerceApi<ShipmentExpense>(`${path}/shipment?${new URLSearchParams({ awb: awb.trim() })}`)));
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!shipment) return;
    void act(async () => {
      const updated = await commerceApi<ShipmentExpense>(`${path}/shipment/${shipment.id}`, { method: "PUT", body: JSON.stringify({
        reference, date, amountMinor: Math.round(Number(amount) * 100), expectedUpdatedAt: shipment.expense?.updatedAt ?? null,
      }) });
      showShipment(updated);
      setReport(undefined);
      setMessage("Carrier invoice cost saved.");
    });
  }

  return <section className="panel admin-commerce-report" aria-label="Shipping and gateway expenses"><details>
    <summary><ReceiptText aria-hidden="true" />Shipping and gateway expenses</summary>
    <div className="admin-commerce-report-body" aria-busy={busy}>
      <p>Carrier expenses use recorded invoice costs. Gateway and COD fees enter totals after the statement is reconciled.</p>
      <form className="admin-commerce-report-filters" onSubmit={event => { event.preventDefault(); void load(1); }}>
        <label>From<input type="date" required max={calendar()} disabled={busy} value={range.from} onChange={event => { setRange({ ...range, from: event.target.value }); setReport(undefined); }} /></label>
        <label>Through<input type="date" required min={range.from} max={calendar()} disabled={busy} value={range.to} onChange={event => { setRange({ ...range, to: event.target.value }); setReport(undefined); }} /></label>
        <button type="submit" className="primary" disabled={busy}>Run expenses report</button>
      </form>
      {report && <>
        <dl className="admin-commerce-report-metrics">{Object.entries(report.totals).map(([kind, total]) => <div key={kind}><dt>{expenseKinds[kind as keyof typeof expenseKinds]}</dt><dd>{money(total)}</dd></div>)}</dl>
        <p>{report.shipmentsWithoutCost} shipments during these dates lack a recorded invoice cost. {report.needsReview} statements await reconciliation.</p>
        {report.rows.length ? <div className="table-wrap admin-commerce-report-table" role="region" aria-label="Expense evidence" tabIndex={0}>
          <table><thead><tr>{["Date", "Expense", "Source", "Reference", "Amount", "Evidence"].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
            <tbody>{report.rows.map(row => <tr key={`${row.kind}-${row.id}`}><td>{row.date}</td><td>{expenseKinds[row.kind]}</td><td>{row.source}</td><th scope="row">{row.reference}</th><td>{money(row.amountMinor)}</td><td>{row.verified ? "Recorded" : "Awaiting reconciliation"}</td></tr>)}</tbody></table>
        </div> : <p>No expense records match these dates.</p>}
        <div className="admin-commerce-report-actions">
          {report.pages > 1 && <><button className="secondary" disabled={busy || report.page <= 1} onClick={() => void load(report.page - 1)}>Previous</button><span>Page {report.page} of {report.pages}</span><button className="secondary" disabled={busy || report.page >= report.pages} onClick={() => void load(report.page + 1)}>Next</button></>}
          {canExport && <button className="secondary" type="button" disabled={busy} onClick={() => void exportCsv()}><Download aria-hidden="true" />Download expenses CSV</button>}
        </div>
      </>}
      {canRecord && <>
        <h3>Record a carrier invoice cost</h3>
        <form className="admin-commerce-report-filters" onSubmit={lookup}>
          <label>Shipment tracking number<input value={awb} onChange={event => { setAwb(event.target.value); setShipment(undefined); }} required maxLength={100} disabled={busy} /></label>
          <button className="secondary" type="submit" disabled={busy}>Find shipment</button>
        </form>
        {shipment && <form className="admin-commerce-report-filters" onSubmit={save}>
          <p>{shipment.orderNumber} · {shipment.courier} · {shipment.awb}</p>
          <label>Invoice date<input type="date" required value={date} max={calendar()} onChange={event => setDate(event.target.value)} disabled={busy} /></label>
          <label>Actual freight cost (₹)<input type="number" required value={amount} min="0" max="100000000" step="0.01" onChange={event => setAmount(event.target.value)} disabled={busy} /></label>
          <label>Invoice or evidence reference<input value={reference} required maxLength={100} onChange={event => setReference(event.target.value)} disabled={busy} /></label>
          <button className="primary" type="submit" disabled={busy}>Save invoice cost</button>
        </form>}
      </>}
      {error && <p className="admin-commerce-report-error" role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
    </div>
  </details></section>;
}
