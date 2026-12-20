import type { StoredOrder, StoredPayment } from "./store.js";
import { createHash, timingSafeEqual } from "node:crypto";

export const customerOrderHistory = (order: StoredOrder) => order.history.map(event => ({ to: event.to, at: event.at }));

export function publicCourierTrackingLink(value?: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export function estimatedOrderDelivery(order: StoredOrder) {
  const service = order.shippingSelection;
  if (!service || !Number.isInteger(service.etaDays) || service.etaDays < 0 || service.etaDays > 90
    || ["DELIVERED", "CANCELLED", "REFUNDED", "FAILED", "RTO", "PAYMENT_PENDING"].includes(order.status)) return null;
  if (service.estimatedDelivery && /^\d{4}-\d{2}-\d{2}$/.test(service.estimatedDelivery.earliest) && /^\d{4}-\d{2}-\d{2}$/.test(service.estimatedDelivery.latest))
    return service.estimatedDelivery;
  const placedAt = new Date(order.createdAt);
  if (!Number.isFinite(placedAt.getTime())) return null;
  const day = new Date(`${new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(placedAt)}T00:00:00Z`);
  const dateAfter = (count: number) => {
    const date = new Date(day);
    while (count > 0) {
      date.setUTCDate(date.getUTCDate() + 1);
      if (date.getUTCDay() % 6 !== 0) count--;
    }
    return date.toISOString().slice(0, 10);
  };
  const min = Number.isInteger(service.etaMinDays) && service.etaMinDays! >= 0 ? Math.min(service.etaMinDays!, service.etaDays) : service.etaDays;
  return { earliest: dateAfter(min), latest: dateAfter(service.etaDays) };
}
export function splitFulfilmentTotals(order: StoredOrder) {
  if (!order.parcels?.length) return undefined;
  const total = order.lines.reduce((sum, line) => sum + line.quantity, 0);
  let dispatched = 0, delivered = 0;
  for (const parcel of order.parcels) {
    const units = (parcel.items || []).reduce((sum, item) => sum + item.quantity, 0);
    dispatched += units;
    if (parcel.status === "DELIVERED") delivered += units;
  }
  return { total, dispatched, delivered };
}

export function customerOrderParcels(order: StoredOrder, showReferences = false) {
  return order.parcels?.length ? order.parcels.map(parcel => ({
    courier: parcel.courier || null,
    status: parcel.status,
    awb: showReferences ? parcel.awb || null : undefined,
    trackingUrl: showReferences ? publicCourierTrackingLink(parcel.trackingUrl) : undefined,
    items: parcel.items?.map(({ name, sku, quantity }) => ({ name, sku, quantity })),
    events: parcel.events.map(({ status, occurredAt }) => ({ status, occurredAt })),
  })) : undefined;
}
export function checkoutOrderDto(order: StoredOrder) {
  return {
    id: order.id, number: order.number, status: order.status,
    lines: order.lines.map(line => ({ variantId: line.variantId, name: line.name, sku: line.sku, quantity: line.quantity, unitPrice: line.unitPrice, tax: line.tax })),
    subtotal: order.subtotal, tax: order.tax, shipping: order.shipping, discount: order.discount, total: order.total,
    ...(order.invoiceSnapshot?.codFee ? { codFee: order.invoiceSnapshot.codFee } : {}),
    couponDiscount: order.invoiceSnapshot?.discounts?.coupon ?? order.discount,
    ...(order.invoiceSnapshot?.giftCard && { giftApplied: order.invoiceSnapshot.giftCard.amountMinor / 100 }),
    onlinePaymentDiscount: order.invoiceSnapshot?.discounts?.onlinePayment ?? 0,
    manualReimbursement: order.invoiceSnapshot?.manualReimbursement || null,
    shippingSelection: order.shippingSelection, history: customerOrderHistory(order), createdAt: order.createdAt,
  };
}
export function paymentAttemptDto(payment: (StoredPayment & { environment?: string }) | null | undefined) {
  return payment ? {
    externalId: payment.externalId, clientToken: payment.clientToken, environment: payment.environment,
    provider: payment.provider, status: payment.status, amount: payment.amount, currency: payment.currency,
    gatewayTransactionId: payment.gatewayTransactionId,
  } : null;
}
const contactValue = (value: string) => {
  const trimmed = value.trim().toLowerCase();
  const phone = trimmed.replace(/[\s()-]/g, "").match(/^(?:\+91)?([6-9]\d{9})$/);
  return phone ? `+91${phone[1]}` : trimmed;
};
export function trackingContactMatches(order: StoredOrder, supplied: string) {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  const contact = order.invoiceSnapshot?.contact;
  const expected = [contact?.email, contact?.phone].filter((value): value is string => Boolean(value)).map(value => digest(contactValue(value)));
  if (order.trackingVerificationHash && /^[a-f0-9]{64}$/i.test(order.trackingVerificationHash)) expected.push(Buffer.from(order.trackingVerificationHash, "hex"));
  const candidate = digest(contactValue(supplied));
  return Boolean(supplied.trim()) && expected.some(value => timingSafeEqual(value, candidate));
}
