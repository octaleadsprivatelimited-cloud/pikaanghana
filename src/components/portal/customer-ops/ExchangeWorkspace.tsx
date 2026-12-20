import { useState } from "react";
import { commerceApi } from "@/lib/commerce-api";
import type { ReturnDetail } from "./types";
import { formatCurrency } from "./shared";

export function ExchangeWorkspace({ item, canUpdate, canDispatch, onChanged }: {
  item: ReturnDetail; canUpdate: boolean; canDispatch: boolean; onChanged: (updated: ReturnDetail) => void;
}) {
  const [courier, setCourier] = useState("");
  const [trackingNumber, setTrackingNumber] = useState("");
  const [trackingUrl, setTrackingUrl] = useState("");
  const [reference, setReference] = useState("");
  const [settled, setSettled] = useState(false);
  const [releaseReason, setReleaseReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const exchange = item.exchange;
  if (!exchange) return null;
  const difference = exchange.differenceMinor;
  const canRelease = canUpdate && ["REQUESTED", "APPROVED", "RECEIVED"].includes(exchange.status);
  const submit = async (action: "dispatch" | "release" | "delivered", body?: object) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const updated = await commerceApi<ReturnDetail>(`/api/v1/admin/returns/${encodeURIComponent(item.id)}/exchange/${action}`, {
        method: "POST", ...(body ? { body: JSON.stringify(body) } : {}),
      });
      onChanged(updated);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "The exchange could not be updated"); }
    finally { setBusy(false); }
  };

  return <section className="ops-detail-card" aria-busy={busy}>
    <h3>Replacement</h3>
    <p>{exchange.name} · {exchange.sku} · Qty {exchange.quantity} · {exchange.status.toLowerCase()}</p>
    {difference !== null && exchange.status !== "CANCELLED" && <p>{difference === 0 ? "No price difference." : `${formatCurrency(Math.abs(difference) / 100, exchange.currency)} ${difference > 0 ? "to collect" : "to reimburse"}.`} {exchange.shippingCostMinor !== null && exchange.shippingCostMinor !== undefined && `Store-paid delivery: ${formatCurrency(exchange.shippingCostMinor / 100, "INR")}.`}</p>}
    {exchange.externalReference && <p>Settlement reference {exchange.externalReference}</p>}
    {exchange.courier && <p>{exchange.courier}{exchange.trackingNumber && ` · ${exchange.trackingNumber}`}</p>}
    {canDispatch && exchange.status === "RECEIVED" && difference !== null && <form className="ops-create-return" onSubmit={event => { event.preventDefault(); if (difference === 0 || settled) void submit("dispatch", {
      courier: courier.trim(), trackingNumber: trackingNumber.trim() || undefined, trackingUrl: trackingUrl.trim() || undefined,
      confirmedDifferenceMinor: difference, externalReference: difference ? reference.trim() : undefined,
    }); }}>
      <label>Replacement courier<input value={courier} minLength={2} maxLength={100} required onChange={event => setCourier(event.target.value)} disabled={busy} /></label>
      <label>Tracking number<input value={trackingNumber} pattern="[A-Za-z0-9_\-]{3,80}" maxLength={80} onChange={event => setTrackingNumber(event.target.value)} disabled={busy} /></label>
      <label>Tracking URL<input type="url" value={trackingUrl} maxLength={1000} onChange={event => setTrackingUrl(event.target.value)} disabled={busy} /></label>
      {difference !== 0 && <>
        <label>External transaction reference<input value={reference} minLength={3} maxLength={120} onChange={event => { setReference(event.target.value); setSettled(false); }} required disabled={busy} /></label>
        <label className="ops-receipt-confirmation"><input type="checkbox" checked={settled} onChange={event => setSettled(event.target.checked)} disabled={busy} /><span>I confirm the displayed price difference has been {difference > 0 ? "collected" : "reimbursed"} outside the store.</span></label>
      </>}
      <button className="primary" type="submit" disabled={busy || (difference !== 0 && !settled)}>Record replacement dispatch</button>
    </form>}
    {canDispatch && exchange.status === "DISPATCHED" && <button className="secondary" type="button" disabled={busy} onClick={() => void submit("delivered")}>Mark replacement delivered</button>}
    {canRelease && <details>
      <summary>Release replacement</summary>
      <form className="ops-create-return" onSubmit={event => { event.preventDefault(); void submit("release", { reason: releaseReason.trim() }); }}>
        <p>Release any reserved replacement stock and keep the return open for an alternative resolution.</p>
        <label>Release reason<textarea value={releaseReason} minLength={10} maxLength={500} required onChange={event => setReleaseReason(event.target.value)} disabled={busy} /></label>
        <button className="secondary" type="submit" disabled={busy || releaseReason.trim().length < 10}>Confirm release</button>
      </form>
    </details>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
