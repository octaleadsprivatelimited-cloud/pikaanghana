import { useEffect, useId, useState, type FormEvent } from "react";
import { ShieldCheck } from "lucide-react";
import { money } from "@/data/commerce";
import { commerceApi } from "@/lib/commerce-api";
import {
  paymentReviewKinds, paymentReviewNext, paymentReviewReasonLabel, paymentReviewReasons, paymentReviewStatuses,
  type PaymentReviewCase, type PaymentReviewKind, type PaymentReviewOrder, type PaymentReviewPage, type PaymentReviewStatus,
} from "../../../commerce-api/src/payment-review-contract";
import { parseSettlementMoney } from "../../../commerce-api/src/payment-settlement-contract";
import "./admin-payment-settlements.css";

const path = "/api/v1/admin/payments/review-cases";
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "The payment review could not be loaded.";
const displayMoney = (minor: number) => money(minor / 100);

function CreateReview({ onSaved }: { onSaved: (item: PaymentReviewCase) => void }) {
  const [number, setNumber] = useState("");
  const [order, setOrder] = useState<PaymentReviewOrder>();
  const [kind, setKind] = useState<PaymentReviewKind>("RISK");
  const [reason, setReason] = useState("PAYMENT_INCONSISTENCY");
  const [pending, setPending] = useState<"lookup" | "save">();
  const [error, setError] = useState("");

  async function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending("lookup");
    setOrder(undefined);
    setError("");
    try {
      const query = new URLSearchParams({ orderNumber: number.trim() });
      setOrder(await commerceApi<PaymentReviewOrder>(`${path}/order?${query}`));
      setKind("RISK");
      setReason("PAYMENT_INCONSISTENCY");
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setPending(undefined); }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!order || pending) return;
    const fields = new FormData(event.currentTarget);
    const data = { kind, orderId: order.id, reason: fields.get("reason"), note: String(fields.get("note") ?? "").trim() };
    let details: object = {};
    if (kind === "DISPUTE") {
      const amountMinor = parseSettlementMoney(String(fields.get("amount") ?? ""));
      const paymentId = fields.get("payment");
      const capture = order.payments.find(item => item.id === paymentId);
      const isCod = reason === "COD_COLLECTION_MISMATCH";
      if ((!isCod && !capture) || (isCod && !order.codDisputeAvailable) || amountMinor === null || amountMinor <= 0 || amountMinor > (isCod ? order.totalMinor : capture!.amountMinor)) {
        setError("Enter a positive dispute amount within the recorded payment or collection.");
        return;
      }
      details = { ...(!isCod && { paymentId }), amountMinor, reference: fields.get("reference"), dueDate: fields.get("dueDate") || undefined };
    }
    setPending("save");
    setError("");
    try {
      const item = await commerceApi<PaymentReviewCase>(path, { method: "POST", body: JSON.stringify({ ...data, ...details }) });
      setOrder(undefined);
      setNumber("");
      onSaved(item);
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setPending(undefined); }
  }

  return <div className="settlement-review">
    <form className="settlement-actions settlement-list-controls" onSubmit={event => void lookup(event)}>
      <label>Order number<input required value={number} maxLength={100} onChange={event => { setNumber(event.target.value); setOrder(undefined); setError(""); }} disabled={Boolean(pending)} /></label>
      <button className="secondary" type="submit" disabled={Boolean(pending)}>{pending === "lookup" ? "Looking up…" : "Find order"}</button>
    </form>
    {order && <form className="settlement-form" onSubmit={event => void save(event)}>
      <h3>{order.number} · {displayMoney(order.totalMinor)}</h3>
      <fieldset className="settlement-fields" disabled={Boolean(pending)}>
        <label>Review type<select value={kind} onChange={event => {
          const next = event.target.value as PaymentReviewKind;
          setKind(next);
          setReason(next === "RISK" ? "PAYMENT_INCONSISTENCY" : order.payments.length ? "UNRECOGNIZED_CHARGE" : "COD_COLLECTION_MISMATCH");
        }}>
          <option value="RISK">Order risk</option><option value="DISPUTE" disabled={!order.payments.length && !order.codDisputeAvailable}>Payment dispute</option>
        </select></label>
        <label>Reason<select name="reason" required value={reason} onChange={event => setReason(event.target.value)}>{Object.entries(paymentReviewReasons[kind])
          .filter(([value]) => kind === "RISK" || (value === "COD_COLLECTION_MISMATCH" ? order.codDisputeAvailable : order.payments.length > 0))
          .map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        {!order.payments.length && !order.codDisputeAvailable && <p className="settlement-form-lines">This order has no verified gateway capture for a payment dispute.</p>}
        {kind === "DISPUTE" && <>
          {reason !== "COD_COLLECTION_MISMATCH" && <label>Verified payment<select name="payment" required>{order.payments.map(payment => <option key={payment.id} value={payment.id}>{payment.provider} · {displayMoney(payment.amountMinor)} · {payment.verifiedDate}</option>)}</select></label>}
          <label>{reason === "COD_COLLECTION_MISMATCH" ? "Courier or collection reference" : "Provider dispute reference"}<input name="reference" required maxLength={100} /></label>
          <label>Disputed amount (₹)<input name="amount" required inputMode="decimal" maxLength={15} /></label>
          <label>Response due date<input name="dueDate" type="date" min="2000-01-01" max="2099-12-31" /></label>
        </>}
        <label className="settlement-form-lines">Internal note<textarea name="note" rows={3} maxLength={1000} /></label>
      </fieldset>
      <div className="settlement-actions"><button className="primary" type="submit" disabled={Boolean(pending)}>{pending === "save" ? "Saving…" : "Record case"}</button></div>
    </form>}
    {error && <p className="settlement-error" role="alert">{error}</p>}
  </div>;
}

function ReviewCase({ item, canEdit, onSaved }: { item: PaymentReviewCase; canEdit: boolean; onSaved: (item: PaymentReviewCase) => void }) {
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState(item.status);
  const [note, setNote] = useState(item.note);
  const [error, setError] = useState("");
  const next = paymentReviewNext(item.kind, item.status);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit || pending) return;
    setPending(true);
    setError("");
    try {
      onSaved(await commerceApi<PaymentReviewCase>(`${path}/${encodeURIComponent(item.id)}`, { method: "PATCH", body: JSON.stringify({ revision: item.revision, status, note }) }));
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setPending(false); }
  }

  return <div className="settlement-review">
    <h3>{item.orderNumber} · {paymentReviewKinds[item.kind]}</h3>
    <p>{paymentReviewStatuses[item.status]} · {paymentReviewReasonLabel(item.kind, item.reason)}</p>
    {item.reference && <p>{item.paymentProvider} · {item.reference} · {displayMoney(item.amountMinor ?? 0)}</p>}
    {item.dueDate && <p>Response due {item.dueDate}{item.overdue ? " · Overdue" : ""}</p>}
    {canEdit && next.length ? <form onSubmit={event => void save(event)}>
      <fieldset className="settlement-fields" disabled={pending}>
        <label>Status<select value={status} onChange={event => setStatus(event.target.value as PaymentReviewStatus)}>
          {[item.status, ...next].map(value => <option key={value} value={value}>{paymentReviewStatuses[value]}</option>)}
        </select></label>
        <label className="settlement-form-lines">Internal note<textarea value={note} maxLength={1000} rows={3} required={status !== item.status && status !== "UNDER_REVIEW"} onChange={event => setNote(event.target.value)} /></label>
        <div className="settlement-actions"><button className="primary" type="submit" disabled={pending || (status === item.status && note.trim() === item.note)}>{pending ? "Saving…" : "Save review"}</button></div>
      </fieldset>
    </form> : item.note && <p className="payment-review-note">{item.note}</p>}
    {error && <p className="settlement-error" role="alert">{error}</p>}
    {item.kind === "DISPUTE" && canEdit && <DisputeEvidence caseId={item.id} editable={next.length > 0} />}
  </div>;
}

type Evidence = { id: string; category: string; reference: string; summary: string; createdAt: string };
function DisputeEvidence({ caseId, editable }: { caseId: string; editable: boolean }) {
  const [rows, setRows] = useState<Evidence[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const endpoint = `${path}/${encodeURIComponent(caseId)}/evidence`;
  useEffect(() => {
    let active = true;
    void commerceApi<Evidence[]>(endpoint).then(result => { if (active && Array.isArray(result)) setRows(result); })
      .catch(reason => { if (active) setError(errorMessage(reason)); });
    return () => { active = false; };
  }, [endpoint]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    const form = event.currentTarget;
    try {
      setRows(await commerceApi<Evidence[]>(endpoint, { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(form))) }));
      form.reset();
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }
  return <section>
    <h4>Evidence references</h4>
    {rows?.length ? <ul>{rows.map(row => <li key={row.id}><b>{row.category.replaceAll("_", " ").toLowerCase()} · {row.reference}</b><p>{row.summary}</p></li>)}</ul> : <p>{rows ? "No evidence recorded." : "Loading evidence…"}</p>}
    {editable && rows && <form className="settlement-fields" onSubmit={event => void save(event)}>
      <label>Evidence type<select name="category"><option value="INVOICE">Invoice</option><option value="DELIVERY">Proof of delivery</option><option value="REFUND">Refund confirmation</option><option value="COMMUNICATION">Communication reference</option><option value="SUBMISSION_RECEIPT">Provider submission receipt</option></select></label>
      <label>Reference<input name="reference" required maxLength={100} /></label>
      <label>Summary<input name="summary" required minLength={3} maxLength={400} /></label>
      <button className="secondary" type="submit" disabled={busy}>Record evidence</button>
    </form>}
    {error && <p className="settlement-error" role="alert">{error}</p>}
  </section>;
}

const signals = {
  DUPLICATE_CAPTURE_REFERENCE: "Duplicate capture reference", MULTIPLE_ORDER_CAPTURES: "Multiple verified captures",
  REPEATED_PAYMENT_FAILURE: "Repeated payment failure", HIGH_VALUE_COD: "High-value unverified COD",
};
type RiskScanResult = { flagged: number; created: number; rows: { orderId: string; orderNumber: string; signals: (keyof typeof signals)[] }[] };
function RiskScan({ canEdit, onCreated }: { canEdit: boolean; onCreated: () => void }) {
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<RiskScanResult>();
  const [error, setError] = useState("");
  async function run(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError("");
    const endpoint = "/api/v1/admin/payments/risk-monitor";
    try {
      const scanned = await commerceApi<RiskScanResult>(canEdit ? endpoint : `${endpoint}?days=${days}`, canEdit ? { method: "POST", body: JSON.stringify({ days }) } : undefined);
      setResult(scanned);
      if (scanned.created) onCreated();
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }
  return <section className="settlement-review"><h3>Payment risk scan</h3>
    <form className="settlement-actions" onSubmit={event => void run(event)}>
      <label>Recent days<input type="number" min={1} max={30} value={days} onChange={event => setDays(Number(event.target.value))} required /></label>
      <button className="secondary" type="submit" disabled={busy}>{canEdit ? "Scan and create review cases" : "Scan recorded evidence"}</button>
    </form>
    {result && <><p role="status">{result.flagged} flagged orders · {result.created} new cases</p><ul>{result.rows.map(row => <li key={row.orderId}>{row.orderNumber} · {row.signals.map(signal => signals[signal]).join(", ")}</li>)}</ul></>}
    {error && <p className="settlement-error" role="alert">{error}</p>}
  </section>;
}

export function AdminPaymentReviews({ canEdit }: { canEdit: boolean }) {
  const title = useId();
  const [open, setOpen] = useState(false);
  const [create, setCreate] = useState(false);
  const [selected, setSelected] = useState<PaymentReviewCase>();
  const [view, setView] = useState("ACTIVE");
  const [kind, setKind] = useState("");
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [list, setList] = useState<PaymentReviewPage>();
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    let active = true;
    const query = new URLSearchParams({ view, page: String(page), ...(kind && { kind }) });
    void commerceApi<PaymentReviewPage>(`${path}?${query}`).then(result => {
      if (!active) return;
      if (page > result.pages) setPage(result.pages);
      else {
        setList(result);
        setSelected(previous => previous ? result.items.find(item => item.id === previous.id) ?? previous : previous);
      }
    }).catch(reason => { if (active) setError(errorMessage(reason)); });
    return () => { active = false; };
  }, [open, view, kind, page, refresh]);

  function reload() { setError(""); setList(undefined); setRefresh(value => value + 1); }
  function saved(item: PaymentReviewCase) { setCreate(false); setSelected(item); reload(); }

  return <section className="panel admin-commerce-report admin-payment-settlements" aria-labelledby={title}>
    <details onToggle={event => setOpen(event.currentTarget.open)}>
      <summary id={title}><ShieldCheck aria-hidden="true" />Payment disputes and order risk</summary>
      <div className="admin-commerce-report-body">
        <div className="settlement-actions settlement-list-controls">
          <label>Case status<select value={view} onChange={event => { setView(event.target.value); setPage(1); setList(undefined); setError(""); }}><option value="ACTIVE">Active</option><option value="OVERDUE">Overdue</option><option value="CLOSED">Closed</option><option value="ALL">All cases</option></select></label>
          <label>Case type<select value={kind} onChange={event => { setKind(event.target.value); setPage(1); setList(undefined); setError(""); }}><option value="">All types</option>{Object.entries(paymentReviewKinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <button className="secondary" type="button" onClick={() => { setSelected(undefined); reload(); }}>Refresh cases</button>
          {canEdit && <button className="primary" type="button" aria-expanded={create} onClick={() => setCreate(value => !value)}>{create ? "Close new case" : "New review case"}</button>}
        </div>
        {canEdit && create && <CreateReview onSaved={saved} />}
        <RiskScan canEdit={canEdit} onCreated={reload} />
        {error && <p role="alert" className="settlement-error">{error}</p>}
        {open && !list && !error && <p role="status">Loading cases…</p>}
        {list && !list.items.length && <p>No review cases match these filters.</p>}
        {list && list.items.length > 0 && <div className="table-wrap settlement-table" role="region" aria-label="Payment review cases" tabIndex={0}>
          <table><thead><tr><th scope="col">Order</th><th scope="col">Case type</th><th scope="col">Status</th><th scope="col">Due date</th><th scope="col">Action</th></tr></thead>
            <tbody>{list.items.map(item => <tr key={item.id}>
              <th scope="row">{item.orderNumber}</th><td>{paymentReviewKinds[item.kind]}</td><td>{paymentReviewStatuses[item.status]}</td><td>{item.dueDate ?? "—"}{item.overdue && " · Overdue"}</td>
              <td><button className="secondary" type="button" onClick={() => setSelected(item)}>Review</button></td>
            </tr>)}</tbody>
          </table>
        </div>}
        {list && list.pages > 1 && <div className="settlement-actions">
          <button className="secondary" type="button" disabled={page <= 1} onClick={() => setPage(value => value - 1)}>Previous</button>
          <span>Page {list.page} of {list.pages}</span>
          <button className="secondary" type="button" disabled={page >= list.pages} onClick={() => setPage(value => value + 1)}>Next</button>
        </div>}
        {selected && <ReviewCase key={`${selected.id}:${selected.revision}`} item={selected} canEdit={canEdit} onSaved={saved} />}
      </div>
    </details>
  </section>;
}
