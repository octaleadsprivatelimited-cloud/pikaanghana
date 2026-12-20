import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { queueOrderLifecycleEmail } from "./lifecycle-notifications.js";
import { assertConfirmedCod } from "./cod-confirmation.js";
import { assertFulfillablePayment } from "./payment-lifecycle.js";
import type { StoredOrder } from "./store.js";

export const deliveryActionParams = z.object({ id: z.string().uuid(), shipmentId: z.string().uuid() }).strict();
const note = z.string().trim().min(3).max(350);
export const deliveryCaseAction = z.object({
  action: z.enum(["REPORT_FAILED", "REATTEMPT", "RETURN_TO_SENDER", "RETURN_RECEIVED"]),
  reason: note,
  expectedStatus: z.string().min(1).max(40),
}).strict();

export const pickupAction = z.object({ action: z.enum(["READY", "COLLECT"]), confirmed: z.literal(true) }).strict();

export async function recordStorePickup(db: PrismaClient, orderId: string, actorId: string, action: z.infer<typeof pickupAction>["action"]) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${orderId} FOR UPDATE`;
    const order = await tx.order.findUnique({ where: { id: orderId }, select: {
      status: true, addressSnapshot: true,
      shipments: { select: { id: true, status: true, provider: true }, take: 2 },
      payments: { select: { id: true, amount: true, status: true }, orderBy: { createdAt: "desc" }, take: 1 },
    } });
    if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found.");
    const snapshot = order.addressSnapshot as StoredOrder["invoiceSnapshot"];
    const selection = snapshot?.shippingSelection;
    if (selection?.fulfillment !== "PICKUP" || !selection.pickup || snapshot?.redacted)
      throw new AppError(409, "NOT_STORE_PICKUP", "This order was not placed for store pickup.");
    const active = order.shipments[0];
    const targetShipment = action === "READY" ? "READY_FOR_PICKUP" : "COLLECTED";
    const targetOrder = action === "READY" ? "SHIPPED" : "DELIVERED";
    if (order.shipments.length > 1 || active && active.provider !== "pickup")
      throw new AppError(409, "SHIPMENT_CONFLICT", "Another shipment already exists for this order.");
    if (active?.status === targetShipment || active?.status === "COLLECTED" && action === "READY") return { duplicate: true, orderStatus: order.status };
    if (action === "READY" && (active || order.status !== "PACKED") ||
      action === "COLLECT" && (active?.status !== "READY_FOR_PICKUP" || order.status !== "SHIPPED"))
      throw new AppError(409, "PICKUP_STATE_CHANGED", "Complete the prior pickup step before continuing.");
    assertConfirmedCod(snapshot);
    const payment = order.payments[0];
    assertFulfillablePayment(payment?.status);
    if (payment) {
      const refunds = await tx.refund.aggregate({ where: { paymentId: payment.id, status: { in: ["PENDING", "SUCCEEDED"] } }, _sum: { amount: true } });
      if (refunds._sum.amount?.gte(payment.amount)) throw new AppError(409, "ORDER_REFUND_IN_PROGRESS", "Review the refund before releasing this order.");
    }
    const shipment = active
      ? await tx.shipment.update({ where: { id: active.id }, data: { status: targetShipment }, select: { id: true } })
      : await tx.shipment.create({ data: { orderId, provider: "pickup", courier: selection.pickup.label, status: targetShipment, idempotencyKey: `ship:${orderId}` }, select: { id: true } });
    await tx.order.update({ where: { id: orderId }, data: { status: targetOrder } });
    await tx.orderHistory.create({ data: { orderId, fromStatus: order.status, toStatus: targetOrder, actorId, source: "STORE_PICKUP" } });
    await tx.trackingEvent.create({ data: { shipmentId: shipment.id, providerEventId: `pickup:${shipment.id}:${action}`, status: targetShipment, occurredAt: new Date() } });
    await tx.auditLog.create({ data: { userId: actorId, action: "shipping.pickup_changed", resource: "shipment", resourceId: shipment.id, after: { status: targetShipment, orderId } } });
    await queueOrderLifecycleEmail(tx, orderId, "order.delivery_update", `${shipment.id}:${action}`, { status: targetShipment });
    return { duplicate: false, orderStatus: targetOrder };
  });
}

const exceptionStates = new Set(["UNDELIVERED", "RETURN_TO_SENDER", "RETURNED_TO_SENDER", "LOST", "DAMAGED", "DESTROYED", "PICKUP_EXCEPTION", "PICKUP_ERROR", "COURIER_CANCELLED"]);
const reportingStates = new Set(["SHIPPED", "OUT_FOR_DELIVERY", "IN_TRANSIT", "AT_DESTINATION_HUB", "DELAYED", "PICKED_UP", "PARTIAL_DELIVERY"]);
const staffActions = {
  REPORT_FAILED: { allowed: reportingStates, nextStatus: "UNDELIVERED" },
  REATTEMPT: { allowed: new Set(["UNDELIVERED", "PICKUP_EXCEPTION", "PICKUP_ERROR"]), nextStatus: "OUT_FOR_DELIVERY" },
  RETURN_TO_SENDER: { allowed: new Set(["UNDELIVERED", "PICKUP_EXCEPTION", "PICKUP_ERROR"]), nextStatus: "RETURN_TO_SENDER" },
  RETURN_RECEIVED: { allowed: new Set(["RETURN_TO_SENDER"]), nextStatus: "RETURNED_TO_SENDER" },
};
export async function assertDeliveryExceptionResolved(tx: Prisma.TransactionClient, orderId: string, shipmentId?: string) {
  const blocked = await tx.shipment.findFirst({ where: { orderId, ...(shipmentId && { id: shipmentId }), status: { in: [...exceptionStates] } }, select: { id: true } });
  if (blocked) throw new AppError(409, "DELIVERY_EXCEPTION_OPEN", "Resolve the shipment exception before marking this order or parcel delivered.");
}

export async function listDeliveryCases(db: PrismaClient) {
  return db.shipment.findMany({
    where: { status: { in: [...exceptionStates] } }, take: 100, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, orderId: true, status: true, provider: true, awb: true, courier: true, order: { select: { number: true } } },
  });
}

export async function updateDeliveryCase(db: PrismaClient, orderId: string, shipmentId: string, actorId: string, input: z.infer<typeof deliveryCaseAction>) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${orderId} FOR UPDATE`;
    const shipment = await tx.shipment.findFirst({ where: { id: shipmentId, orderId }, select: { id: true, status: true, provider: true, order: { select: { status: true, addressSnapshot: true } } } });
    if (!shipment) throw new AppError(404, "SHIPMENT_NOT_FOUND", "Shipment not found.");
    const snapshot = shipment.order.addressSnapshot as StoredOrder["invoiceSnapshot"];
    if (snapshot?.shippingSelection?.fulfillment === "PICKUP") throw new AppError(409, "PICKUP_REQUIRES_HANDOFF", "Use the pickup handoff actions for a store pickup.");
    const permittedOrderStatus = ["PACKED", "SHIPPED", "OUT_FOR_DELIVERY"].includes(shipment.order.status);
    const transition = staffActions[input.action];
    if (!permittedOrderStatus || shipment.status !== input.expectedStatus || !transition.allowed.has(shipment.status))
      throw new AppError(409, "DELIVERY_CASE_CHANGED", "The shipment no longer allows this action. Refresh its latest status.");
    await tx.shipment.update({ where: { id: shipment.id }, data: { status: transition.nextStatus } });
    const log = await tx.auditLog.create({ data: {
      userId: actorId, action: "shipping.exception_changed", resource: "shipment", resourceId: shipment.id,
      before: { status: shipment.status }, after: { status: transition.nextStatus, action: input.action, reason: input.reason, orderId },
    }, select: { id: true } });
    await tx.trackingEvent.create({ data: { shipmentId, providerEventId: `delivery-exception:${log.id}`, status: transition.nextStatus, occurredAt: new Date() } });
    await queueOrderLifecycleEmail(tx, orderId, "order.delivery_update", log.id, { status: transition.nextStatus });
    return { status: transition.nextStatus };
  });
}

const deliveryDate = z.iso.date();
export const deliveryEstimateUpdate = z.object({ earliest: deliveryDate, latest: deliveryDate, reason: note }).strict()
  .refine(value => value.latest >= value.earliest, { path: ["latest"], message: "Choose a latest date on or after the earliest date." });

export async function updateDeliveryEstimate(db: PrismaClient, orderId: string, actorId: string, input: z.infer<typeof deliveryEstimateUpdate>) {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(new Date());
  const duration = new Date(input.latest).getTime() - new Date(today).getTime();
  if (input.earliest < today || duration > 90 * 86_400_000)
    throw new AppError(422, "DELIVERY_DATE_INVALID", "Choose India dates within the next 90 days.");
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${orderId} FOR UPDATE`;
    const order = await tx.order.findUnique({ where: { id: orderId }, select: { status: true, addressSnapshot: true } });
    if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found.");
    const snapshot = order.addressSnapshot as StoredOrder["invoiceSnapshot"];
    if (!snapshot?.shippingSelection || snapshot.redacted || !["CONFIRMED", "PAID", "PROCESSING", "PACKED", "SHIPPED", "OUT_FOR_DELIVERY"].includes(order.status))
      throw new AppError(409, "DELIVERY_DATE_UNAVAILABLE", "This order is not eligible for an estimated date change.");
    const { earliest, latest } = input;
    const prior = snapshot.shippingSelection.estimatedDelivery;
    if (prior?.earliest === earliest && prior.latest === latest) return prior;
    const estimatedDelivery = { earliest, latest };
    await tx.order.update({ where: { id: orderId }, data: { addressSnapshot: {
      ...(order.addressSnapshot as Prisma.InputJsonObject),
      shippingSelection: { ...snapshot.shippingSelection, estimatedDelivery },
    } } });
    const log = await tx.auditLog.create({ data: {
      userId: actorId, action: "shipping.estimate_changed", resource: "order", resourceId: orderId,
      before: { estimatedDelivery: prior ?? null }, after: { estimatedDelivery, reason: input.reason },
    }, select: { id: true } });
    await queueOrderLifecycleEmail(tx, orderId, "order.delivery_update", log.id, { status: "ETA_CHANGED", earliest, latest });
    return estimatedDelivery;
  });
}
