import { useId, useState, type FormEvent } from "react";
import { Download, FileSpreadsheet, RefreshCw } from "lucide-react";
import { commerceApi, commerceDownload } from "@/lib/commerce-api";
import { money } from "@/data/commerce";
import { paymentReportStates, shippingReportStates, type CommerceReport, type CommerceReportKind } from "../../../commerce-api/src/commerce-report-contract";
import "./admin-commerce-report.css";

const indiaTime = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const displayStatus = (value: string) => value.toLowerCase().replaceAll("_", " ").replace(/^./u, character => character.toUpperCase());

function indiaDate(daysAgo: number) {
  const indiaTimeOffset = 330 * 60_000;
  return new Date(Date.now() + indiaTimeOffset - daysAgo * 86_400_000).toISOString().slice(0, 10);
}

type Filters = { from: string; to: string; state: string };

function reportSearch(filters: Filters) {
  const query = new URLSearchParams({ from: filters.from, to: filters.to });
  if (filters.state) query.set("state", filters.state);
  return query;
}

export function AdminCommerceReport({ kind, canExport }: { kind: CommerceReportKind; canExport: boolean }) {
  const titleId = useId();
  const payment = kind === "payments";
  const title = payment ? "Payment report" : "Delivery report";
  const statuses: Record<string, string> = payment ? paymentReportStates : shippingReportStates;
  const path = `/api/v1/admin/${kind}/report`;
  const [filters, setFilters] = useState<Filters>(() => ({ from: indiaDate(29), to: indiaDate(0), state: "" }));
  const [report, setReport] = useState<CommerceReport | null>(null);
  const [busy, setBusy] = useState<"load" | "export" | null>(null);
  const [error, setError] = useState("");

  function updateFilter(field: keyof Filters, value: string) {
    setFilters(current => ({ ...current, [field]: value }));
    setReport(null);
    setError("");
  }

  async function load(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setReport(null);
    if (!filters.from || !filters.to || filters.from > filters.to) {
      setError("Choose a start date on or before the end date.");
      return;
    }
    const days = (Date.parse(filters.to) - Date.parse(filters.from)) / 86_400_000 + 1;
    if (days > 93) { setError("Choose a date range of up to 93 days."); return; }
    setBusy("load");
    try {
      const result = await commerceApi<CommerceReport>(`${path}?${reportSearch(filters)}`);
      setReport(result);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The report could not be loaded.");
    } finally { setBusy(null); }
  }

  async function download() {
    if (busy || !report) return;
    setBusy("export");
    setError("");
    try {
      const blob = await commerceDownload(`${path}/export?${reportSearch(filters)}`);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `pikaanghana-${kind}-report.csv`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The report could not be exported.");
    } finally { setBusy(null); }
  }

  return <section className="panel admin-commerce-report" aria-labelledby={titleId}>
    <details>
      <summary id={titleId}><FileSpreadsheet aria-hidden="true" />{title}</summary>
      <div className="admin-commerce-report-body" aria-busy={Boolean(busy)}>
        <p>Filter by order placement date in India time and current status. Reports show INR orders.</p>
        <p>{payment ? "Captures and refunds come from the payment ledger. Cash-on-delivery order value is shown separately from gateway captures. Cash collection and bank settlements are tracked outside this report." : "Shipping charges are the amounts recorded at checkout. Split orders show progress across all parcels. Whole-order shipments use the latest recorded courier stage."}</p>
        <form onSubmit={event => void load(event)} className="admin-commerce-report-filters">
          <label>From<input type="date" required disabled={Boolean(busy)} value={filters.from} onChange={event => updateFilter("from", event.target.value)} /></label>
          <label>Through<input type="date" required disabled={Boolean(busy)} value={filters.to} onChange={event => updateFilter("to", event.target.value)} /></label>
          <label>{payment ? "Payment status" : "Shipment stage"}<select value={filters.state} disabled={Boolean(busy)} onChange={event => updateFilter("state", event.target.value)}>
            <option value="">All statuses</option>
            {Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <button className="primary" type="submit" disabled={Boolean(busy)}><RefreshCw className={busy === "load" ? "spin" : ""} />{busy === "load" ? "Loading…" : "Run report"}</button>
        </form>
        {error && <p role="alert" className="admin-commerce-report-error">{error}</p>}
        {report && <>
          <dl className="admin-commerce-report-metrics">
            <div><dt>Orders</dt><dd>{report.orderCount}</dd></div>
            {report.kind === "payments" ? <>
              <div><dt>Gateway captured</dt><dd>{money(report.captured)}</dd></div>
              <div><dt>Refunded by gateway</dt><dd>{money(report.refunded)}</dd></div>
              <div><dt>Pending gateway refunds</dt><dd>{money(report.refundPending)}</dd></div>
              <div><dt>Non-cancelled COD order value</dt><dd>{money(report.codOrderValue)}</dd></div>
              <div><dt>Recorded COD reimbursements</dt><dd>{money(report.codReimbursed)}</dd></div>
            </> : <div><dt>Shipping charges on orders</dt><dd>{money(report.shippingCharged)}</dd></div>}
          </dl>
          {report.orderCount > 0 && <dl className="admin-commerce-report-counts" aria-label="Status totals">
            {Object.entries(statuses).filter(([status]) => report.states[status]).map(([status, label]) => <div key={status}><dt>{label}</dt><dd>{report.states[status]}</dd></div>)}
          </dl>}
          <div className="admin-commerce-report-actions">
            <p role="status">{report.orderCount === 0 ? "No orders match these filters." : `Showing ${report.rows.length} of ${report.orderCount} matching orders.`}</p>
            {canExport && report.orderCount > 0 && <button type="button" className="secondary" onClick={() => void download()} disabled={Boolean(busy)}><Download />{busy === "export" ? "Downloading…" : "Export report CSV"}</button>}
          </div>
          {report.rows.length > 0 && <div className="table-wrap admin-commerce-report-table" role="region" aria-label={`${title} rows`} tabIndex={0}>
            <table>
              <thead><tr><th scope="col">Order</th><th scope="col">Placed (IST)</th><th scope="col">Order status</th>{report.kind === "payments"
                ? <><th scope="col">Method</th><th scope="col">Payment status</th><th scope="col">Order value</th><th scope="col">Captured</th><th scope="col">Refunded</th><th scope="col">Pending refund</th><th scope="col">COD reimbursed</th></>
                : <><th scope="col">Shipment provider</th><th scope="col">Shipment status</th><th scope="col">Shipping charge</th></>}</tr></thead>
              <tbody>{report.kind === "payments" ? report.rows.map(row => <tr key={row.orderNumber}>
                <th scope="row">{row.orderNumber}</th><td>{indiaTime.format(new Date(row.placedAt))}</td><td>{displayStatus(row.orderStatus)}</td><td>{row.method === "cod" ? "COD" : row.method || "—"}</td><td>{paymentReportStates[row.paymentState]}</td><td>{money(row.orderTotal)}</td><td>{money(row.captured)}</td><td>{money(row.refunded)}</td><td>{money(row.refundPending)}</td><td>{money(row.codReimbursed)}</td>
              </tr>) : report.rows.map(row => <tr key={row.orderNumber}>
                <th scope="row">{row.orderNumber}</th><td>{indiaTime.format(new Date(row.placedAt))}</td><td>{displayStatus(row.orderStatus)}</td><td>{row.provider || "—"}</td><td>{row.shipmentStatus ? displayStatus(row.shipmentStatus) : shippingReportStates[row.shipmentState]}</td><td>{money(row.shippingCharged)}</td>
              </tr>)}</tbody>
            </table>
          </div>}
        </>}
      </div>
    </details>
  </section>;
}
