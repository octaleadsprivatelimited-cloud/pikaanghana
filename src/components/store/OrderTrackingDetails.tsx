import { Check, Truck } from "lucide-react";
import "./order-tracking.css";

export type OrderHistoryEvent = { to: string; at: string };
export type OrderShipmentDetails = {
  status?: string | null;
  courier?: string | null;
  awb?: string | null;
  trackingUrl?: string | null;
  events?: Array<{ status: string; occurredAt: string }>;
  items?: Array<{ name: string; sku: string; quantity: number }>;
};
export type FulfillmentTotals = { total: number; dispatched: number; delivered: number };

export function orderStatusText(status: string) {
  return status.replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function TrackingTimeline({ events }: { events: Array<{ status: string; at: string }> }) {
  return <ol className="order-tracking-timeline" role="list">
    {events.map((event, index) => {
      const latest = index === events.length - 1;
      const date = new Date(event.at);
      return <li className={latest ? "current" : "done"} key={`${event.status}-${event.at}-${index}`}>
        <i aria-hidden="true">{latest ? <Truck /> : <Check />}</i>
        <span>
          <b>{orderStatusText(event.status)}</b>
          {!Number.isNaN(date.getTime()) && <time dateTime={event.at}>{date.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST</time>}
        </span>
      </li>;
    })}
  </ol>;
}

export function OrderTrackingDetails({ history = [], shipment, parcels = [], fulfillment }: {
  history?: OrderHistoryEvent[];
  shipment?: OrderShipmentDetails | null;
  parcels?: OrderShipmentDetails[];
  fulfillment?: FulfillmentTotals;
}) {
  const trackingUrl = shipment?.trackingUrl?.startsWith("https://") ? shipment.trackingUrl : null;
  const carrierEvents = shipment?.events || [];
  return <div className="order-tracking-details">
    {parcels.length > 0 && <section aria-label="Order parcels">
      <h3>Order parcels</h3>
      {fulfillment && <p>{fulfillment.dispatched} of {fulfillment.total} units dispatched · {fulfillment.delivered} delivered</p>}
      {parcels.map((parcel, index) => <details key={index} className="order-tracking-parcel">
        <summary>Parcel {index + 1} · {orderStatusText(parcel.status || "SHIPPED")}</summary>
        {parcel.courier && <p>{parcel.courier}{parcel.awb && ` · ${parcel.awb}`}</p>}
        {parcel.trackingUrl?.startsWith("https://") && <a className="order-tracking-link" href={parcel.trackingUrl} target="_blank" rel="noreferrer">Open courier tracking</a>}
        <ul>{parcel.items?.map((item, itemIndex) => <li key={`${item.sku}-${itemIndex}`}>{item.name} × {item.quantity}</li>)}</ul>
        {parcel.events && parcel.events.length > 0 && <TrackingTimeline events={parcel.events.map(event => ({ status: event.status, at: event.occurredAt }))} />}
      </details>)}
    </section>}
    {shipment && <section aria-label="Shipment information">
      <dl className="order-shipment-meta">
        {shipment.courier && <div><dt>Courier</dt><dd>{shipment.courier}</dd></div>}
        {shipment.status && <div><dt>Shipment status</dt><dd>{orderStatusText(shipment.status)}</dd></div>}
        {shipment.awb && <div><dt>Tracking number</dt><dd>{shipment.awb}</dd></div>}
      </dl>
      {trackingUrl && <a className="order-tracking-link" href={trackingUrl} target="_blank" rel="noreferrer">Open courier tracking</a>}
    </section>}
    {history.length > 0 && <section aria-label="Order history">
      <h3>Order history</h3>
      <TrackingTimeline events={history.map((event) => ({ status: event.to, at: event.at }))} />
    </section>}
    {carrierEvents.length > 0 && <section aria-label="Courier updates">
      <h3>Courier updates</h3>
      <TrackingTimeline events={carrierEvents.map((event) => ({ status: event.status, at: event.occurredAt }))} />
    </section>}
    {!history.length && !shipment && !parcels.length && <p>Updates will appear here as your order progresses.</p>}
  </div>;
}
