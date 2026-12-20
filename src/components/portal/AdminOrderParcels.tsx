import { useState } from "react";
import { Package } from "lucide-react";
import { money } from "@/data/commerce";
import { commerceApi } from "@/lib/commerce-api";
import { orderStatusText } from "../store/OrderTrackingDetails";
import "./admin-order-parcels.css";

type ParcelLine = { orderItemId: string; name?: string; sku?: string; quantity: number };
export type AdminParcel = {
  id: string;
  status: string;
  courier?: string | null;
  awb?: string | null;
  trackingUrl?: string | null;
  codExpectedMinor?: number;
  items?: ParcelLine[];
};

export function AdminOrderParcels({ orderId, lines, parcels, canDispatch, canUpdate, disabled, onRefresh }: {
  orderId: string;
  lines: ParcelLine[];
  parcels: AdminParcel[];
  canDispatch: boolean;
  canUpdate: boolean;
  disabled: boolean;
  onRefresh: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [courier, setCourier] = useState("");
  const [awb, setAwb] = useState("");
  const [trackingUrl, setTrackingUrl] = useState("");
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [retry, setRetry] = useState<{ body: string; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const id = encodeURIComponent(orderId);
  const allItems = parcels.flatMap(parcel => parcel.items || []);
  const available = lines.map(line => ({ ...line, remaining: line.quantity - allItems
    .filter(item => item.orderItemId === line.orderItemId).reduce((sum, item) => sum + item.quantity, 0),
  })).filter(line => line.remaining > 0);
  const selectedUnits = available.map(line => ({ orderItemId: line.orderItemId, quantity: quantities[line.orderItemId] || 0 })).filter(line => line.quantity > 0);
  const unavailable = disabled || busy;
  const allowNew = canDispatch && available.length > 0;

  const perform = async (operation: () => Promise<unknown>, success: string) => {
    setBusy(true);
    setNotice("");
    setError("");
    try {
      await operation();
      setNotice(success);
      await onRefresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The parcel update could not be recorded");
    } finally { setBusy(false); }
  };

  if (!allowNew && !parcels.length && !error) return null;
  return <section className="admin-order-parcels" aria-label="Order parcels">
    <header><h3><Package /> Parcels</h3>
      <span>{allItems.reduce((sum, item) => sum + item.quantity, 0)} of {lines.reduce((sum, item) => sum + item.quantity, 0)} units dispatched</span>
    </header>
    {parcels.map((parcel, index) => <article key={parcel.id}>
      <h4>Parcel {index + 1} · {orderStatusText(parcel.status)}</h4>
      <p>{[parcel.courier, parcel.awb].filter(Boolean).join(" · ")}</p>
      {parcel.codExpectedMinor !== undefined && <p>COD to collect {money(parcel.codExpectedMinor / 100)}</p>}
      {parcel.trackingUrl && <a href={parcel.trackingUrl} target="_blank" rel="noreferrer">Open courier tracking</a>}
      <ul>{parcel.items?.map(item => <li key={item.orderItemId}>{item.name || item.sku} × {item.quantity}</li>)}</ul>
      {canUpdate && parcel.status !== "DELIVERED" && <div className="parcel-actions">
        {parcel.status === "SHIPPED" && <button className="secondary" type="button" disabled={unavailable} onClick={() => void perform(() => commerceApi(`/api/v1/admin/orders/${id}/parcels/${parcel.id}/status`, { method: "PATCH", body: JSON.stringify({ status: "OUT_FOR_DELIVERY" }) }), "Parcel is out for delivery")}>Out for delivery</button>}
        <button className="secondary" type="button" disabled={unavailable} onClick={() => void perform(() => commerceApi(`/api/v1/admin/orders/${id}/parcels/${parcel.id}/status`, { method: "PATCH", body: JSON.stringify({ status: "DELIVERED" }) }), "Parcel delivery recorded")}>Mark delivered</button>
      </div>}
    </article>)}
    {allowNew && <button className="secondary" type="button" disabled={unavailable} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Close parcel form" : "Dispatch selected items"}</button>}
    {allowNew && open && <form onSubmit={event => {
      event.preventDefault();
      if (!selectedUnits.length || unavailable) return;
      const body = JSON.stringify({ courier: courier.trim(), awb: awb.trim() || undefined, trackingUrl: trackingUrl.trim() || undefined, items: selectedUnits });
      const key = retry?.body === body ? retry.key : crypto.randomUUID();
      setRetry({ body, key });
      void perform(async () => {
        await commerceApi(`/api/v1/admin/orders/${id}/parcels`, { method: "POST", body, headers: { "idempotency-key": key } });
        setRetry(null);
        setQuantities({}); setCourier(""); setAwb(""); setTrackingUrl(""); setOpen(false);
      }, "Parcel dispatch recorded");
    }}>
      <fieldset disabled={unavailable}>
        <legend>Units in this parcel</legend>
        {available.map(line => <label key={line.orderItemId}>
          <span>{line.name} · {line.sku} ({line.remaining} available)</span>
          <input type="number" min="0" max={line.remaining} step="1" value={quantities[line.orderItemId] || 0}
            onChange={event => setQuantities(current => ({ ...current, [line.orderItemId]: Number(event.target.value) }))} />
        </label>)}
        <label>Courier<input required minLength={2} maxLength={100} value={courier} onChange={event => setCourier(event.target.value)} /></label>
        <label>Tracking number<input maxLength={80} pattern="[a-zA-Z0-9_\-]{3,80}" value={awb} onChange={event => setAwb(event.target.value)} /></label>
        <label>Courier tracking URL<input type="url" pattern="https://.*" maxLength={1000} value={trackingUrl} onChange={event => setTrackingUrl(event.target.value)} /></label>
      </fieldset>
      <button className="primary" type="submit" disabled={unavailable || !selectedUnits.length || courier.trim().length < 2}>Record parcel dispatch</button>
    </form>}
    {error && <p role="alert" className="admin-order-alert error">{error}</p>}
    {notice && <p role="status" className="admin-order-alert success">{notice}</p>}
  </section>;
}
