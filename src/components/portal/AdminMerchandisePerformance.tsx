import { useId, useState, type FormEvent } from "react";
import { ChartNoAxesCombined, RefreshCw } from "lucide-react";
import { commerceApi } from "@/lib/commerce-api";
import {
  merchandiseDirections, merchandiseGroups, merchandiseRanks,
  type MerchandisePerformance,
} from "../../../commerce-api/src/merchandise-performance-contract";
import { settlementReportMoney } from "../../../commerce-api/src/settlement-report-contract";
import "./admin-commerce-report.css";

const endpoint = "/api/v1/admin/analytics/merchandise-performance";
const day = 86_400_000;
const count = new Intl.NumberFormat("en-IN");
const rupees = (minor: string) => `₹${settlementReportMoney(minor, true)}`;

function initialFilters() {
  const today = Date.now() + 330 * 60_000;
  return {
    from: new Date(today - 29 * day).toISOString().slice(0, 10),
    to: new Date(today).toISOString().slice(0, 10), group: "COLLECTION", rank: "GROSS", direction: "TOP",
  };
}

export function AdminMerchandisePerformance() {
  const title = useId();
  const [filters, setFilters] = useState(initialFilters);
  const [report, setReport] = useState<MerchandisePerformance | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const update = (field: keyof typeof filters, value: string) => {
    setFilters(current => ({ ...current, [field]: value }));
    setReport(null);
    setError("");
  };

  const load = async (page: number) => {
    if (busy) return;
    const duration = Date.parse(filters.to) - Date.parse(filters.from);
    if (!(duration >= 0 && duration < 93 * day)) {
      setError("Choose a date range of up to 93 days.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const parameters = new URLSearchParams({ ...filters, page: String(page) });
      setReport(await commerceApi<MerchandisePerformance>(`${endpoint}?${parameters}`));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Merchandise performance could not be loaded.");
    } finally { setBusy(false); }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void load(1);
  };

  return <section className="panel admin-commerce-report" aria-labelledby={title}>
    <details>
      <summary id={title}><ChartNoAxesCombined aria-hidden="true" />Merchandise performance</summary>
      <div className="admin-commerce-report-body" aria-busy={busy}>
        <p>Compare orders placed in India time with the preceding period of equal length. Orders qualify after verified online payment or completed COD delivery. Gross merchandise uses checkout prices and quantities before discounts, returns, tax and shipping.</p>
        <form className="admin-commerce-report-filters" onSubmit={submit}>
          <label>From<input type="date" value={filters.from} onChange={event => update("from", event.target.value)} required disabled={busy} /></label>
          <label>Through<input type="date" value={filters.to} onChange={event => update("to", event.target.value)} required disabled={busy} /></label>
          <label>Group by<select value={filters.group} onChange={event => update("group", event.target.value)} disabled={busy}>
            {Object.entries(merchandiseGroups).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <label>Rank by<select value={filters.rank} onChange={event => update("rank", event.target.value)} disabled={busy}>
            {Object.entries(merchandiseRanks).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <label>Order<select value={filters.direction} onChange={event => update("direction", event.target.value)} disabled={busy}>
            {Object.entries(merchandiseDirections).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <button className="primary" type="submit" disabled={busy}><RefreshCw aria-hidden="true" className={busy ? "spin" : ""} />{busy ? "Loading…" : "Compare periods"}</button>
        </form>
        {error && <p className="admin-commerce-report-error" role="alert">{error}</p>}
        {report && <>
          <div className="table-wrap admin-commerce-report-table" role="region" aria-label="Period totals" tabIndex={0}>
            <table><thead><tr><th scope="col">Order placement dates</th><th scope="col">Gross merchandise</th><th scope="col">Units</th><th scope="col">Orders</th><th scope="col">Paid online</th><th scope="col">Delivered COD</th></tr></thead>
              <tbody>{([report.current, report.previous] as const).map((period, index) => <tr key={period.from}>
                <th scope="row">{index === 0 ? "Selected" : "Previous"} · {period.from} to {period.to}</th><td>{rupees(period.grossMinor)}</td><td>{count.format(period.units)}</td>
                <td>{count.format(period.orders)}</td><td>{count.format(period.gatewayOrders)}</td><td>{count.format(period.codOrders)}</td>
              </tr>)}</tbody>
            </table>
          </div>
          {report.current.orders === 0 && report.previous.orders === 0 ? <p role="status">No qualifying orders were placed in either period.</p> : <>
            <p>Collections reflect current catalog assignments. The rankings include groups with qualifying sales in either period.</p>
            <div className="table-wrap admin-commerce-report-table" role="region" aria-label="Merchandise rankings" tabIndex={0}>
              <table><thead><tr><th scope="col">{report.group === "PRODUCT" ? "Product" : "Collection"}</th>{report.group === "PRODUCT" && <th scope="col">Current collection</th>}
                <th scope="col">Selected gross</th><th scope="col">Previous gross</th><th scope="col">Selected units</th><th scope="col">Previous units</th></tr></thead>
                <tbody>{report.rows.map(row => <tr key={row.id}><th scope="row">{row.name}</th>{report.group === "PRODUCT" && <td>{row.collection}</td>}
                  <td>{rupees(row.current.grossMinor)}</td><td>{rupees(row.previous.grossMinor)}</td><td>{count.format(row.current.units)}</td><td>{count.format(row.previous.units)}</td>
                </tr>)}</tbody>
              </table>
            </div>
            {report.pages > 1 && <div className="admin-commerce-report-actions">
              <button className="secondary" type="button" disabled={busy || report.page <= 1} onClick={() => void load(report.page - 1)}>Previous page</button>
              <span role="status">Page {report.page} of {report.pages}</span>
              <button className="secondary" type="button" disabled={busy || report.page >= report.pages} onClick={() => void load(report.page + 1)}>Next page</button>
            </div>}
          </>}
        </>}
      </div>
    </details>
  </section>;
}
