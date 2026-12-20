import { useState } from "react";
import { commerceApi } from "@/lib/commerce-api";
import "./coupon-performance.css";

type Performance = {
  rows: Array<{
    code: string; currency: string; placed: number; unpaid: number; closed: number; orders: number;
    orderValue: number; itemDiscount: number; itemDiscountUnknown: number; freeShippingOrders: number;
  }>;
  truncated: boolean;
};

const dateInIndia = (daysAgo = 0) => new Date(Date.now() + 19_800_000 - daysAgo * 86_400_000).toISOString().slice(0, 10);
const valueInCurrency = (value: number, currency: string) => new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(value);

export function CouponPerformance() {
  const [from, setFrom] = useState(() => dateInIndia(29));
  const [to, setTo] = useState(() => dateInIndia());
  const [result, setResult] = useState<Performance | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = async () => {
    if (loading) return;
    setLoading(true);
    setResult(null);
    setError("");
    try {
      const query = new URLSearchParams({ from, to });
      setResult(await commerceApi<Performance>(`/api/v1/admin/coupons/performance?${query}`));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Coupon performance could not be loaded");
    } finally {
      setLoading(false);
    }
  };

  return <section className="panel coupon-performance" aria-labelledby="coupon-performance-title">
    <div className="panel-head"><div><h2 id="coupon-performance-title">Coupon performance</h2><p>Order and discount totals by coupon code</p></div></div>
    <form onSubmit={event => { event.preventDefault(); void load(); }}>
      <label>From<input type="date" value={from} max={to || undefined} required disabled={loading} onChange={event => { setFrom(event.target.value); setResult(null); setError(""); }} /></label>
      <label>To<input type="date" value={to} min={from || undefined} required disabled={loading} onChange={event => { setTo(event.target.value); setResult(null); setError(""); }} /></label>
      <button className="secondary" type="submit" disabled={loading}>{loading ? "Loading…" : "Run report"}</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {result && <>
      <p role="status">{result.rows.length ? "Dates use India time. Order value and coupon discounts exclude pending, cancelled and failed orders and are shown before refunds." : "No coupon orders were placed in this period."}</p>
      {result.truncated && <p>Showing the top 500 results. Use a shorter range to see more codes for that period.</p>}
      {result.rows.length > 0 && <div className="coupon-performance-results">
        {result.rows.map(row => <article key={`${row.code}:${row.currency}`}>
          <h3>{row.code}</h3>
          <dl>
            <div><dt>Orders placed</dt><dd>{row.placed}</dd></div>
            <div><dt>Pending</dt><dd>{row.unpaid}</dd></div>
            <div><dt>Cancelled or failed</dt><dd>{row.closed}</dd></div>
            <div><dt>Orders counted</dt><dd>{row.orders}</dd></div>
            <div><dt>Order value</dt><dd>{valueInCurrency(row.orderValue, row.currency)}</dd></div>
            <div><dt>Recorded item discounts</dt><dd>{valueInCurrency(row.itemDiscount, row.currency)}</dd></div>
            <div><dt>Free-shipping coupon orders</dt><dd>{row.freeShippingOrders}</dd></div>
          </dl>
          {row.itemDiscountUnknown > 0 && <p>{row.itemDiscountUnknown} older {row.itemDiscountUnknown === 1 ? "order has" : "orders have"} no recorded coupon amount.</p>}
        </article>)}
      </div>}
    </>}
  </section>;
}
