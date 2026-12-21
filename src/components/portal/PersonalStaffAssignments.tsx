import { useCallback, useEffect, useState } from "react";
import { PersonalStaffReturns } from "./PersonalStaffReturns";
import { commerceApi } from "@/lib/commerce-api";
import { canReadAssignedOrders, type StaffAssignedCustomer, type StaffAssignedOrders, type StaffAssignmentOverview, type StaffPerformance } from "../../../commerce-api/src/local-staff-contract";
import "./admin-pos-workspace.css";

const statusName = (status: string) => status.toLowerCase().replaceAll("_", " ");
const errorMessage = (failure: unknown) => failure instanceof Error ? failure.message : "The staff request could not be completed.";
const indiaDay = (value: number) => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
}).format(value);
const dates = () => {
  const now = Date.now();
  return { from: indiaDay(now - 29 * 86_400_000), through: indiaDay(now) };
};
const get = <T,>(route: string, params: Record<string, string>) => commerceApi<T>(`/api/v1/staff/${route}?${new URLSearchParams(params)}`);
type Query = { search: string; status: string; page: number };

function AssignedOrders() {
  const [query, setQuery] = useState<Query>({ search: "", status: "", page: 1 });
  const [data, setData] = useState<StaffAssignedOrders>();
  const [overview, setOverview] = useState<StaffAssignmentOverview>();
  const [overviewError, setOverviewError] = useState("");
  const [profile, setProfile] = useState<StaffAssignedCustomer>();
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [profileError, setProfileError] = useState("");
  useEffect(() => {
    let active = true;
    const filters = { search: query.search, page: String(query.page), ...(query.status && { status: query.status }) };
    void get<StaffAssignedOrders>("assigned-orders", filters).then(result => {
      if (active) { setData(result); setError(""); }
    }).catch(failure => { if (active) setError(errorMessage(failure)); });
    return () => { active = false; };
  }, [query]);
  useEffect(() => {
    let active = true;
    void get<StaffAssignmentOverview>("assignment-overview", {}).then(result => { if (active) setOverview(result); })
      .catch(failure => { if (active) setOverviewError(errorMessage(failure)); });
    return () => { active = false; };
  }, []);
  const showProfile = (customerId: string) => {
    setProfileError("");
    if (selected !== customerId) { setProfile(undefined); setSelected(customerId); }
  };
  useEffect(() => {
    let active = true;
    if (selected) void get<StaffAssignedCustomer>("assigned-customer", { customerId: selected }).then(result => {
      if (active) { setProfile(result); setProfileError(""); }
    }).catch(failure => { if (active) setProfileError(errorMessage(failure)); });
    return () => { active = false; };
  }, [selected]);
  return <section className="pos-panel" aria-label="Assigned orders">
    <h3>My assigned orders</h3>
    {overviewError && <p role="alert">{overviewError}</p>}
    {overview && <div className="pos-fields">
      <details><summary>Assigned products ({overview.productCount})</summary>
        {overview.products.length ? <ul>{overview.products.map(product => <li key={product.id}>{product.name} · {product.title} · {product.sku}</li>)}</ul> : <p>No assigned products.</p>}
        {overview.productCount > overview.products.length && <p>Showing {overview.products.length}. Search assigned orders by product or SKU for more.</p>}
      </details>
      {overview.customerCount !== null && <details><summary>Assigned customers ({overview.customerCount})</summary>
        {overview.customers.length ? <ul>{overview.customers.map(customer => <li key={customer.id}>
          <button className="secondary" type="button" onClick={() => showProfile(customer.id)}>{customer.name}</button>
        </li>)}</ul> : <p>No assigned customers.</p>}
        {overview.customerCount > overview.customers.length && <p>Showing {overview.customers.length}. Use assigned orders to open other linked profiles.</p>}
      </details>}
    </div>}
    <form onSubmit={event => {
      event.preventDefault();
      const values = new FormData(event.currentTarget);
      setQuery({ search: String(values.get("search") ?? "").trim(), status: String(values.get("status") ?? ""), page: 1 });
    }}>
      <div className="pos-fields">
        <label>Order number, product or SKU<input type="search" name="search" maxLength={100} /></label>
        <label>Order status<select name="status">
          <option value="">Any status</option>
          {data?.statuses.map(status => <option value={status} key={status}>{statusName(status)}</option>)}
        </select></label>
      </div>
      <button className="secondary">Search assigned orders</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {!data && !error && <p role="status">Loading assigned orders…</p>}
    {data && (data.orders.length ? <>
      <p role="status">{data.count} assigned order{data.count === 1 ? "" : "s"}</p>
      {data.orders.map(order => <details key={order.id}><summary>{order.number} · {statusName(order.status)} · {order.currency} {order.total}</summary>
        <ul>{order.items.map(item => <li key={item.id}>{item.quantity} × {item.name} · {item.sku}</li>)}</ul>
        {order.customer && <button type="button" className="secondary" onClick={() => showProfile(order.customer!.id)}>View customer profile · {order.customer.name}</button>}
      </details>)}
      {data.pages > 1 && <nav aria-label="Assigned orders pages" className="pos-actions">
        <button type="button" className="secondary" disabled={data.page <= 1} onClick={() => setQuery({ ...query, page: data.page - 1 })}>Previous</button>
        <span>Page {data.page} of {data.pages}</span>
        <button type="button" className="secondary" disabled={data.page >= data.pages} onClick={() => setQuery({ ...query, page: data.page + 1 })}>Next</button>
      </nav>}
    </> : <p>No assigned orders match these filters.</p>)}
    {profileError && <p role="alert">{profileError}</p>}
    {profile && <article className="pos-sale" aria-label="Assigned customer profile">
      <header><strong>{profile.name}</strong><button className="secondary" type="button" onClick={() => { setSelected(""); setProfile(undefined); }}>Close profile</button></header>
      <p>{[profile.email, profile.phone].filter(Boolean).join(" · ") || "No contact details saved"}</p>
      <h4>Assigned order history</h4>
      <ul>{profile.orders.map(order => <li key={order.id}>{order.number} · {statusName(order.status)} · {order.currency} {order.total}</li>)}</ul>
    </article>}
  </section>;
}
function Performance({ refreshKey }: { refreshKey: number }) {
  const [range, setRange] = useState(dates);
  const [summary, setSummary] = useState<StaffPerformance>();
  const [error, setError] = useState("");
  const refresh = useCallback(async () => get<StaffPerformance>("performance", range), [range]);
  useEffect(() => {
    let active = true;
    void refresh().then(result => { if (active) { setSummary(result); setError(""); } })
      .catch(failure => { if (active) setError(errorMessage(failure)); });
    return () => { active = false; };
  }, [refresh, refreshKey]);
  return <section className="pos-panel" aria-label="Task performance">
    <h3>My task performance</h3>
    <form onSubmit={event => {
      event.preventDefault();
      const values = new FormData(event.currentTarget);
      setRange({ from: String(values.get("from")), through: String(values.get("through")) });
    }}>
      <div className="pos-fields">
        <label>From (IST)<input name="from" type="date" required defaultValue={range.from} /></label>
        <label>Through (IST)<input name="through" type="date" required defaultValue={range.through} /></label>
      </div>
      <button className="secondary">Update date range</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {summary && <dl className="pos-fields" aria-live="polite">
      <div><dt>Assigned in range</dt><dd>{summary.assigned}</dd></div>
      <div><dt>Completed in range</dt><dd>{summary.completed}</dd></div>
      <div><dt>Completed on time</dt><dd>{summary.onTime}</dd></div>
      <div><dt>Completed late</dt><dd>{summary.late}</dd></div>
      <div><dt>Pending now</dt><dd>{summary.pending}</dd></div>
      <div><dt>Overdue now</dt><dd>{summary.overdue}</dd></div>
    </dl>}
  </section>;
}

export function PersonalStaffAssignments({ permissions, refreshKey }: { permissions: string[]; refreshKey: number }) {
  return <>
    <Performance refreshKey={refreshKey} />
    {canReadAssignedOrders(permissions) && <AssignedOrders />}
    {permissions.includes("returns:assigned") && <PersonalStaffReturns />}
  </>;
}
