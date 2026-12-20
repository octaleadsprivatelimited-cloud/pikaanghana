import { useEffect, useState, type FormEvent } from "react";
import { BarChart3, Download } from "lucide-react";
import { commerceApi, commerceDownload } from "@/lib/commerce-api";
import { reportFormats, reportGroups, type AnalysisFormat, type AnalysisMetrics, type AnalysisQuery, type AnalysisResult, type LocalReportSchedule, type ReportGroup } from "../../../commerce-api/src/commerce-analysis-contract";
import { settlementReportMoney } from "../../../commerce-api/src/settlement-report-contract";
import "./admin-commerce-report.css";

type Preview = AnalysisResult & { rowCount: number; schedulingAvailable: boolean };
const path = "/api/v1/admin/analytics/commerce-report";
const errorText = (reason: unknown) => reason instanceof Error ? reason.message : "This report is temporarily unavailable.";
const money = (value: string | null) => value === null ? "Unavailable" : `₹${settlementReportMoney(value, true)}`;
const number = (value: number) => value.toLocaleString("en-IN");
const initialRange = () => {
  const now = Date.now() + 330 * 60_000;
  return { from: new Date(now - 6 * 86_400_000).toISOString().slice(0, 10), to: new Date(now).toISOString().slice(0, 10) };
};
const date = (value: string) => new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

function reportMetrics(report: AnalysisResult): Array<[string, string]> {
  const row = report.current;
  if (report.inventoryLive) return [["Units on hand", number(row.stockOnHand)], ["Reserved units", number(row.stockReserved)], ["Units available", number(row.stockAvailable)]];
  return [
    ["Gross merchandise", money(row.grossMinor)], ["Net merchandise", money(row.netSalesMinor)], ["Order receipts", money(row.revenueMinor)],
    ["Historical COGS", money(row.costMinor)], ["Merchandise gross profit", money(row.grossProfitMinor)], ["Confirmed refunds", money(row.refundMinor)],
    ["First-time buyers", number(row.firstTimeBuyers)], ["Repeat buyers", number(row.repeatBuyers)],
    ["Purchasing accounts’ lifetime receipts", money(report.realizedLifetimeMinor)],
  ];
}

function rowsTable(report: Preview) {
  const details: Array<[string, (metric: AnalysisMetrics) => string]> = report.inventoryLive
    ? [["On hand", row => number(row.stockOnHand)], ["Reserved", row => number(row.stockReserved)], ["Available", row => number(row.stockAvailable)]]
    : [["Orders", row => number(row.orders)], ["Units", row => number(row.units)], ["Gross merchandise", row => money(row.grossMinor)],
      ["Net merchandise", row => money(row.netSalesMinor)], ["Receipts", row => money(row.revenueMinor)], ["Prior receipts", row => money(row.revenueMinor)],
      ["Discounts", row => money(row.discountMinor)], ["Shipping charged", row => money(row.shippingMinor)], ["Gross profit", row => money(row.grossProfitMinor)]];
  return <div className="table-wrap admin-commerce-report-table" role="region" aria-label="Report groups" tabIndex={0}>
    <table><thead><tr><th scope="col">{reportGroups[report.query.group]}</th>{details.map(([label]) => <th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{report.rows.map(row => <tr key={row.key}><th scope="row">{row.label}</th>{details.map(([label, view]) => <td key={label}>{view(label === "Prior receipts" ? row.previous : row.current)}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}

async function download(url: string, name: string) {
  const blob = await commerceDownload(url);
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

type Common = { canExport: boolean; canReadCustomers: boolean; canReadInventory: boolean };

export function AdminCommerceAnalysis({ canExport, canReadCustomers, canReadInventory }: Common) {
  const [query, setQuery] = useState<AnalysisQuery>(() => ({ ...initialRange(), group: "DAY" }));
  const [format, setFormat] = useState<AnalysisFormat>("csv");
  const [report, setReport] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const groups = (Object.keys(reportGroups) as ReportGroup[]).filter(group =>
    (canReadCustomers || !["CUSTOMER", "ACQUISITION"].includes(group)) && (canReadInventory || group !== "INVENTORY"));
  const updateQuery = <K extends keyof AnalysisQuery>(key: K, value: AnalysisQuery[K]) => setQuery(current => ({ ...current, [key]: value }));

  async function run(event: FormEvent) {
    event.preventDefault();
    setError(""); setBusy(true);
    try { setReport(await commerceApi<Preview>(`${path}?${new URLSearchParams(query)}`)); }
    catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  }

  async function exportReport() {
    if (!report) return;
    setBusy(true); setError("");
    try { await download(`${path}/export?${new URLSearchParams({ ...report.query, format })}`, `pikaanghana-commerce-report.${format}`); }
    catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  }

  return <section className="panel admin-commerce-report" aria-label="Commerce report builder">
    <details open><summary><BarChart3 aria-hidden="true" />Commerce report builder</summary><div className="admin-commerce-report-body">
      <form className="admin-commerce-report-filters" onSubmit={event => void run(event)}>
        <label>From<input type="date" required value={query.from} onChange={event => updateQuery("from", event.target.value)} /></label>
        <label>Through<input type="date" required value={query.to} onChange={event => updateQuery("to", event.target.value)} /></label>
        <label>Group report by<select value={query.group} onChange={event => updateQuery("group", event.target.value as ReportGroup)}>
          {groups.map(group => <option key={group} value={group}>{reportGroups[group]}</option>)}</select></label>
        <button className="primary" type="submit" disabled={busy}>{busy ? "Working…" : "Run report"}</button>
      </form>
      {error && <p role="alert" className="admin-commerce-report-error">{error}</p>}
      {report && <>
        <p>Selected dates {report.query.from} through {report.query.to}. Comparison dates {report.previous.from} through {report.previous.to}. All dates use India time.</p>
        <dl className="admin-commerce-report-metrics">{reportMetrics(report).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        {!report.inventoryLive && <>
          <p>Merchandise refunds are allocated by order value. Gross profit excludes overhead, merchant shipping cost and payment fees.</p>
          {(report.current.missingCostUnits > 0 || report.current.evidenceReview > 0) && <p>{number(report.current.missingCostUnits)} units with missing historical cost · {number(report.current.evidenceReview)} orders with conflicting financial evidence.</p>}
        </>}
        {report.currentMembership && <p>Collections use current membership. A product can be included in multiple collection rows.</p>}
        {report.inventoryLive && <p>Inventory counts are current and have no prior-period stock comparison.</p>}
        {report.rows.length ? rowsTable(report) : <p>No qualifying records.</p>}
        {report.rowCount > report.rows.length && <p>Showing {number(report.rows.length)} of {number(report.rowCount)} rows. The download includes all rows.</p>}
        {canExport && <div className="admin-commerce-report-filters">
          <label>Download format<select value={format} onChange={event => setFormat(event.target.value as AnalysisFormat)}>{Object.entries(reportFormats).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <button className="secondary" type="button" disabled={busy} onClick={() => void exportReport()}><Download aria-hidden="true" />Download report</button>
        </div>}
        {canExport && report.schedulingAvailable && <ReportSchedules groups={groups} />}
      </>}
    </div></details>
  </section>;
}

function ReportSchedules({ groups }: { groups: ReportGroup[] }) {
  const url = `${path}/schedules`;
  const [items, setItems] = useState<LocalReportSchedule[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void commerceApi<LocalReportSchedule[]>(url).then(rows => { if (active) setItems(rows); }, reason => { if (active) setError(errorText(reason)); });
    return () => { active = false; };
  }, [url]);

  async function action(method: string, suffix: string, body?: object) {
    setBusy(true); setError(""); setMessage("");
    try {
      await commerceApi(`${url}${suffix}`, { method, ...(body && { body: JSON.stringify(body) }) });
      setItems(await commerceApi<LocalReportSchedule[]>(url));
      setMessage("Local schedule updated.");
    } catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  }

  function schedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    void action("POST", "", Object.fromEntries(values));
  }

  return <section aria-label="Scheduled report delivery">
    <h3>Scheduled reports</h3>
    <p>Reports are generated at 6:00 a.m. India time while the local API is running. The latest file is available here for download.</p>
    <form className="admin-commerce-report-filters" onSubmit={schedule}>
      <label>Name<input name="label" required minLength={2} maxLength={60} /></label>
      <label>Group<select name="group">{groups.map(group => <option key={group} value={group}>{reportGroups[group]}</option>)}</select></label>
      <label>Cadence<select name="cadence"><option value="DAILY">Daily</option><option value="WEEKLY">Weekly</option></select></label>
      <label>Format<select name="format">{Object.entries(reportFormats).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <button type="submit" className="secondary" disabled={busy}>Schedule report</button>
    </form>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
    <button className="secondary" type="button" disabled={busy} onClick={() => void commerceApi<LocalReportSchedule[]>(url).then(setItems, reason => setError(errorText(reason)))}>Refresh schedules</button>
    {items.length > 0 && <ul>{items.map(item => <li key={item.id}>
      <strong>{item.label}</strong> · {reportGroups[item.group]} · {item.active ? `next run ${date(item.nextRunAt)}` : "paused"}
      {item.failed && " · Last run failed"}
      <div className="admin-commerce-report-filters">
        <button className="secondary" type="button" disabled={busy} onClick={() => void action("PATCH", `/${item.id}`, { active: !item.active })}>{item.active ? "Pause" : "Resume"}</button>
        <button className="secondary" type="button" disabled={busy} onClick={() => void action("DELETE", `/${item.id}`)}>Remove</button>
        {item.artifactDate && <button className="secondary" type="button" disabled={busy} onClick={() => void download(`${url}/${item.id}/download`, `pikaanghana-report-${item.artifactDate}.${item.format}`).catch(reason => setError(errorText(reason)))}>Download latest report</button>}
      </div>
    </li>)}</ul>}
  </section>;
}
