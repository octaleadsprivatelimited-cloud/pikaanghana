import { useEffect, useState } from "react";
import { toast } from "sonner";
import { commerceApi, commerceDownload } from "@/lib/commerce-api";
import "./delivery-services.css";
import type { DeliveryRateExtras } from "../../../commerce-api/src/delivery-service-contract";

type Shipment = { id?: string; status?: string | null; courier?: string | null };
type DeliveryCase = Shipment & { id: string; orderId: string; awb?: string | null; order: { number: string } };
const deliveryActions: Record<string, string> = {
  REPORT_FAILED: "Record failed delivery", REATTEMPT: "Arrange another attempt", RETURN_TO_SENDER: "Start return to sender", RETURN_RECEIVED: "Confirm return to sender received",
};
const activeShipmentStatuses = ["SHIPPED", "OUT_FOR_DELIVERY", "IN_TRANSIT", "AT_DESTINATION_HUB", "DELAYED", "PICKED_UP", "PARTIAL_DELIVERY"];

function availableActions(status?: string | null) {
  if (status === "UNDELIVERED" || status === "PICKUP_EXCEPTION" || status === "PICKUP_ERROR") return ["REATTEMPT", "RETURN_TO_SENDER"];
  if (status === "RETURN_TO_SENDER") return ["RETURN_RECEIVED"];
  return status && activeShipmentStatuses.includes(status) ? ["REPORT_FAILED"] : [];
}

export function DeliveryExceptions() {
  const [cases, setCases] = useState<DeliveryCase[]>();
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    void commerceApi<DeliveryCase[]>("/api/v1/admin/shipping/exceptions").then(data => {
      if (active) { setCases(Array.isArray(data) ? data : []); setError(""); }
    }).catch(error => {
      if (active) setError(error instanceof Error ? error.message : "Delivery exceptions could not be loaded.");
    });
    return () => { active = false; };
  }, [reload]);
  return <section className="panel delivery-ops-panel">
    <div><h3>Delivery exceptions</h3><button type="button" className="secondary" onClick={() => setReload(value => value + 1)}>Refresh cases</button></div>
    {error && <p role="alert">{error}</p>}
    {cases ? (cases.length ? <ul>{cases.map(item => <li key={item.id}>
      <a href={`/admin/shipping?orderId=${encodeURIComponent(item.orderId)}`}>{item.order.number}</a> · {item.courier || "Courier"} · {(item.status || "").toLowerCase().replaceAll("_", " ")}
    </li>)}</ul> : <p>No delivery exceptions recorded.</p>) : !error && <p>Loading delivery exceptions…</p>}
  </section>;
}

export function DeliveryOrderActions({ orderId, orderStatus, selection, shipments, reload }: {
  orderId: string; orderStatus: string; selection?: DeliveryRateExtras | null; shipments: Shipment[]; reload?: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const download = async (shipmentId: string) => {
    setBusy(true); setError("");
    try {
      const file = await commerceDownload(`/api/v1/admin/orders/${orderId}/shipping/${shipmentId}/label`);
      const href = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = href; link.download = `shipping-${shipmentId}.pdf`; link.click();
      window.setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Shipping label could not be downloaded."); }
    finally { setBusy(false); }
  };
  const update = async (path: string, method: string, input: object) => {
    setBusy(true); setError("");
    try {
      await commerceApi(`/api/v1/admin/orders/${encodeURIComponent(orderId)}/${path}`, { method, body: JSON.stringify(input) });
      await reload?.();
      toast.success("Delivery record updated");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Delivery could not be updated."); }
    finally { setBusy(false); }
  };
  const shipping = ["PACKED", "SHIPPED", "OUT_FOR_DELIVERY"].includes(orderStatus);
  const pickup = selection?.pickup;
  const changeEstimate = Boolean(selection) && ["CONFIRMED", "PAID", "PROCESSING", "PACKED", "SHIPPED", "OUT_FOR_DELIVERY"].includes(orderStatus);
  if (!pickup && !shipping && !changeEstimate && !shipments.length) return null;
  return <section className="admin-order-actions delivery-ops-panel">
    <div><h3>{pickup ? "Store pickup" : "Delivery operations"}</h3>{pickup && <p>{pickup.label} · {pickup.address} · {pickup.hours}</p>}</div>
    <div>
      {error && <p role="alert">{error}</p>}
      {!pickup && shipments.filter(shipment => shipment.id && shipment.status !== "AWAITING_AWB").map((shipment, index) => <button key={shipment.id} className="secondary" type="button" disabled={busy} onClick={() => void download(shipment.id!)}>{shipments.length > 1 ? `Parcel ${index + 1} label PDF` : "Shipping label PDF"}</button>)}
      {pickup && ["PACKED", "SHIPPED"].includes(orderStatus) && <form onSubmit={event => {
        event.preventDefault(); void update("pickup", "POST", { action: orderStatus === "PACKED" ? "READY" : "COLLECT", confirmed: true });
      }}>
        <label><input type="checkbox" required disabled={busy} /> {orderStatus === "PACKED" ? "The order is ready at the pickup location" : "The customer collected this order and any amount due was handled at handoff"}</label>
        <button type="submit" className="secondary" disabled={busy}>{orderStatus === "PACKED" ? "Mark ready for pickup" : "Record collection"}</button>
      </form>}
      {shipping && !pickup && shipments.filter(shipment => shipment.id && availableActions(shipment.status).length).map(shipment => (
        <details key={shipment.id}><summary>{shipment.courier || "Shipment"} exception</summary>
          <form onSubmit={event => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            void update(`shipping/${shipment.id}/exception`, "POST", { action: form.get("action"), reason: form.get("reason"), expectedStatus: shipment.status });
          }}>
            <div className="form-row">
              <label>Action<select name="action" disabled={busy}>{availableActions(shipment.status).map(action => <option key={action} value={action}>{deliveryActions[action]}</option>)}</select></label>
              <label>Reason<input name="reason" required minLength={3} maxLength={350} disabled={busy} /></label>
            </div>
            <button type="submit" className="secondary" disabled={busy}>Save shipment update</button>
          </form>
        </details>
      ))}
      {changeEstimate && <details><summary>Change estimated {pickup ? "pickup" : "delivery"} dates</summary>
        <form onSubmit={event => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          void update("shipping/estimate", "PATCH", { earliest: form.get("earliest"), latest: form.get("latest"), reason: form.get("reason") });
        }}>
          <div className="form-row">
            <label>Earliest date<input name="earliest" type="date" defaultValue={selection?.estimatedDelivery?.earliest} required disabled={busy} /></label>
            <label>Latest date<input name="latest" type="date" defaultValue={selection?.estimatedDelivery?.latest} required disabled={busy} /></label>
            <label>Reason<input name="reason" required minLength={3} maxLength={350} disabled={busy} /></label>
          </div>
          <button type="submit" className="secondary" disabled={busy}>Save estimate and notify</button>
        </form>
      </details>}
    </div>
  </section>;
}
