import { useCallback, useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { commerceApi } from "@/lib/commerce-api";
import type { StaffAssignedReturn, StaffAssignedReturnPage } from "../../../commerce-api/src/local-staff-contract";
import "./admin-pos-workspace.css";

const endpoint = "/api/v1/staff/assigned-returns";
const status = (value: string) => value.replaceAll("_", " ").toLowerCase();
const failure = (reason: unknown) => reason instanceof Error ? reason.message : "This return could not be updated.";
const field = (data: FormData, name: string) => String(data.get(name) ?? "").trim();
const optional = (value: string) => value || undefined;

type Update = (id: string, change: object) => Promise<void>;

function ReturnCase({ row, update, busy }: { row: StaffAssignedReturn; update: Update; busy: boolean }) {
  const exchange = row.exchange && row.exchange.status !== "CANCELLED" ? row.exchange : null;
  const awaitingDecision = row.status === "REQUESTED";
  const awaitingReceipt = row.status === "APPROVED";
  const dispatchable = row.status === "RECEIVED" && exchange?.status === "RECEIVED" && exchange.differenceMinor !== null;
  const onDecision = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const choice = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const next = awaitingReceipt ? "RECEIVED" : choice?.value === "REJECTED" ? "REJECTED" : "APPROVED";
    const shipping = field(fields, "shipping");
    void update(row.id, { action: "DECIDE", decision: {
      status: next, notes: optional(field(fields, "notes")),
      replacementShippingCostMinor: exchange && next === "APPROVED" && shipping ? Math.round(Number(shipping) * 100) : undefined,
    } });
  };
  return <article className="pos-sale">
    <header><strong>{row.order.number}</strong><span>{exchange ? "Exchange" : "Return"} · {status(row.status)}</span></header>
    <p>{row.reason}</p>
    <ul>{row.items.map(item => <li key={item.id}>{item.quantity} × {item.orderItem.name} · {item.orderItem.sku}</li>)}</ul>
    {exchange && <p>Replacement {exchange.quantity} × {exchange.name} · {exchange.sku} · {status(exchange.status)}
      {exchange.trackingNumber && ` · Tracking ${exchange.trackingNumber}`}</p>}
    {(awaitingDecision || awaitingReceipt) && <form onSubmit={onDecision}>
      <label>{awaitingReceipt ? "Receipt note" : "Customer instructions or decision reason"}<textarea name="notes" maxLength={1000} rows={2} /></label>
      {exchange && awaitingDecision && <label>Replacement delivery cost (₹)<input name="shipping" type="number" step="0.01" min="0" max="100000" defaultValue="0" required /></label>}
      <div className="pos-actions">
        {awaitingDecision ? <>
          <button className="primary" value="APPROVED" disabled={busy}>Approve {exchange ? "exchange" : "return"}</button>
          <button className="secondary" value="REJECTED" disabled={busy} formNoValidate>Reject</button>
        </> : <button className="secondary" disabled={busy}>Mark items received</button>}
      </div>
    </form>}
    {dispatchable && <form onSubmit={event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      void update(row.id, { action: "DISPATCH", dispatch: {
        courier: field(fields, "courier"), trackingNumber: optional(field(fields, "tracking")),
        confirmedDifferenceMinor: exchange.differenceMinor, externalReference: optional(field(fields, "reference")),
      } });
    }}>
      <div className="pos-fields">
        <label>Recorded courier<input name="courier" minLength={2} maxLength={100} required /></label>
        <label>Tracking number<input name="tracking" minLength={3} maxLength={80} /></label>
        {exchange.differenceMinor !== 0 && <label>Confirmed difference reference<input name="reference" minLength={3} maxLength={120} required /></label>}
      </div>
      <label className="pos-checkbox"><input type="checkbox" required /> Confirm replacement difference INR {(Number(exchange.differenceMinor) / 100).toFixed(2)}</label>
      <button className="primary" disabled={busy}>Record replacement dispatch</button>
    </form>}
    {exchange?.status === "DISPATCHED" && <button className="secondary" type="button" disabled={busy}
      onClick={() => void update(row.id, { action: "DELIVER" })}>Mark replacement delivered</button>}
  </article>;
}

export function PersonalStaffReturns() {
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<StaffAssignedReturnPage>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const fetchPage = useCallback(() => commerceApi<StaffAssignedReturnPage>(`${endpoint}?page=${page}`), [page]);
  useEffect(() => {
    let active = true;
    void fetchPage().then(data => { if (active) setRows(data); }).catch(reason => { if (active) setError(failure(reason)); });
    return () => { active = false; };
  }, [fetchPage]);
  const update: Update = async (id, change) => {
    setBusy(true); setError("");
    try {
      await commerceApi(`${endpoint}/${id}`, { method: "PATCH", body: JSON.stringify(change) });
      toast.success("Assigned return updated");
      setRows(await fetchPage());
    } catch (reason) { setError(failure(reason)); }
    finally { setBusy(false); }
  };
  return <section className="pos-panel" aria-label="Assigned return and exchange requests">
    <h3>Assigned returns and exchanges</h3>
    {error && <p role="alert">{error}</p>}
    {!error && !rows && <p role="status">Loading assigned returns…</p>}
    {rows?.entries.map(row => <ReturnCase key={row.id} row={row} busy={busy} update={update} />)}
    {rows?.entries.length === 0 && <p>No return or exchange requests on assigned orders.</p>}
    {rows && rows.pages > 1 && <nav className="pos-actions" aria-label="Assigned return pages">
      <button className="secondary" type="button" disabled={busy || page <= 1} onClick={() => { setError(""); setPage(page - 1); }}>Previous</button>
      <span>Page {page} of {rows.pages}</span>
      <button className="secondary" type="button" disabled={busy || page >= rows.pages} onClick={() => { setError(""); setPage(page + 1); }}>Next</button>
    </nav>}
  </section>;
}
