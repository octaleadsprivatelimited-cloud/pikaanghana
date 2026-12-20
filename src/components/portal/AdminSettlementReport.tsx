import { useId, useState, type FormEvent } from "react";
import { Download, FileSpreadsheet, RefreshCw } from "lucide-react";
import { commerceApi, commerceDownload } from "@/lib/commerce-api";
import {
  settlementReportBankStatuses, settlementReportKinds, settlementReportMoney, settlementReportStatuses,
  type SettlementReport, type SettlementReportKind, type SettlementReportTotals,
} from "../../../commerce-api/src/settlement-report-contract";
import "./admin-commerce-report.css";

const endpoint = "/api/v1/admin/payments/settlement-report";
const calendarDay = 86_400_000;
const indiaOffset = 330 * 60_000;
const reportKinds = Object.keys(settlementReportKinds) as SettlementReportKind[];
const rupees = (minor: string) => `₹${settlementReportMoney(minor, true)}`;
const amountOrDash = (minor: string | null) => minor === null ? "—" : rupees(minor);

type Filters = { from: string; to: string; kind: string; status: string };
function initialFilters(): Filters {
  const today = Date.now() + indiaOffset;
  return { from: new Date(today - 29 * calendarDay).toISOString().slice(0, 10), to: new Date(today).toISOString().slice(0, 10), kind: "", status: "" };
}

function search(filters: Filters, page?: number) {
  const query = new URLSearchParams({ from: filters.from, to: filters.to });
  if (filters.kind) query.set("kind", filters.kind);
  if (filters.status) query.set("status", filters.status);
  if (page) query.set("page", String(page));
  return query;
}

function SettlementTotals({ kind, totals }: { kind: SettlementReportKind; totals: SettlementReportTotals }) {
  return <div>
    <h3>{kind === "GATEWAY" ? "Gateway payouts" : "COD remittances"}</h3>
    <dl className="admin-commerce-report-metrics">
      <div><dt>{kind === "GATEWAY" ? "Gross captures" : "Gross COD collections"}</dt><dd>{rupees(totals.grossMinor)}</dd></div>
      {kind === "GATEWAY" && <div><dt>Reported refunds</dt><dd>{rupees(totals.refundsMinor)}</dd></div>}
      <div><dt>Reported fees</dt><dd>{rupees(totals.feesMinor)}</dd></div>
      <div><dt>Expected net</dt><dd>{rupees(totals.expectedMinor)}</dd></div>
      <div><dt>Reported net</dt><dd>{rupees(totals.reportedMinor)}</dd></div>
      <div><dt>Bank confirmed</dt><dd>{rupees(totals.bankConfirmedMinor)} across {totals.matchedCount}</dd></div>
      <div><dt>Reconciled</dt><dd>{rupees(totals.reconciledMinor)} across {totals.reconciledCount}</dd></div>
      <div><dt>Needs review</dt><dd>{rupees(totals.reviewMinor)} across {totals.reviewCount}</dd></div>
      <div><dt>Reported shortfall</dt><dd>{rupees(totals.shortfallMinor)}</dd></div>
      <div><dt>Reported excess</dt><dd>{rupees(totals.excessMinor)}</dd></div>
    </dl>
    <p>{totals.awaitingBankCount} awaiting bank match · {totals.manualCount} manual or historical · {totals.discrepancyCount} with amount differences</p>
  </div>;
}

export function AdminSettlementReport({ canExport }: { canExport: boolean }) {
  const title = useId();
  const [filters, setFilters] = useState(initialFilters);
  const [report, setReport] = useState<SettlementReport | null>(null);
  const [busy, setBusy] = useState<"load" | "export" | null>(null);
  const [error, setError] = useState("");

  function update(field: keyof Filters, value: string) {
    setFilters(current => ({ ...current, [field]: value }));
    setReport(null);
    setError("");
  }

  async function load(page: number) {
    if (busy) return;
    setError("");
    const days = (Date.parse(filters.to) - Date.parse(filters.from)) / calendarDay + 1;
    if (!(days >= 1 && days <= 93)) {
      setError("Choose a date range of up to 93 days.");
      return;
    }
    setBusy("load");
    try {
      const next = await commerceApi<SettlementReport>(`${endpoint}?${search(filters, page)}`);
      setReport(page > next.pages ? await commerceApi<SettlementReport>(`${endpoint}?${search(filters, next.pages)}`) : next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The settlement report could not be loaded.");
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
      const csv = await commerceDownload(`${endpoint}/export?${search(filters)}`);
      const url = URL.createObjectURL(csv);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "pikaanghana-settlement-report.csv";
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The settlement report could not be exported.");
    } finally { setBusy(null); }
  }

  return <section className="panel admin-commerce-report" aria-labelledby={title}>
    <details>
      <summary id={title}><FileSpreadsheet aria-hidden="true" />Settlement report</summary>
      <div className="admin-commerce-report-body" aria-busy={Boolean(busy)}>
        <p>Filter by gateway payout or courier remittance date. Expected net comes from statement lines and fees. Bank-confirmed amounts come from linked bank transactions.</p>
        <form className="admin-commerce-report-filters" onSubmit={submit}>
          <label>From<input type="date" required disabled={Boolean(busy)} value={filters.from} onChange={event => update("from", event.target.value)} /></label>
          <label>Through<input type="date" required disabled={Boolean(busy)} value={filters.to} onChange={event => update("to", event.target.value)} /></label>
          <label>Settlement type<select disabled={Boolean(busy)} value={filters.kind} onChange={event => update("kind", event.target.value)}>
            <option value="">All types</option>
            {reportKinds.map(kind => <option key={kind} value={kind}>{settlementReportKinds[kind]}</option>)}
          </select></label>
          <label>Review status<select disabled={Boolean(busy)} value={filters.status} onChange={event => update("status", event.target.value)}>
            <option value="">All statuses</option>
            {Object.entries(settlementReportStatuses).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
          </select></label>
          <button className="primary" type="submit" disabled={Boolean(busy)}><RefreshCw aria-hidden="true" className={busy === "load" ? "spin" : ""} />{busy === "load" ? "Loading…" : "Run settlement report"}</button>
        </form>
        {error && <p role="alert" className="admin-commerce-report-error">{error}</p>}
        {report && <>
          {reportKinds.filter(kind => report.totals[kind].count).map(kind => <SettlementTotals key={kind} kind={kind} totals={report.totals[kind]} />)}
          <div className="admin-commerce-report-actions">
            <p role="status">{report.total ? `Showing ${(report.page - 1) * report.pageSize + 1}–${(report.page - 1) * report.pageSize + report.rows.length} of ${report.total} statements.` : "No settlement statements match these filters."}</p>
            {report.pages > 1 && <>
              <button type="button" className="secondary" disabled={Boolean(busy) || report.page <= 1} onClick={() => void load(report.page - 1)}>Previous</button>
              <button type="button" className="secondary" disabled={Boolean(busy) || report.page >= report.pages} onClick={() => void load(report.page + 1)}>Next</button>
            </>}
            {canExport && report.total > 0 && <button type="button" className="secondary" disabled={Boolean(busy)} onClick={() => void download()}>
              <Download aria-hidden="true" />{busy === "export" ? "Downloading…" : "Export settlement CSV"}
            </button>}
          </div>
          {report.rows.length > 0 && <div className="table-wrap admin-commerce-report-table" role="region" aria-label="Settlement report rows" tabIndex={0}>
            <table>
              <thead><tr><th scope="col">Reference</th><th scope="col">Type</th><th scope="col">Provider or courier</th><th scope="col">Statement date</th><th scope="col">Status</th><th scope="col">Bank evidence</th><th scope="col">Bank reference</th><th scope="col">Bank booked</th><th scope="col">Expected net</th><th scope="col">Reported net</th><th scope="col">Bank confirmed</th><th scope="col">Reported difference</th></tr></thead>
              <tbody>{report.rows.map(row => <tr key={`${row.kind}:${row.id}`}>
                <th scope="row">{row.reference}</th><td>{settlementReportKinds[row.kind]}</td><td>{row.source}</td><td>{row.date}</td>
                <td>{settlementReportStatuses[row.status]}</td><td>{settlementReportBankStatuses[row.bankStatus]}</td><td>{row.bankReference ?? "—"}</td><td>{row.bookedDate ?? "—"}</td>
                <td>{rupees(row.expectedMinor)}</td><td>{rupees(row.reportedMinor)}</td><td>{amountOrDash(row.bankConfirmedMinor)}</td><td>{rupees(row.differenceMinor)}</td>
              </tr>)}</tbody>
            </table>
          </div>}
        </>}
      </div>
    </details>
  </section>;
}
