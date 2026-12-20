import { useId, useState, type FormEvent } from "react";
import { Download, FileSpreadsheet, RefreshCw } from "lucide-react";
import { commerceApi, commerceDownload } from "@/lib/commerce-api";
import { returnReportStates, type ReturnReport as ReturnReportData } from "../../../../commerce-api/src/return-report-contract";
import { toQuery } from "./shared";
import "../admin-commerce-report.css";

const path = "/api/v1/admin/returns/report";
const filename = "pikaanghana-returns-report.csv";

function indiaDate(daysAgo: number) {
  return new Date(Date.now() + 330 * 60_000 - daysAgo * 86_400_000).toISOString().slice(0, 10);
}

export function ReturnReport({ canExport }: { canExport: boolean }) {
  const titleId = useId();
  const [filters, setFilters] = useState(() => ({ from: indiaDate(29), to: indiaDate(0), status: "" }));
  const [report, setReport] = useState<ReturnReportData | null>(null);
  const [busy, setBusy] = useState<"load" | "export" | null>(null);
  const [error, setError] = useState("");

  const change = (name: keyof typeof filters, value: string) => {
    setFilters(current => ({ ...current, [name]: value }));
    setReport(null);
    setError("");
  };
  const load = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setReport(null);
    setError("");
    if (!filters.from || !filters.to || filters.from > filters.to) {
      setError("Choose a start date on or before the end date.");
      return;
    }
    if (Date.parse(filters.to) - Date.parse(filters.from) >= 93 * 86_400_000) {
      setError("Choose a date range of up to 93 days.");
      return;
    }
    setBusy("load");
    try {
      setReport(await commerceApi<ReturnReportData>(`${path}${toQuery(filters)}`));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The return report could not be loaded.");
    } finally {
      setBusy(null);
    }
  };
  const download = async () => {
    if (!canExport || busy || !report) return;
    setBusy("export");
    setError("");
    try {
      const blob = await commerceDownload(`${path}/export${toQuery(filters)}`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The return report could not be downloaded.");
    } finally {
      setBusy(null);
    }
  };

  return <section className="panel admin-commerce-report" aria-labelledby={titleId}>
    <details>
      <summary id={titleId}><FileSpreadsheet aria-hidden="true" /> Return report</summary>
      <div className="admin-commerce-report-body" aria-busy={Boolean(busy)}>
        <p>Filter by the date a return was requested in India time and its current status.</p>
        <form className="admin-commerce-report-filters" onSubmit={event => void load(event)}>
          <label>From<input type="date" required disabled={Boolean(busy)} value={filters.from} onChange={event => change("from", event.target.value)} /></label>
          <label>Through<input type="date" required disabled={Boolean(busy)} value={filters.to} onChange={event => change("to", event.target.value)} /></label>
          <label>Return status<select value={filters.status} disabled={Boolean(busy)} onChange={event => change("status", event.target.value)}>
            <option value="">All statuses</option>
            {Object.entries(returnReportStates).map(([state, label]) => <option value={state} key={state}>{label}</option>)}
          </select></label>
          <button className="primary" type="submit" disabled={Boolean(busy)}><RefreshCw className={busy === "load" ? "spin" : ""} /> {busy === "load" ? "Loading…" : "Run report"}</button>
        </form>
        {error && <p role="alert" className="admin-commerce-report-error">{error}</p>}
        {report && <>
          <dl className="admin-commerce-report-metrics" aria-label="Return counts by current status">
            {report.states.map(state => <div key={state.state}><dt>{state.label}</dt><dd>{state.count}</dd></div>)}
          </dl>
          <div className="admin-commerce-report-actions">
            <p role="status">{report.total ? `${report.total} matching return ${report.total === 1 ? "request" : "requests"}.` : "No return requests match these filters."}</p>
            {canExport && report.total > 0 && <button className="secondary" type="button" disabled={Boolean(busy)} onClick={() => void download()}><Download /> {busy === "export" ? "Downloading…" : "Export report CSV"}</button>}
          </div>
        </>}
      </div>
    </details>
  </section>;
}
