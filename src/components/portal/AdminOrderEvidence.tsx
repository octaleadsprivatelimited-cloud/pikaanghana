import { useCallback, useEffect, useRef, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { commerceApi, commerceDownload } from "@/lib/commerce-api";
import { money } from "@/data/commerce";
import "./admin-commerce-evidence.css";

const describeError = (error: unknown) => error instanceof Error ? error.message : "The request could not be completed.";
type Approval = {
  id: string; type: "CANCEL" | "REFUND"; status: string; revision: number; minimumReviews: number;
  payload: { reason: string; amountMinor?: number; returnId?: string };
  events: Array<{ action: string; actor: string; comment: string; at: string }>;
  refund?: { id: string; status: string };
};
type Policy = { cancellation: boolean; refund: boolean; secondReviewAt: number };
type Packing = { status: string; revision: number; canCheck: boolean; packedAt: string | null; dispatchRecorded: boolean; items: Array<{ id: string; name: string; sku: string; barcode: string | null; quantity: number; checked: number }> };
type Stock = { canInspect: boolean; inspectionCount: number; items: Array<{ id: string; sku: string; name: string; quantity: number; restocked: number; damaged: number; remaining: number; inventoryTracked?: boolean; notRestocked?: number }> };

export function OrderApprovalQueue({ finance = false }: { finance?: boolean }) {
  const { data, error, refresh } = useEvidence<Array<{ id: string; orderId: string; orderNumber: string; type: "REFUND" | "CANCEL"; status: "REQUESTED" | "APPROVED"; remainingReviews: number }>>(
    `/api/v1/admin/order-approval-queue${finance ? "?view=finance" : ""}`);
  if (!Array.isArray(data) || (!data.length && !error)) return null;
  return <section className="panel admin-commerce-evidence" aria-label="Approval notifications">
    <h2>Approval notifications</h2>
    <button className="secondary" type="button" onClick={() => void refresh()}>Refresh approvals</button>
    {error && <p role="alert">{error}</p>}
    <ul>{data.map(row => <li key={row.id}><a href={`/admin/orders?orderId=${encodeURIComponent(row.orderId)}`}>#{row.orderNumber}</a> · {row.type === "REFUND" ? "Refund" : "Cancellation"} · {row.status === "APPROVED" ? "Ready to submit" : `${row.remainingReviews} review${row.remainingReviews === 1 ? "" : "s"} remaining`}</li>)}</ul>
  </section>;
}

export async function downloadCommerceDocument(path: string, filename: string) {
  const blob = await commerceDownload(path);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function useEvidence<T>(path: string, enabled = true) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    if (!enabled) return;
    const request = ++sequence.current;
    setError("");
    try {
      const response = await commerceApi<T>(path);
      if (request === sequence.current && response != null) setData(response);
    } catch (reason) { if (request === sequence.current) setError(describeError(reason)); }
  }, [enabled, path]);
  const invalidate = useCallback(() => { sequence.current++; }, []);
  useEffect(() => { void refresh(); return invalidate; }, [invalidate, refresh]);
  return { data, setData, error, setError, refresh };
}

export function AdminApprovalPolicy() {
  const path = "/api/v1/admin/order-approval-policy";
  const { data, setData, error, setError } = useEvidence<Policy>(path);
  const [busy, setBusy] = useState(false);
  return <section id="order-approval-rules" className="panel approval-policy" aria-labelledby="approval-policy-title">
    <div className="approval-policy-heading">
      <ShieldCheck aria-hidden="true" />
      <div>
        <h2 id="approval-policy-title">Order approval rules</h2>
        <p>Choose which actions need approval before staff can proceed.</p>
      </div>
    </div>
    {error && <p role="alert">{error}</p>}
    {data && <form onSubmit={async event => {
      event.preventDefault(); setBusy(true); setError("");
      try { setData(await commerceApi<Policy>(path, { method: "PUT", body: JSON.stringify(data) })); toast.success("Approval rules saved"); }
      catch (reason) { setError(describeError(reason)); } finally { setBusy(false); }
    }}>
      <fieldset disabled={busy}>
        <legend className="sr-only">Actions requiring approval</legend>
        <label><input type="checkbox" checked={data.cancellation} onChange={event => setData({ ...data, cancellation: event.target.checked })} /> Require cancellation approval</label>
        <label><input type="checkbox" checked={data.refund} onChange={event => setData({ ...data, refund: event.target.checked })} /> Require gateway refund approval</label>
      </fieldset>
      <div className="approval-threshold">
        <div>
          <label htmlFor="approval-amount">Second reviewer threshold (₹)</label>
          <p id="approval-amount-help">Refunds at or above this amount need two reviewers. Enter 0 for a single review.</p>
        </div>
        <input id="approval-amount" aria-describedby="approval-amount-help" disabled={busy} type="number" inputMode="decimal" min={0} max={100000000} step={0.01}
          value={data.secondReviewAt / 100} onChange={event => setData({ ...data, secondReviewAt: Math.round(Number(event.target.value) * 100) })} />
      </div>
      <button type="submit" className="primary" disabled={busy}>{busy ? "Saving…" : "Save approval rules"}</button>
    </form>}
  </section>;
}

export function OrderApprovalPanel({ orderId, canCancel, canRefund, canRequestRefund, returnId, onChanged }: {
  orderId: string; canCancel: boolean; canRefund: boolean; canRequestRefund?: boolean; returnId?: string; onChanged: () => void;
}) {
  const path = `/api/v1/admin/orders/${orderId}/approvals`;
  const { data, error, setError, refresh } = useEvidence<Approval[]>(path);
  const [type, setType] = useState<Approval["type"]>(canCancel ? "CANCEL" : "REFUND");
  const [busy, setBusy] = useState(false);
  const pending = useRef<{ body: string; key: string } | undefined>(undefined);
  const perform = async (path: string, method: string, value: object, changeOrder = false, idempotent = false) => {
    setBusy(true); setError("");
    try {
      const body = JSON.stringify(value);
      if ((idempotent && pending.current?.body !== body) || !pending.current) pending.current = { body, key: crypto.randomUUID() };
      await commerceApi(path, { method, body, headers: { "Idempotency-Key": idempotent ? pending.current.key : crypto.randomUUID() } });
      if (idempotent) pending.current = undefined;
      await refresh();
      if (changeOrder) onChanged();
      return true;
    } catch (reason) { setError(describeError(reason)); return false; }
    finally { setBusy(false); }
  };
  return <section className="admin-commerce-evidence" aria-label="Order approvals">
    <h3>Cancellation and refund approvals</h3>
    {error && <p role="alert">{error}</p>}
    {Array.isArray(data) && (canCancel || canRefund || canRequestRefund) && <form onSubmit={async event => {
      event.preventDefault(); const form = event.currentTarget, fields = new FormData(form);
      if (await perform(path, "POST", { type, reason: fields.get("reason"),
        ...(type === "REFUND" ? { amountMinor: Math.round(Number(fields.get("amount")) * 100), ...(returnId && { returnId }) } : {}),
      }, false, true)) form.reset();
    }}>
      <label>Request<select value={type} onChange={event => setType(event.target.value as Approval["type"])}>
        {canCancel && <option value="CANCEL">Cancellation</option>}{(canRefund || canRequestRefund) && <option value="REFUND">Gateway refund</option>}
      </select></label>
      {type === "REFUND" && <label>Amount in INR<input name="amount" type="number" min="0.01" max="100000000" step="0.01" required /></label>}
      <label>Reason<textarea name="reason" minLength={5} maxLength={500} rows={2} required /></label>
      <button className="secondary" disabled={busy}>Request approval</button>
    </form>}
    {Array.isArray(data) && data.map(approval => {
      const canReview = approval.type === "CANCEL" ? canCancel : canRefund;
      return <article key={approval.id} className="ops-existing-note">
        <b>{approval.type === "CANCEL" ? "Cancellation" : `Gateway refund · ${money((approval.payload.amountMinor || 0) / 100)}`} · {approval.refund?.status || approval.status}</b>
        <p>{approval.payload.reason}</p>
        <details><summary>Review history ({approval.events.length})</summary>
          <ul>{approval.events.map((event, index) => <li key={index}>{event.action.toLowerCase().replaceAll("_", " ")} · {event.comment} <time dateTime={event.at}>{new Date(event.at).toLocaleDateString("en-IN")}</time></li>)}</ul>
        </details>
        {approval.status === "REQUESTED" && <form onSubmit={async event => {
          event.preventDefault(); const form = event.currentTarget, fields = new FormData(form, (event.nativeEvent as SubmitEvent).submitter);
          if (await perform(`${path}/${approval.id}`, "PATCH", { revision: approval.revision, decision: fields.get("decision"), comment: fields.get("comment") })) form.reset();
        }}>
          <label>Review comment<textarea name="comment" minLength={5} maxLength={500} rows={2} required /></label>
          <div><button className="secondary" value="COMMENT" name="decision" disabled={busy}>Add comment</button>{" "}
            {canReview && <><button className="secondary" value="APPROVE" name="decision" disabled={busy}>Approve</button>{" "}<button className="secondary" value="REJECT" name="decision" disabled={busy}>Reject</button></>}
          </div>
        </form>}
        {approval.status === "APPROVED" && canReview && (!approval.refund || approval.refund.status === "FAILED") && <button type="button" className="secondary" disabled={busy} onClick={() => {
          if (approval.type === "CANCEL") void perform(`/api/v1/admin/orders/${orderId}/status`, "PATCH", { status: "CANCELLED", approvalId: approval.id }, true);
          else void perform(`/api/v1/admin/orders/${orderId}/refunds`, "POST", { approvalId: approval.id, amount: (approval.payload.amountMinor || 0) / 100,
            reason: approval.payload.reason, returnRequestId: approval.payload.returnId }, true);
        }}>{approval.type === "CANCEL" ? "Cancel with approval" : "Submit approved refund"}</button>}
      </article>;
    })}
  </section>;
}

export function AdminOrderPacking({ orderId, canCheck, canComplete, onChanged }: { orderId: string; canCheck: boolean; canComplete: boolean; onChanged: () => void }) {
  const path = `/api/v1/admin/orders/${orderId}/packing`;
  const { data, setData, error, setError } = useEvidence<Packing>(path);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  if (!data || !Array.isArray(data.items)) return null;
  const submit = async (complete: boolean, value: object) => {
    setBusy(true); setError("");
    try {
      setData(await commerceApi<Packing>(`${path}/${complete ? "complete" : "check"}`, { method: "POST", body: JSON.stringify({ revision: data.revision, ...value }) }));
      if (complete) onChanged();
      else setCode("");
    } catch (reason) { setError(describeError(reason)); } finally { setBusy(false); }
  };
  const ready = data.items.length > 0 && data.items.every(line => line.checked === line.quantity);
  return <section className="admin-commerce-evidence" aria-label="Packing">
    <h3>Pick and pack</h3>
    {error && <p role="alert">{error}</p>}
    <button type="button" className="secondary" onClick={() => void downloadCommerceDocument(`/api/v1/admin/orders/${orderId}/picking-list`, "picking-list.pdf").catch(reason => setError(describeError(reason)))}>Download picking list</button>
    {data.canCheck && canCheck && <form onSubmit={event => {
      event.preventDefault();
      const clean = code.trim().toLowerCase();
      const matches = data.items.filter(item => item.sku.toLowerCase() === clean || item.barcode?.toLowerCase() === clean);
      void submit(false, { code, count: matches.length === 1 ? matches[0].checked + 1 : 1 });
    }}>
      <label>Scan barcode or enter SKU<input value={code} onChange={event => setCode(event.target.value)} maxLength={128} required /></label>
      <button className="secondary" disabled={busy}>Record one unit</button>
    </form>}
    <ul>{data.items.map(item => <li key={item.id}>{item.name} · {item.sku} · {item.checked}/{item.quantity} checked{" "}
      {canCheck && data.canCheck && <button className="secondary" type="button" disabled={busy || item.checked === 0} onClick={() => void submit(false, { code: item.id, count: item.checked - 1 })}>Remove check</button>}</li>)}</ul>
    {data.packedAt && <p>Packing checklist confirmed</p>}
    {data.dispatchRecorded && <p>Dispatch recorded</p>}
    {canComplete && data.status === "PROCESSING" && <button className="secondary" type="button" disabled={busy || !ready} onClick={() => void submit(true, { confirmed: true })}>Confirm packed</button>}
  </section>;
}

export function AdminReturnStock({ returnId, canUpdate }: { returnId: string; canUpdate: boolean }) {
  const path = `/api/v1/admin/returns/${returnId}/inventory`;
  const { data, setData, error, setError } = useEvidence<Stock>(path);
  const [busy, setBusy] = useState(false);
  const pending = useRef<{ body: string; key: string } | undefined>(undefined);
  if (!data || !Array.isArray(data.items)) return null;
  return <section className="ops-detail-card admin-commerce-evidence">
    <h3>Inspect returned stock</h3>
    {!data.canInspect && <p>Restocking opens after the refund or COD reimbursement is confirmed.</p>}
    {error && <p role="alert">{error}</p>}
    <form key={data.inspectionCount} onSubmit={async event => {
      event.preventDefault(); setBusy(true); setError("");
      try {
        const fields = new FormData(event.currentTarget);
        const items = data.items.flatMap(item => {
          const sellable = Number(fields.get(`sellable-${item.id}`)), damaged = Number(fields.get(`damaged-${item.id}`));
          return sellable + damaged > 0 ? [{ itemId: item.id, sellable, damaged }] : [];
        });
        if (!items.length) throw new Error("Enter at least one inspected unit.");
        const body = JSON.stringify({ items, note: fields.get("note"), confirmedInspection: fields.get("inspected") === "on" });
        if (pending.current?.body !== body) pending.current = { body, key: crypto.randomUUID() };
        setData(await commerceApi<Stock>(path, { method: "POST", body, headers: { "Idempotency-Key": pending.current.key } }));
        pending.current = undefined; toast.success("Return inspection saved");
      } catch (reason) { setError(describeError(reason)); } finally { setBusy(false); }
    }}>
      {data.items.map(item => <fieldset disabled={busy || !canUpdate || !data.canInspect || !item.remaining} key={item.id}><legend>{item.name} · {item.sku}</legend>
        <small>{item.remaining} to inspect · {item.inventoryTracked === false ? `${item.notRestocked ?? 0} sellable, stock tracking off for this order` : `${item.restocked} restocked`} · {item.damaged} damaged</small>
        {item.remaining > 0 && <><label>Sellable<input name={`sellable-${item.id}`} type="number" min={0} max={item.remaining} defaultValue={0} /></label>
          <label>Damaged or unsellable<input name={`damaged-${item.id}`} type="number" min={0} max={item.remaining} defaultValue={0} /></label></>}
      </fieldset>)}
      {canUpdate && data.canInspect && data.items.some(item => item.remaining > 0) && <>
        <label>Inspection note<textarea name="note" minLength={5} maxLength={500} required /></label>
        <label><input name="inspected" type="checkbox" required /> I physically inspected these units.</label>
        <button className="primary" disabled={busy}>Save stock inspection</button>
      </>}
    </form>
  </section>;
}
