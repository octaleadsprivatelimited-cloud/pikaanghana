import { useId, useState, type FormEvent } from "react";
import { CalendarClock, Download, RefreshCw } from "lucide-react";
import { commerceApi, commerceDownload } from "@/lib/commerce-api";
import { receivablesAgeLabels, receivablesKinds, receivablesReviewLabels, type ReceivablesReport } from "../../../commerce-api/src/receivables-report-contract";
import { settlementReportMoney } from "../../../commerce-api/src/settlement-report-contract";
import "./admin-commerce-report.css";

const endpoint = "/api/v1/admin/payments/receivables-report";
const day = 86_400_000;
const indiaOffset = 19_800_000;
const rupees = (minor: string) => `₹${settlementReportMoney(minor, true)}`;
const scope = { CAPTURE: "Capture", ORDER: "Whole order", PARCEL: "Parcel" } as const;

function initialFilters() {
  const today = Date.now() + indiaOffset;
  return { from: new Date(today - 89 * day).toISOString().slice(0, 10), to: new Date(today).toISOString().slice(0, 10), kind: "", age: "" };
}
type Filters = ReturnType<typeof initialFilters>;

function reportQuery(filters: Filters, page?: number) {
  const query = new URLSearchParams({ from: filters.from, to: filters.to });
  if (filters.kind) query.set("kind", filters.kind);
  if (filters.age) query.set("age", filters.age);
  if (page) query.set("page", String(page));
  return query;
}

export function AdminReceivablesReport({ canExport }: { canExport: boolean }) {
  const title = useId();
  const [filters, setFilters] = useState(initialFilters);
  const [report, setReport] = useState<ReceivablesReport | null>(null);
  const [busy, setBusy] = useState<"load" | "export" | null>(null);
  const [error, setError] = useState("");

  function update(field: keyof Filters, value: string) {
    setFilters(current => ({ ...current, [field]: value }));
    setReport(null);
    setError("");
  }

  async function load(page: number) {
    if (busy) return;
    const days = (Date.parse(filters.to) - Date.parse(filters.from)) / day + 1;
    if (!(days >= 1 && days <= 366)) {
      setError("Choose an inclusive date range of up to 366 days.");
      return;
    }
    setError("");
    setBusy("load");
    try {
      const next = await commerceApi<ReceivablesReport>(`${endpoint}?${reportQuery(filters, page)}`);
      setReport(page > next.pages ? await commerceApi<ReceivablesReport>(`${endpoint}?${reportQuery(filters, next.pages)}`) : next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The receivables report could not be loaded.");
    } finally { setBusy(null); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void load(1);
  }

  async function download() {
    if (!canExport || busy || !report?.total) return;
    setBusy("export");
    setError("");
    try {
      const csv = await commerceDownload(`${endpoint}/export?${reportQuery(filters)}`);
      const url = URL.createObjectURL(csv);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "pikaanghana-receivables-report.csv";
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The receivables report could not be exported.");
    } finally { setBusy(null); }
  }

  return <section className="panel admin-commerce-report" aria-labelledby={title}>
    <details>
      <summary id={title}><CalendarClock aria-hidden="true" />Unsettled receipts and ageing</summary>
      <div className="admin-commerce-report-body" aria-busy={Boolean(busy)}>
        <p>Review verified gateway collections and delivered COD amounts awaiting reconciliation. Amounts are before provider fees. The report uses capture or delivery dates in India time and measures age as of today.</p>
        <form className="admin-commerce-report-filters" onSubmit={submit}>
          <label>From<input type="date" required value={filters.from} disabled={Boolean(busy)} onChange={event => update("from", event.target.value)} /></label>
          <label>Through<input type="date" required value={filters.to} disabled={Boolean(busy)} onChange={event => update("to", event.target.value)} /></label>
          <label>Receipt type<select value={filters.kind} disabled={Boolean(busy)} onChange={event => update("kind", event.target.value)}>
            <option value="">All types</option>
            {Object.entries(receivablesKinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <label>Age range<select value={filters.age} disabled={Boolean(busy)} onChange={event => update("age", event.target.value)}>
            <option value="">All ages</option>
            {Object.entries(receivablesAgeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <button className="primary" type="submit" disabled={Boolean(busy)}><RefreshCw aria-hidden="true" className={busy === "load" ? "spin" : ""} />{busy === "load" ? "Loading…" : "Run ageing report"}</button>
        </form>
        {error && <p role="alert" className="admin-commerce-report-error">{error}</p>}
        {report && <>
          <dl className="admin-commerce-report-metrics">
            {Object.entries(report.buckets).filter(([age]) => !filters.age || filters.age === age).map(([age, bucket]) => <div key={age}>
              <dt>{receivablesAgeLabels[age as keyof typeof receivablesAgeLabels]} · {bucket.count} verified</dt>
              <dd>Gateway {rupees(bucket.gatewayMinor)}</dd><dd>COD {rupees(bucket.codMinor)}</dd>
            </div>)}
          </dl>
          {report.reviewCount > 0 && <p>{report.reviewCount} {report.reviewCount === 1 ? "record needs" : "records need"} review. Unverified amounts are excluded from totals. Rows with an unknown event date use the order or payment creation date.</p>}
          <div className="admin-commerce-report-actions">
            <p role="status">{report.total ? `Showing ${(report.page - 1) * report.pageSize + 1}–${(report.page - 1) * report.pageSize + report.rows.length} of ${report.total} records. Age measured on ${report.measuredOn}.` : "No unsettled receipts match these filters."}</p>
            {report.pages > 1 && <>
              <button type="button" className="secondary" disabled={Boolean(busy) || report.page <= 1} onClick={() => void load(report.page - 1)}>Previous</button>
              <button type="button" className="secondary" disabled={Boolean(busy) || report.page >= report.pages} onClick={() => void load(report.page + 1)}>Next</button>
            </>}
            {canExport && report.total > 0 && <button className="secondary" type="button" disabled={Boolean(busy)} onClick={() => void download()}><Download aria-hidden="true" />{busy === "export" ? "Downloading…" : "Export ageing CSV"}</button>}
          </div>
          {report.rows.length > 0 && <div className="table-wrap admin-commerce-report-table" role="region" aria-label="Unsettled receipt rows" tabIndex={0}>
            <table>
              <thead><tr><th scope="col">Order</th><th scope="col">Type</th><th scope="col">Provider or courier</th><th scope="col">Receipt for</th><th scope="col">Reference date</th><th scope="col">Age</th><th scope="col">Unallocated amount</th><th scope="col">Review</th></tr></thead>
              <tbody>{report.rows.map(row => <tr key={`${row.kind}:${row.id}`}>
                <th scope="row">{row.orderNumber}</th><td>{receivablesKinds[row.kind]}</td><td>{row.source}</td><td>{scope[row.scope]}</td><td>{row.referenceDate}</td>
                <td>{row.ageDays === null ? "Unknown" : `${row.ageDays} d`}</td><td>{row.amountMinor === null ? "—" : rupees(row.amountMinor)}</td><td>{row.review ? receivablesReviewLabels[row.review] : "—"}</td>
              </tr>)}</tbody>
            </table>
          </div>}
        </>}
      </div>
    </details>
  </section>;
}
