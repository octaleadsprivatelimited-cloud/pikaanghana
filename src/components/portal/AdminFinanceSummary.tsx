import { useEffect, useState } from "react";
import { toast } from "sonner";
import { commerceApi, saveCommerceDownload } from "@/lib/commerce-api";
import { localCampaignHost } from "@/lib/local-campaign-tracking";
import { money } from "@/data/commerce";
import "./admin-commerce-evidence.css";

type Expense = { id: string; incurredDate: string; category: string; reference: string; description: string; amountMinor: string; revision: number; voidedAt: string | null };
type Tax = { invoiced: string; credit: string; liability: string };
type Report = { from: string; to: string; expenses: Expense[]; expenseCount: number; costMinor: string | null; netSalesMinor: string; revenueMinor: string; grossProfitMinor: string | null;
  operatingMinor: string; shippingAndFeesMinor: string; operatingResultMinor: string | null; refundsMinor: string; invoiceCount: number; creditNoteCount: number;
  freightUnknown: number; feesPending: number; missingCostUnits: number; ordersNeedingReview: number; unverifiedRefunds: number; taxCohortReview: boolean; taxes: Record<string, Tax>;
  reconciliation: { method: string; capturedMinor: string; refundedMinor: string; feesMinor: string; expectedMinor: string; postedMinor: string; bankConfirmedMinor: string; waitingOnBank: number; discrepancies: number }[] };
const path = "/api/v1/admin/payments/finance-summary";
const categories = { RENT: "Rent", PAYROLL: "Payroll", MARKETING: "Marketing", SOFTWARE: "Software", UTILITIES: "Utilities", OTHER: "Other" };
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(new Date());
const format = (value: string | null) => value === null ? "Unavailable" : money(Number(value) / 100);
const reason = (error: unknown) => error instanceof Error ? error.message : "The finance operation could not be completed.";
export function AdminFinanceSummary({ canExport, canEdit }: { canExport: boolean; canEdit: boolean }) {
  const [local, setLocal] = useState(false);
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState(today);
  const [from, setFrom] = useState(() => today().slice(0, 8) + "01");
  const [data, setData] = useState<Report>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { setLocal(localCampaignHost()); }, []);
  if (!local) return null;
  const query = (range = { from, to }) => new URLSearchParams(range).toString();
  const load = async (range = { from, to }) => { setData(await commerceApi<Report>(`${path}?${query(range)}`)); };
  const action = async (name: string, run: () => Promise<void>) => {
    setBusy(name); setError("");
    try { await run(); } catch (failure) { setError(reason(failure)); } finally { setBusy(""); }
  };
  const metrics: [string, string | null][] = data ? [
    ["Net merchandise sales", data.netSalesMinor], ["Realized receipts", data.revenueMinor], ["Cost of goods sold", data.costMinor],
    ["Merchandise gross profit", data.grossProfitMinor], ["Shipping and verified fees", data.shippingAndFeesMinor], ["Operating expenses", data.operatingMinor],
    ["Recorded operating result", data.operatingResultMinor], ["Confirmed refunds in period", data.refundsMinor],
  ] : [];
  return <details className="panel admin-commerce-evidence" onToggle={event => setOpen(event.currentTarget.open)}><summary>Operating expenses, profit and GST</summary>
    {open && <>
      <form onSubmit={event => { event.preventDefault(); void action("load", () => load()); }}>
        <label>From<input type="date" value={from} max={to} onChange={event => setFrom(event.target.value)} required /></label>
        <label>Through<input type="date" value={to} max={today()} onChange={event => setTo(event.target.value)} required /></label>
        <button className="secondary" disabled={!!busy}>Run report</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {data && <section>
        <h3>{data.from} to {data.to}</h3>
        <dl>{metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{format(value)}</dd></div>)}</dl>
        <p>{data.missingCostUnits} units missing cost · {data.freightUnknown} shipments missing freight invoices · {data.feesPending} unsettled fee records · {data.ordersNeedingReview} orders requiring review.</p>
        {data.taxCohortReview && <p>This period's order refunds and GST need to be reconciled before an operating result is available.</p>}
        {!!data.unverifiedRefunds && <p>{data.unverifiedRefunds} refund records need payment verification.</p>}
        <h3>GST liability movement</h3>
        <p>{data.invoiceCount} invoices and {data.creditNoteCount} credit notes.</p>
        <dl>{Object.entries(data.taxes).map(([key, value]) => <div key={key}><dt>{key.toUpperCase()}</dt><dd>{format(value.invoiced)} invoiced · {format(value.credit)} credited · {format(value.liability)} movement</dd></div>)}</dl>
        <h3>Settlement reconciliation</h3>
        <p>Statement dates determine the settlement period. Order dates determine sales and merchandise profit.</p>
        <dl>{data.reconciliation.map(row => <div key={row.method}><dt>{row.method === "COD" ? "Cash on delivery" : "Payment gateway"}</dt>
          <dd>{format(row.capturedMinor)} collected · {format(row.refundedMinor)} refunded · {format(row.feesMinor)} fees</dd>
          <dd>{format(row.expectedMinor)} expected · {format(row.postedMinor)} reported · {format(row.bankConfirmedMinor)} bank matched</dd>
          <dd>{row.waitingOnBank} awaiting bank evidence · {row.discrepancies} differences</dd></div>)}</dl>
        {canExport && <button className="secondary" disabled={!!busy} onClick={() => void action("export", () => saveCommerceDownload(`${path}/export?${query({ from: data.from, to: data.to })}`, "pikaanghana-finance-summary.csv"))}>Download accounting CSV</button>}
        <h3>Recorded expenses</h3>
        {data.expenses.length < data.expenseCount && <p>Showing the newest {data.expenses.length} of {data.expenseCount}. Use a shorter range for earlier entries.</p>}
        <ul>{data.expenses.map(row => <li key={row.id}>
          {row.incurredDate} · {categories[row.category as keyof typeof categories]} · {row.description} · {format(row.amountMinor)} · {row.reference}
          {row.voidedAt ? <p>Reversed</p> : canEdit && <details><summary>Reverse this expense</summary><form onSubmit={event => {
            event.preventDefault(); const values = new FormData(event.currentTarget);
            void action("reversal", async () => {
              await commerceApi(`${path}/expenses/${row.id}/reverse`, { method: "POST", body: JSON.stringify({ reason: values.get("reason"), revision: row.revision }) });
              await load({ from: data.from, to: data.to }); toast.success("Expense reversed");
            });
          }}><label>Reason<input name="reason" minLength={5} maxLength={250} required /></label><button className="secondary" disabled={!!busy}>Record reversal</button></form></details>}
        </li>)}</ul>
      </section>}
      {canEdit && <form onSubmit={event => {
        event.preventDefault(); const form = event.currentTarget, values = new FormData(form);
        void action("record", async () => {
          await commerceApi(`${path}/expenses`, { method: "POST", body: JSON.stringify({
            date: values.get("date"), category: values.get("category"), reference: values.get("reference"),
            amountMinor: Math.round(Number(values.get("rupees")) * 100), description: values.get("description"),
          }) });
          form.reset(); toast.success("Expense recorded"); await load(data ? { from: data.from, to: data.to } : undefined);
        });
      }}>
        <h3>Record an operating expense</h3>
        <label>Date<input name="date" type="date" defaultValue={today()} max={today()} required /></label>
        <label>Category<select name="category">{Object.entries(categories).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        <label>Invoice or reference<input name="reference" minLength={3} maxLength={100} required /></label>
        <label>Description<input name="description" minLength={3} maxLength={160} required /></label>
        <label>Amount in INR<input name="rupees" type="number" min=".01" max="100000000" step=".01" required /></label>
        <button className="secondary" disabled={!!busy}>Record expense</button>
      </form>}
    </>}
  </details>;
}
