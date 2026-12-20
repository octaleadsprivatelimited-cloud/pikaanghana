import { createHash } from "node:crypto";
import { Prisma, type OrderStatus } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { codParcelAllocator } from "./cod-parcel-allocation.js";
import { queueOrderLifecycleEmail } from "./lifecycle-notifications.js";
import { manualShipmentSchema } from "./schemas.js";
import type { StoredOrder } from "./store.js";

export const splitParcelLimit = 20;
const splitPrefix = "parcel:";
const splitSource = "SPLIT_FULFILLMENT";
const allocationSchema = z.object({ orderItemId: z.uuid(), quantity: z.number().int().min(1).max(2000) }).strict();
export const splitDispatchSchema = manualShipmentSchema.omit({ service: true }).extend({
  items: z.array(allocationSchema).min(1).max(100),
}).refine(value => new Set(value.items.map(item => item.orderItemId)).size === value.items.length, "Select each order line only once");
export const splitDeliverySchema = z.object({ status: z.enum(["OUT_FOR_DELIVERY", "DELIVERED"]) }).strict();
export type SplitDispatch = z.infer<typeof splitDispatchSchema>;
export type SplitDeliveryStatus = z.infer<typeof splitDeliverySchema>["status"];

type ParcelOrder = {
  status: OrderStatus;
  addressSnapshot: Prisma.JsonValue;
  items: Array<{ id: string; quantity: number }>;
  shipments: Array<{ id: string; status: string; idempotencyKey: string; allocations: Array<{ orderItemId: string; quantity: number }> }>;
};

const selectParcelOrder = {
  status: true, addressSnapshot: true, total: true, items: { select: { id: true, variantId: true, quantity: true, unitPrice: true, tax: true } },
  shipments: { take: splitParcelLimit + 1, select: { id: true, status: true, idempotencyKey: true, allocations: { select: { orderItemId: true, quantity: true } } } },
} satisfies Prisma.OrderSelect;

async function lockParcelOrder(tx: Prisma.TransactionClient, orderId: string) {
  const locked = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM \`Order\` WHERE id = ${orderId} FOR UPDATE`;
  if (!locked.length) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
  return tx.order.findUniqueOrThrow({ where: { id: orderId }, select: selectParcelOrder });
}

export function splitShipmentWhere(orderId: string): Prisma.ShipmentWhereInput {
  return { orderId, idempotencyKey: { startsWith: splitPrefix } };
}

export async function assertWholeShipment(tx: Prisma.TransactionClient, orderId: string) {
  if (await tx.shipment.findFirst({ where: splitShipmentWhere(orderId), select: { id: true } }))
    throw new AppError(409, "PARCEL_FULFILLMENT_REQUIRED", "Record dispatch or delivery from the order’s Parcels section.");
}

function remainingQuantities(order: ParcelOrder) {
  const remaining = new Map(order.items.map(item => [item.id, item.quantity]));
  for (const shipment of order.shipments)
    for (const allocation of shipment.allocations)
      remaining.set(allocation.orderItemId, (remaining.get(allocation.orderItemId) || 0) - allocation.quantity);
  return remaining;
}

const hash = (input: string) => createHash("sha256").update(input).digest("hex");

export async function recordSplitDispatch(tx: Prisma.TransactionClient, orderId: string, actorId: string,
  rawKey: string, input: SplitDispatch, assertPayment: () => Promise<void>) {
  if (!/^[a-zA-Z0-9_-]{8,120}$/.test(rawKey)) throw new AppError(400, "IDEMPOTENCY_KEY_REQUIRED", "Provide a valid Idempotency-Key header");
  const order = await lockParcelOrder(tx, orderId);
  const idempotencyKey = splitPrefix + hash(`${orderId}\0${rawKey}`);
  const items = [...input.items].sort((left, right) => left.orderItemId.localeCompare(right.orderItemId));
  const fingerprint = hash(JSON.stringify([input.courier, input.awb || null, input.trackingUrl || null, items]));
  const existing = order.shipments.find(shipment => shipment.idempotencyKey === idempotencyKey);
  if (existing) {
    const replay = await tx.shipment.findUniqueOrThrow({ where: { id: existing.id }, select: { externalId: true } });
    if (replay.externalId !== fingerprint) throw new AppError(409, "IDEMPOTENCY_CONFLICT", "This dispatch key was used for different parcel details.");
    return { shipmentId: existing.id, duplicate: true };
  }
  if (order.status !== "PACKED") throw new AppError(409, "ORDER_NOT_PACKED", "Only packed orders can be dispatched.");
  const snapshot = order.addressSnapshot as StoredOrder["invoiceSnapshot"];
  if (snapshot?.redacted || snapshot?.shippingSelection?.provider !== "manual" || snapshot.shippingSelection.fulfillment === "PICKUP")
    throw new AppError(409, "PARCEL_FULFILLMENT_UNAVAILABLE", "Split fulfilment requires an active order with manual courier delivery.");
  if (order.shipments.some(shipment => !shipment.idempotencyKey.startsWith(splitPrefix)))
    throw new AppError(409, "WHOLE_ORDER_SHIPMENT_EXISTS", "This order already has a whole-order shipment.");
  if (order.shipments.length >= splitParcelLimit) throw new AppError(409, "PARCEL_LIMIT_REACHED", "An order can contain up to 20 parcels.");
  await assertPayment();
  if (snapshot.paymentMethod !== "cod" && !await tx.payment.findFirst({ where: {
    orderId, status: { in: ["CAPTURED", "PARTIALLY_REFUNDED"] },
  }, select: { id: true } })) throw new AppError(409, "PARCEL_PAYMENT_REQUIRED", "Verify the order payment before recording a parcel.");

  const remaining = remainingQuantities(order);
  for (const { orderItemId, quantity } of items) {
    const available = remaining.get(orderItemId);
    if (available === undefined || quantity > available)
      throw new AppError(409, "PARCEL_QUANTITY_UNAVAILABLE", "An item or quantity is no longer available to dispatch. Refresh the order before retrying.");
    remaining.set(orderItemId, available - quantity);
  }
  const fullyShipped = [...remaining.values()].every(quantity => quantity === 0);
  if (!fullyShipped && order.shipments.length === splitParcelLimit - 1)
    throw new AppError(409, "PARCEL_LIMIT_REACHED", "Include all remaining units in the final parcel.");

  let codExpectedMinor: bigint | null = null;
  if (snapshot.paymentMethod === "cod") {
    const allocator = codParcelAllocator(order.total, order.items, snapshot.gst);
    if (!allocator || allocator.allocate(order.shipments.flatMap(shipment => shipment.allocations)) === null)
      throw new AppError(409, "PARCEL_COD_TOTAL_UNAVAILABLE", "The order has inconsistent COD quantities or amounts. Review its parcels before dispatching.");
    codExpectedMinor = allocator.allocate(items);
    if (codExpectedMinor === null)
      throw new AppError(409, "PARCEL_COD_TOTAL_UNAVAILABLE", "The selected units could not be allocated a COD amount.");
  }

  let shipmentId: string;
  try {
    const shipment = await tx.shipment.create({ data: {
      orderId, provider: "manual", externalId: fingerprint, awb: input.awb, courier: input.courier,
      trackingUrl: input.trackingUrl, status: "SHIPPED", idempotencyKey, codExpectedMinor,
      allocations: { createMany: { data: items } },
    }, select: { id: true } });
    shipmentId = shipment.id;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
      throw new AppError(409, "TRACKING_NUMBER_IN_USE", "That tracking number is already used by another parcel.");
    throw error;
  }
  const now = new Date();
  await tx.trackingEvent.create({ data: { shipmentId, providerEventId: `dispatch:${shipmentId}`, status: "SHIPPED", occurredAt: now } });
  await tx.auditLog.create({ data: { userId: actorId, action: "shipment.parcel_dispatched", resource: "order", resourceId: orderId,
    after: { shipmentId, units: items.reduce((sum, item) => sum + item.quantity, 0), fullyShipped },
  } });
  if (fullyShipped) {
    await tx.order.update({ where: { id: orderId }, data: { status: "SHIPPED" } });
    await tx.orderHistory.create({ data: { orderId, fromStatus: "PACKED", toStatus: "SHIPPED", actorId, source: splitSource, createdAt: now } });
    await queueOrderLifecycleEmail(tx, orderId, "order.dispatched", orderId, { status: "SHIPPED" });
  }
  return { shipmentId, duplicate: false };
}

export async function recordSplitDelivery(tx: Prisma.TransactionClient, orderId: string, shipmentId: string, actorId: string, status: SplitDeliveryStatus) {
  const order = await lockParcelOrder(tx, orderId);
  const current = order.shipments.find(parcel => parcel.id === shipmentId && parcel.idempotencyKey.startsWith(splitPrefix));
  if (!current) throw new AppError(404, "PARCEL_NOT_FOUND", "Parcel not found on this order");
  if (current.status === status) return;
  if (!["PACKED", "SHIPPED"].includes(order.status) || current.status === "DELIVERED" ||
    !["SHIPPED", "OUT_FOR_DELIVERY"].includes(current.status))
    throw new AppError(409, "PARCEL_STATUS_CONFLICT", "This parcel can no longer change to the selected delivery status.");
  const now = new Date();
  await tx.shipment.update({ where: { id: shipmentId }, data: { status } });
  const audit = await tx.auditLog.create({ data: { userId: actorId, action: "shipment.parcel_status_changed", resource: "order", resourceId: orderId,
    before: { status: current.status }, after: { shipmentId, status },
  }, select: { id: true } });
  await tx.trackingEvent.create({ data: { shipmentId, providerEventId: `parcel:${shipmentId}:${audit.id}`, status, occurredAt: now } });
  if (status === "OUT_FOR_DELIVERY") await queueOrderLifecycleEmail(tx, orderId, "order.out_for_delivery", shipmentId, { status });
  const allDelivered = status === "DELIVERED" && order.status === "SHIPPED" && order.shipments.every(parcel => parcel.id === shipmentId || parcel.status === "DELIVERED");
  if (allDelivered) {
    await tx.order.update({ where: { id: orderId }, data: { status: "DELIVERED" } });
    await tx.orderHistory.create({ data: { orderId, fromStatus: "SHIPPED", toStatus: "DELIVERED", actorId, source: splitSource,
      createdAt: now, metadata: { deliveredAt: now.toISOString() },
    } });
    await queueOrderLifecycleEmail(tx, orderId, "order.delivered", orderId, { status: "DELIVERED" });
  }
}
