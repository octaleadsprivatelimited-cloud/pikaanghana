import { Prisma, type OrderStatus } from "@prisma/client";
import type { StoredOrder, StoredShipment } from "./store.js";
import type { AdminOrderViewFilters, AdminOrderViews } from "./admin-order-view-contract.js";
import { historyOrderChannel, orderChannelValues, orderFulfilmentViewValues, orderPaymentViewValues } from "./admin-order-view-contract.js";
import { z } from "zod";

const checkoutKey = "^[a-f0-9]{64}\\.[a-f0-9]{64}$";
const checkoutPattern = new RegExp(checkoutKey);
const gatewayFunded = ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"];
const refundStatuses = ["PARTIALLY_REFUNDED", "REFUNDED"];
export const newOrderStatuses: OrderStatus[] = ["PENDING", "PAYMENT_PENDING", "PAID", "CONFIRMED"];
const wholeOrderDispatch = ["SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"];
const parcelDispatch = [...wholeOrderDispatch, "RETURNED"];
const shipmentDispatch = [...parcelDispatch, "IN_TRANSIT", "PICKED_UP", "AT_DESTINATION_HUB", "PARTIAL_DELIVERY", "RETURN_TO_SENDER", "RETURNED_TO_SENDER"];
const coerceMinor = (amount?: number) => Math.round((amount ?? 0) * 100);

export const adminOrderViewSchema = z.object({
  payment: z.enum(orderPaymentViewValues).optional(),
  fulfilment: z.enum(orderFulfilmentViewValues).optional(),
  channel: z.enum(orderChannelValues).optional(),
  customer: z.string().trim().max(120).optional(),
  queue: z.literal("new").optional(),
});

export function memoryAdminOrderViews(order: StoredOrder): AdminOrderViews {
  const createdWith = order.history.filter(entry => !entry.from).map(entry => entry.source);
  const recorded = historyOrderChannel(createdWith);
  const channel = recorded === "UNKNOWN" && checkoutPattern.test(order.idempotencyKey) ? "ONLINE_STORE" : recorded;

  const total = coerceMinor(order.total);
  const record = order.payment;
  const paymentStatus = record?.status || "";
  const captured = gatewayFunded.includes(paymentStatus) && (!record?.currency || record.currency === "INR") ? coerceMinor(record?.amount) : 0;
  const cod = !record && order.invoiceSnapshot?.paymentMethod === "cod";
  const reimbursed = cod && (coerceMinor(order.invoiceSnapshot?.manualReimbursement?.amount) > 0 || order.history.some(entry => entry.source === "MANUAL_COD_REIMBURSEMENT"));
  let payment: AdminOrderViews["payment"] = "UNPAID";
  if ((cod && order.status === "REFUNDED") || (captured > 0 && paymentStatus === "REFUNDED")) payment = "REFUNDED";
  else if (reimbursed || (captured > 0 && refundStatuses.includes(paymentStatus))) payment = "PARTIALLY_REFUNDED";
  else if (captured > 0) payment = captured >= total ? "PAID" : "PARTIALLY_PAID";

  const totalUnits = order.lines.reduce((sum, line) => sum + line.quantity, 0);
  // Parcel allocations describe dispatch rather than how many parcels arrived.
  const parcels = order.parcels || [];
  const allocated = parcels.filter(parcel => parcelDispatch.includes(parcel.status)).reduce((sum, parcel) =>
    sum + (parcel.items || []).reduce((units, line) => units + line.quantity, 0), 0);
  const wholeShipment = (shipment?: StoredShipment) => shipment && shipmentDispatch.includes(shipment.status);
  const shipped = wholeOrderDispatch.includes(order.status) || order.history.some(entry => wholeOrderDispatch.includes(entry.to)) || wholeShipment(order.shipment);
  const fulfilment = parcels.length ? allocated > 0 ? allocated >= totalUnits ? "FULFILLED" : "PARTIALLY_FULFILLED" : "UNFULFILLED"
    : shipped ? "FULFILLED" : "UNFULFILLED";
  return { payment, fulfilment, channel };
}

export function matchesAdminOrderViews(views: AdminOrderViews, input: AdminOrderViewFilters) {
  return (!input.payment || views.payment === input.payment) && (!input.fulfilment || views.fulfilment === input.fulfilment) && (!input.channel || views.channel === input.channel);
}

const hasHistory = (sources: Prisma.Sql, created = false) => Prisma.sql`EXISTS (
  SELECT 1 FROM \`OrderHistory\` history WHERE history.orderId = o.id AND ${sources}${created ? Prisma.sql` AND history.fromStatus IS NULL` : Prisma.empty}
)`;
const channelSql = Prisma.sql`CASE
  WHEN ${hasHistory(Prisma.sql`history.source = 'LOCAL_POS'`, true)} THEN 'POS'
  WHEN ${hasHistory(Prisma.sql`history.source = 'B2B_CHECKOUT'`, true)} THEN 'B2B'
  WHEN ${hasHistory(Prisma.sql`history.source = 'ADMIN_DRAFT'`, true)} OR EXISTS (SELECT 1 FROM \`DraftOrder\` draft WHERE draft.placedOrderId = o.id) THEN 'DRAFT_ORDER'
  WHEN ${hasHistory(Prisma.sql`history.source = 'CHECKOUT'`, true)} OR REGEXP_LIKE(o.idempotencyKey, ${checkoutKey}, 'c') THEN 'ONLINE_STORE'
  ELSE 'UNKNOWN' END`;
const fulfilledSql = Prisma.sql`CASE
  WHEN EXISTS (SELECT 1 FROM \`Shipment\` s JOIN \`ShipmentItem\` a ON a.shipmentId = s.id WHERE s.orderId = o.id) THEN
    CASE WHEN parcel.units <= 0 THEN 'UNFULFILLED'
      WHEN parcel.units >= COALESCE((SELECT SUM(i.quantity) FROM \`OrderItem\` i WHERE i.orderId = o.id), 0) THEN 'FULFILLED'
      ELSE 'PARTIALLY_FULFILLED' END
  WHEN o.status IN (${Prisma.join(wholeOrderDispatch)}) OR ${hasHistory(Prisma.sql`history.toStatus IN (${Prisma.join(wholeOrderDispatch)})`)} OR EXISTS (
    SELECT 1 FROM \`Shipment\` s WHERE s.orderId = o.id AND s.status IN (${Prisma.join(shipmentDispatch)})
  ) THEN 'FULFILLED'
  ELSE 'UNFULFILLED' END`;
const isCod = Prisma.sql`JSON_UNQUOTE(JSON_EXTRACT(o.addressSnapshot, '$.paymentMethod')) = 'cod' AND NOT EXISTS (SELECT 1 FROM \`Payment\` p WHERE p.orderId = o.id)`;
const paidSql = Prisma.sql`CASE
  WHEN (${isCod} AND o.status = 'REFUNDED') OR (payment.captured > 0 AND payment.refunded = payment.captured) THEN 'REFUNDED'
  WHEN payment.hasRefund OR (${isCod} AND EXISTS (
    SELECT 1 FROM \`OrderHistory\` h WHERE h.orderId = o.id AND h.source = 'MANUAL_COD_REIMBURSEMENT'
  )) THEN 'PARTIALLY_REFUNDED'
  WHEN payment.captured + cod.collected >= o.total AND payment.captured + cod.collected > 0 THEN 'PAID'
  WHEN payment.captured + cod.collected > 0 THEN 'PARTIALLY_PAID'
  ELSE 'UNPAID' END`;

// Use a correlated view for the candidate orders so filtering happens before pagination.
// The aggregates also give the list its badges without loading all payment and shipment histories.
export function orderViewDimensions(views: { payment?: boolean; fulfilment?: boolean }) {
  return Prisma.sql`
    ${views.payment ? Prisma.sql`
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(p.amount), 0) AS captured,
          COALESCE(SUM(CASE WHEN p.status = 'REFUNDED' THEN p.amount ELSE 0 END), 0) AS refunded,
          COALESCE(MAX(p.status IN (${Prisma.join(refundStatuses)})), 0) AS hasRefund
        FROM \`Payment\` p WHERE p.orderId = o.id AND p.currency = o.currency AND p.amount > 0 AND p.status IN (${Prisma.join(gatewayFunded)})
          AND (NULLIF(TRIM(p.gatewayTransactionId), '') IS NULL OR NOT EXISTS (
            SELECT 1 FROM \`Payment\` newer WHERE newer.orderId = p.orderId AND newer.provider = p.provider
              AND newer.currency = p.currency AND newer.amount > 0 AND newer.status IN (${Prisma.join(gatewayFunded)})
              AND BINARY newer.gatewayTransactionId = BINARY p.gatewayTransactionId
              AND (newer.createdAt > p.createdAt OR (newer.createdAt = p.createdAt AND newer.id > p.id))
          ))
      ) payment
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(e.collectedMinor) / 100, 0) AS collected
        FROM \`CodRemittanceEntry\` e JOIN \`CodRemittance\` c ON c.id = e.remittanceId
        WHERE e.orderId = o.id AND c.reconciledAt IS NOT NULL AND ${isCod}
      ) cod` : Prisma.empty}
    ${views.fulfilment ? Prisma.sql`
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(a.quantity), 0) AS units FROM \`Shipment\` s JOIN \`ShipmentItem\` a ON a.shipmentId = s.id
        WHERE s.orderId = o.id AND s.status IN (${Prisma.join(parcelDispatch)})
      ) parcel` : Prisma.empty}`;
}

function orderCustomerSearch(search: string) {
  const pattern = `%${search.replaceAll("=", "==").replaceAll("%", "=%").replaceAll("_", "=_")}%`;
  const searchFields = ["name", "email", "phone"].map(key => {
    const value = Prisma.sql`JSON_EXTRACT(o.addressSnapshot, ${`$.contact.${key}`})`;
    return Prisma.sql`(JSON_TYPE(${value}) = 'STRING' AND JSON_UNQUOTE(${value}) COLLATE utf8mb4_unicode_ci LIKE ${pattern} ESCAPE '=')`;
  });
  return Prisma.sql`(${Prisma.join(searchFields, " OR ")} OR EXISTS (
    SELECT 1 FROM \`User\` u WHERE u.id = o.userId AND (u.name LIKE ${pattern} ESCAPE '=' OR u.email LIKE ${pattern} ESCAPE '=' OR u.mobile LIKE ${pattern} ESCAPE '=')
  ))`;
}

export function orderViewWhere(input: AdminOrderViewFilters & { status?: string; archive?: string; tag?: string; from?: Date; until?: Date; search?: string; queue?: "new" }) {
  const conditions = [Prisma.sql`1 = 1`];
  if (input.payment) conditions.push(Prisma.sql`(${paidSql}) = ${input.payment}`);
  if (input.fulfilment) conditions.push(Prisma.sql`(${fulfilledSql}) = ${input.fulfilment}`);
  if (input.channel) conditions.push(Prisma.sql`(${channelSql}) = ${input.channel}`);
  if (input.customer) conditions.push(orderCustomerSearch(input.customer));
  if (input.queue) conditions.push(Prisma.sql`o.status IN (${Prisma.join(newOrderStatuses)})`);
  if (input.status) conditions.push(Prisma.sql`o.status = ${input.status}`);
  if (input.archive === "active") conditions.push(Prisma.sql`o.archivedAt IS NULL`);
  if (input.archive === "archived") conditions.push(Prisma.sql`o.archivedAt IS NOT NULL`);
  if (input.tag) conditions.push(Prisma.sql`JSON_CONTAINS(o.workspace, JSON_QUOTE(${input.tag}), '$.tags')`);
  if (input.from) conditions.push(Prisma.sql`o.createdAt >= ${input.from}`);
  if (input.until) conditions.push(Prisma.sql`o.createdAt < ${input.until}`);
  if (input.search) {
    const pattern = `%${input.search.replaceAll("=", "==").replaceAll("%", "=%").replaceAll("_", "=_")}%`;
    conditions.push(Prisma.sql`(${orderCustomerSearch(input.search)} OR o.number LIKE ${pattern} ESCAPE '=' OR EXISTS (
      SELECT 1 FROM \`OrderItem\` i WHERE i.orderId = o.id AND (i.name LIKE ${pattern} ESCAPE '=' OR i.sku LIKE ${pattern} ESCAPE '=')
    ))`);
  }
  return Prisma.join(conditions, " AND ");
}

export function readAdminOrderViewBadges(tx: Prisma.TransactionClient, ids: string[]) {
  if (!ids.length) return Promise.resolve([] as Array<AdminOrderViews & { id: string }>);
  return tx.$queryRaw<Array<AdminOrderViews & { id: string }>>`
    SELECT o.id, ${paidSql} AS payment, ${fulfilledSql} AS fulfilment, ${channelSql} AS channel
    FROM \`Order\` o ${orderViewDimensions({ payment: true, fulfilment: true })}
    WHERE o.id IN (${Prisma.join(ids)})
  `;
}
