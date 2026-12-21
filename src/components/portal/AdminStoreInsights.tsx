import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { BarChart3, ClipboardList, Download, RefreshCw } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { commerceApi, commerceDownload } from "@/lib/commerce-api";
import type { AnalysisMetrics } from "../../../commerce-api/src/commerce-analysis-contract";
import { dashboardWidgets, defaultDashboardWidgets, insightIntervals, type DashboardWidget, type StoreOperations, type StorePerformance, type StoreTraffic } from "../../../commerce-api/src/store-insights-contract";
import { settlementReportMoney } from "../../../commerce-api/src/settlement-report-contract";
import { orderStatusText } from "../store/OrderTrackingDetails";
import "./admin-commerce-report.css";
import "./admin-store-insights.css";

const count = (value: number) => value.toLocaleString("en-IN");
const price = (value: string | null) => value === null ? "—" : `₹${settlementReportMoney(value, true)}`;
const percent = (value: number | null) => value === null ? "—" : `${(value / 100).toFixed(2)}%`;
const dateDisplay = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const reportDay = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const formatDate = (value: string) => dateDisplay.format(new Date(value));
const errorText = (error: unknown) => error instanceof Error ? error.message : "The report could not be loaded.";
const dates = () => {
  const today = Date.now() + 330 * 60_000;
  return { from: new Date(today - 6 * 86_400_000).toISOString().slice(0, 10), to: new Date(today).toISOString().slice(0, 10) };
};

function ReportPanel({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return <section className="panel admin-commerce-report" aria-labelledby={id}>
    <details><summary id={id}><BarChart3 aria-hidden="true" />{label}</summary><div className="admin-commerce-report-body">{children}</div></details>
  </section>;
}

function Metrics({ rows }: { rows: [string, number | string][] }) {
  return <dl className="admin-commerce-report-metrics">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{typeof value === "number" ? count(value) : value}</dd></div>)}</dl>;
}

function SalesTrend({ report, financial }: { report: StorePerformance; financial?: AnalysisMetrics }) {
  const max = Math.max(1, ...report.periods.map(period => period.orders));
  const statuses = [...new Set(report.periods.flatMap(row => Object.keys(row.statuses)))].sort();
  const statusMax = Math.max(1, ...report.periods.flatMap(period => Object.values(period.statuses)));
  return <>
    <Metrics rows={[
      ["Accepted sales", report.totals.orders], ["Gross merchandise", price(report.totals.grossMinor)],
      ["Discounts", price(report.totals.discountsMinor)], ["Recorded refunds", price(report.totals.refundMinor)],
      ["Order receipts after refunds", price(report.totals.revenueMinor)], ["Average order at purchase", price(report.totals.averageOrderMinor)],
      ...(financial ? [["Net merchandise sales", price(financial.netSalesMinor)], ["Merchandise gross profit", price(financial.grossProfitMinor)]] as [string, string][] : []),
    ]} />
    <p>Sales use verified captures or completed COD orders, grouped by order placement in India time. Receipt totals include tax and delivery and reflect refunds recorded to date.</p>
    {financial && <p>Gross profit uses recorded merchandise cost and proportional refund allocation. Operating expenses remain outside this figure.</p>}
    {report.totals.reviewCount > 0 && <p>{report.totals.reviewCount} orders have refunds or payment evidence requiring review. The report does not assign those refunds to individual merchandise lines.</p>}
    <div className="table-wrap admin-commerce-report-table" role="region" aria-label="Sales and order trend" tabIndex={0}>
      <table><thead><tr><th scope="col">Period</th><th scope="col">Sales</th><th scope="col">Gross merchandise</th><th scope="col">After refunds</th>{statuses.map(status => <th key={status} scope="col">{status.toLowerCase().replaceAll("_", " ")}</th>)}</tr></thead>
        <tbody>{report.periods.map(period => <tr key={period.period}><th scope="row">{period.period}</th>
          <td><div className="insight-meter"><meter min={0} max={max} value={period.orders} aria-label={`${period.period} sales`} />{count(period.orders)}</div></td>
          <td>{price(period.grossMinor)}</td><td>{price(period.revenueMinor)}</td>{statuses.map(status => <td key={status}><div className="insight-meter">
            <meter min={0} max={statusMax} value={period.statuses[status] ?? 0} aria-label={`${period.period} ${status.toLowerCase().replaceAll("_", " ")} orders`} />{count(period.statuses[status] ?? 0)}
          </div></td>)}
        </tr>)}</tbody>
      </table>
    </div>
    <div className="store-insight-ranks">{([['Sales channel', report.ranks.channels], ['Delivery state', report.ranks.states]] as const).map(([label, rows]) => <section key={label}>
      <h3>{label}</h3>
      {rows.length ? <div className="table-wrap" role="region" aria-label={label} tabIndex={0}><table><thead><tr><th scope="col">{label}</th><th scope="col">Orders</th><th scope="col">Gross merchandise</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.name}><th scope="row">{row.name}</th><td>{count(row.orders)}</td><td>{price(row.grossMinor)}</td></tr>)}</tbody></table></div> : <p>No qualifying sales.</p>}
    </section>)}</div>
  </>;
}

function Customers({ report }: { report: StorePerformance }) {
  const max = Math.max(1, ...report.periods.map(period => period.newAccounts));
  return <>
    <Metrics rows={[["Registered customers", report.customers.registered], ["New accounts", report.customers.newAccounts],
      ["First-time buyers", report.customers.newBuyers], ["Repeat buyers", report.customers.returningBuyers], ["Repeat purchase rate", percent(report.customers.repeatBasisPoints)]]} />
    <p>Buyer metrics use signed-in orders. A repeat buyer had an earlier accepted order or placed more than one accepted order in the selected period.</p>
    <div className="table-wrap admin-commerce-report-table" role="region" aria-label="Customer growth" tabIndex={0}>
      <table><thead><tr><th scope="col">Period</th><th scope="col">New accounts</th></tr></thead><tbody>
        {report.periods.map(period => <tr key={period.period}><th scope="row">{period.period}</th><td><div className="insight-meter"><meter min={0} max={max} value={period.newAccounts} aria-label={`${period.period} new accounts`} />{count(period.newAccounts)}</div></td></tr>)}
      </tbody></table>
    </div>
  </>;
}

function Activity({ operations }: { operations: StoreOperations }) {
  return <div className="store-insight-ranks">
    {operations.customers && <section><h3>Recent customer registrations</h3>{operations.customers.length ? <ul>{operations.customers.map(row => <li key={row.id}>{row.displayName} · {formatDate(row.date)}</li>)}</ul> : <p>No customer registrations.</p>}</section>}
    {operations.activity && <section><h3>Recent staff activity</h3>{operations.activity.length ? <ul>{operations.activity.map(row => <li key={row.id}>{row.action.replaceAll(/[_.]/g, " ")}{row.actor ? ` · ${row.actor}` : ""} · {formatDate(row.date)}</li>)}</ul> : <p>No recorded staff activity.</p>}</section>}
  </div>;
}

export function AdminStoreInsights({ canReadAnalytics, quickActions }: { canReadAnalytics: boolean; quickActions?: ReactNode }) {
  const [selection, setSelection] = useState<DashboardWidget[]>(defaultDashboardWidgets);
  const [operations, setOperations] = useState<StoreOperations>();
  const [performance, setPerformance] = useState<StorePerformance>();
  const [financial, setFinancial] = useState<AnalysisMetrics>();
  const [range, setRange] = useState(dates);
  const [interval, setInterval] = useState<keyof typeof insightIntervals>("DAY");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [layoutLoaded, setLayoutLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    void commerceApi<StoreOperations>("/api/v1/admin/overview/operations").then(data => { if (active) setOperations(data); })
      .catch(reason => { if (active) setError(errorText(reason)); });
    if (canReadAnalytics) void commerceApi<{ widgets: DashboardWidget[] }>("/api/v1/admin/overview/layout").then(data => {
      if (active) { setSelection(data.widgets); setLayoutLoaded(true); }
    }).catch(reason => { if (active) setError(errorText(reason)); });
    return () => { active = false; };
  }, [canReadAnalytics, refresh]);

  useEffect(() => {
    if (!canReadAnalytics) return;
    let active = true;
    const query = new URLSearchParams({ ...dates(), interval: "DAY" });
    void commerceApi<StorePerformance>(`/api/v1/admin/analytics/store-performance?${query}`).then(data => { if (active) setPerformance(data); })
      .catch(reason => { if (active) setError(errorText(reason)); });
    void commerceApi<{ current: AnalysisMetrics }>(`/api/v1/admin/analytics/commerce-report?${new URLSearchParams({ ...dates(), group: "DAY" })}`)
      .then(data => { if (active) setFinancial(data.current); }).catch(() => { if (active) setFinancial(undefined); });
    return () => { active = false; };
  }, [canReadAnalytics]);

  async function report(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setFinancial(undefined);
    try {
      setPerformance(await commerceApi<StorePerformance>(`/api/v1/admin/analytics/store-performance?${new URLSearchParams({ ...range, interval })}`));
      const finance = await commerceApi<{ current: AnalysisMetrics }>(`/api/v1/admin/analytics/commerce-report?${new URLSearchParams({ ...range, group: "DAY" })}`).catch(() => null);
      if (finance?.current) setFinancial(finance.current);
    }
    catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  }

  async function save() {
    if (busy || !selection.length) return;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await commerceApi("/api/v1/admin/overview/layout", { method: "PUT", body: JSON.stringify({ widgets: selection }) });
      setStatus("Dashboard layout saved.");
    } catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  }

  const sales = selection.includes("SALES") && performance;
  const catalog = selection.includes("CATALOG") && operations?.catalog;
  const stock = selection.includes("ALERTS") && operations?.stock;
  const recentOrders = selection.includes("ACTIVITY") ? operations?.orders : null;
  const loadedWidgets = selection.filter(widget => {
    if (widget === "SALES" || widget === "CUSTOMERS") return Boolean(performance);
    if (widget === "CATALOG") return Boolean(operations?.catalog);
    if (widget === "ALERTS") return Boolean(operations);
    return Boolean(operations?.customers || operations?.activity);
  });

  return <>
    {(sales || catalog || stock) && <section className="dashboard-section" aria-label="Store snapshot">
      <h2>Store snapshot</h2>
      <dl className="dashboard-metrics">
        {sales && <>
          <div><dt>Accepted sales</dt><dd>{count(sales.totals.orders)}</dd></div>
          <div><dt>Receipts after refunds</dt><dd>{price(sales.totals.revenueMinor)}</dd></div>
        </>}
        {catalog && <div><dt>Active products</dt><dd>{count(catalog.active)}</dd></div>}
        {stock && <div><dt>Low-stock variants</dt><dd>{count(stock.low)}</dd></div>}
      </dl>
      {sales && <p className="dashboard-caption">Sales and receipts for {reportDay.formatRange(new Date(sales.from), new Date(sales.to))}</p>}
    </section>}
    {quickActions}
    {recentOrders && <section className="dashboard-section" aria-label="Recent orders">
      <div className="dashboard-section-heading">
        <h2>Recent orders</h2>
        <Link className="dashboard-text-link" to="/admin/$section" params={{ section: "orders" }}>View all orders</Link>
      </div>
      {recentOrders.length ? <ul className="panel dashboard-order-list">
        {recentOrders.slice(0, 5).map(order => <li key={order.id}>
          <Link to="/admin/$section" params={{ section: "orders" }} search={{ orderId: order.id }}>{order.label}</Link>
          <time dateTime={order.date}>{formatDate(order.date)}</time>
          <span className={`status ${order.status.toLowerCase()}`}>{orderStatusText(order.status)}</span>
        </li>)}
      </ul> : <p className="panel dashboard-order-empty">New orders will appear here.</p>}
    </section>}
    {status && <p role="status">{status}</p>}
    {error && <p role="alert" className="admin-commerce-report-error">{error}</p>}
    {!operations && !error && <p className="dashboard-caption" role="status">Loading store operations…</p>}
    {loadedWidgets.length > 0 && <section className="dashboard-section" aria-label="Store reports">
      <h2>Store reports</h2>
      <div className="dashboard-reports">
        {loadedWidgets.map(widget => {
          if (widget === "SALES" && performance) return <ReportPanel key={widget} label={dashboardWidgets[widget]}><SalesTrend report={performance} financial={financial} /></ReportPanel>;
          if (widget === "CUSTOMERS" && performance) return <ReportPanel key={widget} label={dashboardWidgets[widget]}><Customers report={performance} /></ReportPanel>;
          if (widget === "CATALOG" && operations?.catalog) return <ReportPanel key={widget} label={dashboardWidgets[widget]}><Metrics rows={[["Total products", operations.catalog.total], ["Active", operations.catalog.active], ["Draft", operations.catalog.draft], ["Archived", operations.catalog.archived]]} /></ReportPanel>;
          if (widget === "ALERTS" && operations) return <ReportPanel key={widget} label={dashboardWidgets[widget]}>
            {operations.stock && <><Metrics rows={[["Low stock", operations.stock.low], ["Out of stock", operations.stock.out]]} />
              {operations.stock.items.length > 0 && <ul>{operations.stock.items.map(row => <li key={row.id}>{row.sku} · {row.available} available · threshold {row.threshold}</li>)}</ul>}</>}
            <h3>Activity in the last 24 hours</h3>
            {operations.alerts.length > 0 ? <Metrics rows={operations.alerts.map(row => [row.kind, row.count])} /> : <p>No operational alerts in this period.</p>}
          </ReportPanel>;
          if (widget === "ACTIVITY" && operations) return <ReportPanel key={widget} label={dashboardWidgets[widget]}><Activity operations={operations} /></ReportPanel>;
          return null;
        })}
      </div>
    </section>}
    <ReportPanel label="Dashboard settings">
      {canReadAnalytics && <>
        <form className="admin-commerce-report-filters" onSubmit={event => void report(event)}>
          <label>From<input type="date" required value={range.from} onChange={event => setRange({ ...range, from: event.target.value })} /></label>
          <label>Through<input type="date" required value={range.to} onChange={event => setRange({ ...range, to: event.target.value })} /></label>
          <label>Group by<select value={interval} onChange={event => setInterval(event.target.value as keyof typeof insightIntervals)}>{Object.entries(insightIntervals).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
          <button className="primary" type="submit" disabled={busy}>Update dates</button>
        </form>
        {layoutLoaded && <fieldset className="store-insight-options" disabled={busy}><legend>Visible widgets</legend>{defaultDashboardWidgets.map(key => <label key={key}>
          <input type="checkbox" checked={selection.includes(key)} onChange={event => setSelection(value => event.target.checked ? [...value, key] : value.filter(item => item !== key))} /> {dashboardWidgets[key]}
        </label>)}<button className="secondary" type="button" disabled={!selection.length} onClick={() => void save()}>Save layout</button></fieldset>}
      </>}
      <button className="secondary" type="button" disabled={busy} onClick={() => { setError(""); setRefresh(value => value + 1); }}><RefreshCw aria-hidden="true" />Refresh operations</button>
    </ReportPanel>
  </>;
}

type Audit = { items: NonNullable<StoreOperations["activity"]>; page: number; pages: number; total: number };

export function AdminTrafficAndAudit({ canReadAudit, canExportAudit }: { canReadAudit: boolean; canExportAudit: boolean }) {
  const [range, setRange] = useState(dates);
  const [auditRange, setAuditRange] = useState(dates);
  const [traffic, setTraffic] = useState<StoreTraffic>();
  const [audit, setAudit] = useState<Audit>();
  const [resource, setResource] = useState("");
  const [auditKind, setAuditKind] = useState("");
  const [trafficError, setTrafficError] = useState("");
  const [auditError, setAuditError] = useState("");
  const [pending, setPending] = useState(false);

  async function loadTraffic(event: FormEvent) {
    event.preventDefault();
    setTrafficError("");
    setPending(true);
    try { setTraffic(await commerceApi<StoreTraffic>(`/api/v1/admin/analytics/traffic?${new URLSearchParams(range)}`)); }
    catch (reason) { setTrafficError(errorText(reason)); }
    finally { setPending(false); }
  }

  async function loadAudit(page = 1, download?: "csv" | "evidence") {
    setAuditError("");
    const query = new URLSearchParams({ page: String(page), ...(resource.trim() && { resource: resource.trim() }), ...(auditKind && { kind: auditKind }) });
    const url = "/api/v1/admin/audit-logs/report";
    try {
      if (!download) { setAudit(await commerceApi<Audit>(`${url}?${query}`)); return; }
      if (download === "evidence") {
        query.delete("page");
        query.delete("kind");
        query.set("from", auditRange.from);
        query.set("to", auditRange.to);
      }
      const endpoint = download === "evidence" ? "evidence" : "export";
      const blob = await commerceDownload(`${url}/${endpoint}?${query}`);
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href;
      link.download = download === "evidence" ? `pikaanghana-audit-evidence-${auditRange.from}-${auditRange.to}.json` : "pikaanghana-audit-report.csv";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch (reason) { setAuditError(errorText(reason)); }
  }

  return <>
    <ReportPanel label="Store traffic and checkout funnel">
      <p>Counts cover consenting browsers on the local storefront, with one event of each type per session per day. Checkout activity waits at least one full calendar day before it is counted as abandoned.</p>
      <form className="admin-commerce-report-filters" onSubmit={event => void loadTraffic(event)}>
        <label>From<input type="date" required value={range.from} onChange={event => setRange({ ...range, from: event.target.value })} /></label>
        <label>Through<input type="date" required value={range.to} onChange={event => setRange({ ...range, to: event.target.value })} /></label>
        <button className="primary" disabled={pending} type="submit">Run traffic report</button>
      </form>
      {trafficError && <p role="alert">{trafficError}</p>}
      {traffic && <Metrics rows={[["Visitors", traffic.visitors], ["Sessions", traffic.sessions], ["Sessions with a purchase", traffic.purchases], ["Conversion rate", percent(traffic.conversionBasisPoints)], ["Cart sessions", traffic.carts], ["Checkout sessions", traffic.checkouts], ["Abandoned carts", traffic.abandonedCarts], ["Abandoned checkouts", traffic.abandonedCheckouts], ["Search sessions", traffic.searches], ["Sessions with no results", traffic.noResults]]} />}
    </ReportPanel>
    {canReadAudit && <ReportPanel label="Audit activity and export">
      <form className="admin-commerce-report-filters" onSubmit={event => { event.preventDefault(); void loadAudit(); }}>
        <label>Resource<input value={resource} onChange={event => { setResource(event.target.value); setAudit(undefined); }} maxLength={45} placeholder="order" /></label>
        <label>Event type<select value={auditKind} onChange={event => { setAuditKind(event.target.value); setAudit(undefined); }}><option value="">All events</option><option value="ACCESS">Sensitive data access</option><option value="EXPORT">Exports</option><option value="CHANGE">Changes and other events</option></select></label>
        <button className="primary" type="submit"><ClipboardList aria-hidden="true" />Load activity</button>
        {canExportAudit && <button className="secondary" type="button" onClick={() => void loadAudit(1, "csv")}><Download aria-hidden="true" />Download CSV</button>}
      </form>
      {canExportAudit && <form className="admin-commerce-report-filters" onSubmit={event => { event.preventDefault(); void loadAudit(1, "evidence"); }}>
        <label>Evidence from<input type="date" required value={auditRange.from} onChange={event => setAuditRange({ ...auditRange, from: event.target.value })} /></label>
        <label>Evidence through<input type="date" required min={auditRange.from} value={auditRange.to} onChange={event => setAuditRange({ ...auditRange, to: event.target.value })} /></label>
        <button className="secondary" type="submit"><Download aria-hidden="true" />Download compliance evidence</button>
      </form>}
      {auditError && <p role="alert">{auditError}</p>}
      {audit && (audit.items.length ? <ul>{audit.items.map(row => <li key={row.id}>{row.action} · {row.resource} · {formatDate(row.date)}</li>)}</ul> : <p>No audit activity matches this filter.</p>)}
      {audit && audit.pages > 1 && <div className="admin-commerce-report-actions"><button className="secondary" disabled={audit.page <= 1} onClick={() => void loadAudit(audit.page - 1)}>Previous</button><span>Page {audit.page} of {audit.pages}</span><button className="secondary" disabled={audit.page >= audit.pages} onClick={() => void loadAudit(audit.page + 1)}>Next</button></div>}
    </ReportPanel>}
  </>;
}
