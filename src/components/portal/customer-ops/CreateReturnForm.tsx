import { useRef, useState, type FormEvent } from "react";
import { commerceApi } from "@/lib/commerce-api";
import { StatusBadge, toQuery, useMountedRef } from "./shared";
import type { ReturnDetail } from "./types";
import { ExchangeOptionPicker } from "../ExchangeOptionPicker";

type Lookup = {
  order: { id: string; number: string; status: string; guest: boolean };
  eligibility: {
    eligible: boolean;
    reason: string | null;
    deadline?: { throughDate: string | null; needsReview: boolean; reason: string | null };
    remainingItems: Array<{ variantId: string; name: string; sku: string; quantity: number }>;
  };
  reasons: Array<{ code: string; label: string }>;
};

export function CreateReturnForm({ initialNumber, onCreated }: { initialNumber: string; onCreated: (request: ReturnDetail) => void }) {
  const [number, setNumber] = useState(initialNumber);
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [reasonCode, setReasonCode] = useState("");
  const [details, setDetails] = useState("");
  const [deadlineReviewReason, setDeadlineReviewReason] = useState("");
  const [replacement, setReplacement] = useState(false);
  const [replacementVariantId, setReplacementVariantId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"lookup" | "create" | null>(null);
  const pending = useRef(false);
  const operation = useRef<{ body: string; key: string } | null>(null);
  const mounted = useMountedRef();

  const findOrder = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending.current || !number.trim()) return;
    pending.current = true;
    setBusy("lookup");
    setError("");
    setLookup(null);
    setQuantities({});
    setDetails("");
    setReasonCode("");
    setDeadlineReviewReason("");
    setReplacement(false);
    setReplacementVariantId("");
    try {
      setLookup(await commerceApi<Lookup>(`/api/v1/admin/returns/order-lookup${toQuery({ number: number.trim() })}`));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The order could not be loaded");
    } finally {
      pending.current = false;
      setBusy(null);
    }
  };

  const items = (lookup?.eligibility.remainingItems || []).flatMap(item => {
    const quantity = Number(quantities[item.variantId] || 0);
    return quantity > 0 ? [{ variantId: item.variantId, quantity }] : [];
  });

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending.current || !lookup?.eligibility.eligible || !items.length || !reasonCode || details.trim().length < 5 || (replacement && !replacementVariantId)) return;
    if (lookup.eligibility.deadline?.needsReview && deadlineReviewReason.trim().length < 10) return;
    const body = JSON.stringify({ orderId: lookup.order.id, reasonCode, details: details.trim(), items,
      ...(lookup.eligibility.deadline?.needsReview ? { deadlineReviewReason: deadlineReviewReason.trim() } : {}),
      ...(replacement ? { replacementVariantId } : {}),
    });
    if (operation.current?.body !== body) operation.current = { body, key: crypto.randomUUID() };
    pending.current = true;
    setBusy("create");
    setError("");
    try {
      const created = await commerceApi<ReturnDetail>("/api/v1/admin/returns", {
        method: "POST", body, headers: { "Idempotency-Key": operation.current.key },
      });
      if (mounted.current) onCreated(created);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The return could not be requested");
    } finally {
      pending.current = false;
      setBusy(null);
    }
  };

  return <div className="ops-detail-stack" aria-busy={Boolean(busy)}>
    <form className="ops-detail-card ops-create-return" onSubmit={event => void findOrder(event)}>
      <label>Order number<input value={number} onChange={event => { setNumber(event.target.value); setLookup(null); setError(""); }} required minLength={3} maxLength={101} disabled={Boolean(busy)} /></label>
      <button className="secondary" type="submit" disabled={Boolean(busy) || !number.trim()}>{busy === "lookup" ? "Finding order…" : "Find order"}</button>
    </form>
    {error && <p className="ops-resolved-callout" role="alert">{error}</p>}
    {lookup && <form className="ops-detail-card ops-create-return" onSubmit={event => void submit(event)}>
      <div><h3>Order #{lookup.order.number}</h3><StatusBadge value={lookup.order.status} />{lookup.order.guest && <p>Guest checkout</p>}</div>
      {lookup.eligibility.eligible ? <>
        <fieldset disabled={Boolean(busy)}>
          <legend>Quantities to return</legend>
          {lookup.eligibility.remainingItems.map(item => <label className="ops-return-quantity" key={item.variantId}>
            <span>{item.name}<small>{item.sku} · Up to {item.quantity}</small></span>
            <input aria-label={`Quantity to return for ${item.name} (${item.sku})`} type="number" min={0} max={Math.min(item.quantity, 1000)} step={1} inputMode="numeric" value={quantities[item.variantId] ?? ""} placeholder="0" onChange={event => setQuantities(current => ({ ...current, [item.variantId]: event.target.value }))} />
          </label>)}
        </fieldset>
        <label>Return reason<select value={reasonCode} onChange={event => setReasonCode(event.target.value)} disabled={Boolean(busy)} required>
          <option value="">Choose a reason</option>
          {lookup.reasons.map(reason => <option value={reason.code} key={reason.code}>{reason.label}</option>)}
        </select></label>
        <label>Customer-visible details<textarea value={details} onChange={event => setDetails(event.target.value)} maxLength={900} minLength={5} required disabled={Boolean(busy)} /></label>
        <label><span><input type="checkbox" checked={replacement} onChange={event => { setReplacement(event.target.checked); setReplacementVariantId(""); }} disabled={Boolean(busy)} /> Request a replacement</span></label>
        {replacement && <ExchangeOptionPicker endpoint={`/api/v1/admin/orders/${encodeURIComponent(lookup.order.id)}/exchange-options`} selection={items} value={replacementVariantId} onChange={setReplacementVariantId} disabled={Boolean(busy)} />}
        {lookup.eligibility.deadline?.needsReview && <label>Staff deadline review reason<textarea value={deadlineReviewReason} onChange={event => setDeadlineReviewReason(event.target.value)} minLength={10} maxLength={500} required disabled={Boolean(busy)} /><small>{lookup.eligibility.deadline.reason} Record why the request should go ahead.</small></label>}
        <p>The request starts with review. Approval, receipt and reimbursement are recorded separately.</p>
        <button className="primary" type="submit" disabled={Boolean(busy) || !items.length || !reasonCode || details.trim().length < 5 || (replacement && !replacementVariantId) || Boolean(lookup.eligibility.deadline?.needsReview && deadlineReviewReason.trim().length < 10)}>{busy === "create" ? "Submitting request…" : replacement ? "Request replacement" : "Request return"}</button>
      </> : <p role="status">{lookup.eligibility.reason}</p>}
    </form>}
  </div>;
}
