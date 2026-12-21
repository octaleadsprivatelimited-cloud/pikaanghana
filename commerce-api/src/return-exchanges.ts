import { loadGst, productGst } from "./gst.js";
import type { GstSnapshot } from "./gst-contract.js";
import { createHash } from "node:crypto";
import type { Prisma, PrismaClient, ReturnExchange } from "@prisma/client";
import { z } from "zod";
import { assertAssignedReturn, type AssignedReturnScope } from "./staff-assignment-boundary.js";
import { AppError } from "./errors.js";
import { assertAdminReturnOrder } from "./admin-return-requests.js";
import { queueOrderLifecycleEmail } from "./lifecycle-notifications.js";
import { publicCourierTrackingLink } from "./customer-safe-dto.js";

export const exchangeSelectionSchema = z.object({ replacementVariantId: z.string().uuid() }).strict();
export const exchangeApprovalSchema = z.object({ shippingCostMinor: z.number().int().min(0).max(100_000_00) }).strict();
export const exchangeDispatchSchema = z.object({
  courier: z.string().trim().min(2).max(100),
  trackingNumber: z.string().trim().regex(/^[A-Za-z0-9_-]{3,80}$/).optional(),
  trackingUrl: z.string().trim().url().max(1000).refine(value => Boolean(publicCourierTrackingLink(value)), "Use an HTTPS tracking link").optional(),
  confirmedDifferenceMinor: z.number().int().min(-1_000_000_000).max(1_000_000_000),
  externalReference: z.string().trim().min(3).max(120).optional(),
}).strict();
export const exchangeReleaseSchema = z.object({ reason: z.string().trim().min(10).max(500) }).strict();
type ExchangeDispatch = z.infer<typeof exchangeDispatchSchema>;

const minor = (value: number) => Math.round(value * 100);
const difference = (record: Pick<ReturnExchange, "originalValueMinor" | "replacementValueMinor">) => record.originalValueMinor === null || record.replacementValueMinor === null ? null : record.replacementValueMinor - record.originalValueMinor;

export function exchangeDto(record: ReturnExchange | null | undefined, staff = false) {
  if (!record) return null;
  return {
    status: record.status, replacementVariantId: record.replacementVariantId, name: record.replacementName, sku: record.replacementSku, quantity: record.quantity,
    originalValueMinor: record.originalValueMinor, replacementValueMinor: record.replacementValueMinor, differenceMinor: difference(record),
    currency: "INR", courier: record.courier, trackingNumber: record.trackingNumber, trackingUrl: publicCourierTrackingLink(record.trackingUrl),
    updatedAt: record.updatedAt.toISOString(),
    ...(staff ? { shippingCostMinor: record.shippingCostMinor, externalReference: record.externalReference } : {}),
  };
}

async function readVariant(tx: Prisma.TransactionClient, id: string) {
  const variant = await tx.productVariant.findFirst({ where: { id, active: true, product: { status: "ACTIVE" } }, include: {
    product: { select: { id: true, name: true, taxRate: true, hsnCode: true } }, inventory: true,
  } });
  if (!variant?.inventory?.tracked) throw new AppError(409, "REPLACEMENT_UNAVAILABLE", "Replacement options require inventory tracking.");
  return { ...variant, inventory: variant.inventory };
}

export async function createExchange(tx: Prisma.TransactionClient, returnId: string, variantId: string, items: Array<{ productId: string; quantity: number }>) {
  await tx.$queryRaw`SELECT id FROM \`Inventory\` WHERE variantId = ${variantId} FOR UPDATE`;
  const variant = await readVariant(tx, variantId);
  const quantity = items.reduce((sum, item) => sum + item.quantity, 0);
  if (!quantity || quantity > 1000 || items.some(item => item.productId !== variant.product.id))
    throw new AppError(422, "INVALID_REPLACEMENT", "Choose one replacement variant from the same product for the selected return units");
  if (variant.inventory.onHand - variant.inventory.reserved < quantity)
    throw new AppError(409, "REPLACEMENT_UNAVAILABLE", "There is insufficient stock for this replacement");
  return tx.returnExchange.create({ data: { returnId, replacementVariantId: variantId, replacementName: variant.product.name, replacementSku: variant.sku, quantity } });
}

export async function readExchangeOptions(db: PrismaClient, orderId: string, ownerId?: string) {
  const order = await db.order.findFirst({ where: { id: orderId, ...(ownerId ? { userId: ownerId } : {}) }, select: {
    items: { select: { variantId: true, variant: { select: { productId: true } } } },
  } });
  if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
  const productIds = [...new Set(order.items.map(item => item.variant.productId))];
  const candidates = await db.productVariant.findMany({ where: { productId: { in: productIds }, active: true, inventory: { is: { tracked: true } }, product: { status: "ACTIVE" } },
    select: { id: true, productId: true, title: true, sku: true, product: { select: { name: true } }, inventory: { select: { onHand: true, reserved: true } } },
    orderBy: [{ productId: "asc" }, { sku: "asc" }], take: 500,
  });
  return candidates.flatMap(variant => {
    const available = variant.inventory ? variant.inventory.onHand - variant.inventory.reserved : 0;
    return available > 0 ? [{ id: variant.id, name: variant.product.name, title: variant.title, sku: variant.sku, available,
      returnVariantIds: order.items.filter(item => item.variant.productId === variant.productId).map(item => item.variantId) }] : [];
  });
}

export function assertReturnNotExchange(exchange?: { status: string } | null) {
  if (exchange && exchange.status !== "CANCELLED") throw new AppError(409, "EXCHANGE_WORKFLOW_REQUIRED", "Record this issue in the replacement workspace instead of issuing a return refund");
}

async function recordMovement(tx: Prisma.TransactionClient, inventoryId: string, returnId: string, quantity: number, reason: string) {
  await tx.inventoryMovement.create({ data: { inventoryId, quantity, reason, referenceId: returnId, idempotencyKey: `${reason}:${returnId}` } });
}

/** Called inside the existing order/return decision transaction. */
export async function decideExchange(tx: Prisma.TransactionClient, record: ReturnExchange, decision: "APPROVED" | "REJECTED" | "RECEIVED", shippingCostMinor: number | undefined, localPreview = false) {
  if (decision !== "APPROVED") {
    await tx.returnExchange.update({ where: { returnId: record.returnId }, data: { status: decision } });
    return;
  }
  if (shippingCostMinor === undefined) throw new AppError(422, "REPLACEMENT_SHIPPING_COST_REQUIRED", "Record the replacement delivery cost the store will cover. Enter 0 if there is no cost.");
  const { order, items } = await tx.returnRequest.findUniqueOrThrow({ where: { id: record.returnId }, select: {
    order: { select: { subtotal: true, discount: true, currency: true, addressSnapshot: true } }, items: { include: { orderItem: true } },
  } });
  if (order.currency !== "INR") throw new AppError(422, "EXCHANGE_CURRENCY_UNSUPPORTED", "The replacement ledger supports INR orders");
  const variant = await readVariant(tx, record.replacementVariantId);
  const reserve = await tx.$executeRaw`UPDATE \`Inventory\` SET reserved = reserved + ${record.quantity}, version = version + 1 WHERE id = ${variant.inventory.id} AND tracked = TRUE AND onHand - reserved >= ${record.quantity}`;
  if (reserve !== 1) throw new AppError(409, "REPLACEMENT_UNAVAILABLE", "There is insufficient stock for this replacement");
  const subtotal = minor(Number(order.subtotal));
  const base = items.reduce((sum, item) => sum + minor(Number(item.orderItem.unitPrice)) * item.quantity, 0);
  const tax = items.reduce((sum, item) => sum + minor(Number(item.orderItem.tax)) * item.quantity / item.orderItem.quantity, 0);
  const gst = (order.addressSnapshot as { gst?: GstSnapshot } | null)?.gst;
  const credit = gst ? items.reduce((sum, item) => {
    const line = gst.lines.find(candidate => candidate.variantId === item.orderItem.variantId);
    return line ? sum + line.discountMinor * item.quantity / line.quantity : sum;
  }, 0) : subtotal > 0 ? minor(Number(order.discount)) * base / subtotal : 0;
  const originalValueMinor = Math.max(0, Math.round(base + tax - credit));
  const replacementBase = minor(Number(variant.price)) * record.quantity;
  const variantTax = { hsnCode: variant.product.hsnCode, taxRate: Number(variant.product.taxRate) };
  const currentGst = gst && await loadGst(tx, gst.configKey.slice("gst-policy:".length));
  const replacementRate = currentGst?.policy.enabled
    ? currentGst.policy.pricing === "INCLUSIVE" || gst?.exemption ? 0 : productGst(currentGst.policy, variantTax).rate
    : variantTax.taxRate;
  const replacementValueMinor = items.every(item => item.orderItem.variantId === record.replacementVariantId)
    ? originalValueMinor : replacementBase + Math.round(replacementBase * replacementRate / 100);
  if (Math.max(originalValueMinor, replacementValueMinor) > 1_000_000_000)
    throw new AppError(422, "EXCHANGE_VALUE_EXCEEDED", "The replacement value requires a manual review");
  await tx.returnExchange.update({ where: { returnId: record.returnId }, data: { status: decision, originalValueMinor, replacementValueMinor, shippingCostMinor } });
  const request = await tx.returnRequest.findUniqueOrThrow({ where: { id: record.returnId }, select: { orderId: true } });
  await queueOrderLifecycleEmail(tx, request.orderId, "return.exchange_updated", `${record.returnId}:approved`, { returnNumber: record.returnId, status: "APPROVED" }, localPreview);
  await recordMovement(tx, variant.inventory.id, record.returnId, record.quantity, "EXCHANGE_RESERVED");
}

export async function dispatchExchange(db: PrismaClient, returnId: string, input: ExchangeDispatch, actorId: string, assignment?: AssignedReturnScope) {
  const target = await db.returnRequest.findUnique({ where: { id: returnId }, select: { orderId: true } });
  if (!target) throw new AppError(404, "RETURN_NOT_FOUND", "Return request not found");
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${target.orderId} FOR UPDATE`;
    await assertAssignedReturn(tx, target.orderId, assignment);
    const request = await tx.returnRequest.findUnique({ where: { id: returnId }, include: { exchange: true, refund: true, order: { select: { status: true, userId: true, addressSnapshot: true } } } });
    const record = request?.exchange;
    if (!request || !record) throw new AppError(404, "EXCHANGE_NOT_FOUND", "Exchange request not found");
    const hash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    if (record.status === "DISPATCHED" || record.status === "DELIVERED") {
      if (record.dispatchHash === hash) return exchangeDto(record, true);
      throw new AppError(409, "EXCHANGE_ALREADY_DISPATCHED", "Replacement dispatch is already recorded with different details");
    }
    assertAdminReturnOrder({ userId: request.order.userId, snapshot: request.order.addressSnapshot });
    if (request.status !== "RECEIVED" || record.status !== "RECEIVED" || request.order.status !== "RETURNED" || request.refund)
      throw new AppError(409, "EXCHANGE_NOT_READY", "Receive the approved return before dispatching a replacement");
    const currentDifference = difference(record);
    if (currentDifference === null || currentDifference !== input.confirmedDifferenceMinor || (currentDifference !== 0 && !input.externalReference))
      throw new AppError(422, "EXCHANGE_DIFFERENCE_UNCONFIRMED", "Confirm the displayed difference and enter the external transaction reference when money is due");
    const inventory = await tx.inventory.findUnique({ where: { variantId: record.replacementVariantId }, select: { id: true } });
    if (!inventory) throw new AppError(409, "REPLACEMENT_UNAVAILABLE", "Replacement inventory could not be found");
    const committed = await tx.$executeRaw`UPDATE \`Inventory\` SET onHand = onHand - ${record.quantity}, reserved = reserved - ${record.quantity}, version = version + 1 WHERE id = ${inventory.id} AND onHand >= ${record.quantity} AND reserved >= ${record.quantity}`;
    if (committed !== 1) throw new AppError(409, "EXCHANGE_STOCK_CONFLICT", "Reserved stock changed. Review inventory before dispatching");
    await recordMovement(tx, inventory.id, returnId, -record.quantity, "EXCHANGE_DISPATCHED");
    const updated = await tx.returnExchange.update({ where: { returnId }, data: {
      status: "DISPATCHED", dispatchHash: hash, courier: input.courier, trackingNumber: input.trackingNumber, trackingUrl: input.trackingUrl,
      externalReference: currentDifference === 0 ? null : input.externalReference,
    } });
    await tx.returnRequest.update({ where: { id: returnId }, data: { status: "COMPLETED" } });
    await queueOrderLifecycleEmail(tx, target.orderId, "return.exchange_updated", `${returnId}:dispatch`, { returnNumber: returnId, status: "DISPATCHED" }, Boolean(assignment));
    await tx.auditLog.create({ data: { userId: actorId, action: "exchange.dispatched", resource: "return_request", resourceId: returnId,
      after: { quantity: record.quantity, differenceMinor: currentDifference, shippingCostMinor: record.shippingCostMinor } } });
    return exchangeDto(updated, true);
  });
}

export async function markExchangeDelivered(db: PrismaClient, returnId: string, actorId: string, assignment?: AssignedReturnScope) {
  return db.$transaction(async tx => {
    const request = await tx.returnRequest.findUnique({ where: { id: returnId }, select: { orderId: true } });
    if (!request) throw new AppError(404, "RETURN_NOT_FOUND", "Return request not found");
    await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${request.orderId} FOR UPDATE`;
    await assertAssignedReturn(tx, request.orderId, assignment);
    const changed = await tx.returnExchange.updateMany({ where: { returnId, status: "DISPATCHED" }, data: { status: "DELIVERED" } });
    const record = await tx.returnExchange.findUnique({ where: { returnId } });
    if (!record) throw new AppError(404, "EXCHANGE_NOT_FOUND", "Exchange request not found");
    if (record.status !== "DELIVERED") throw new AppError(409, "EXCHANGE_NOT_DISPATCHED", "Record the replacement dispatch before delivery");
    if (changed.count) {
      await tx.auditLog.create({ data: { userId: actorId, action: "exchange.delivered", resource: "return_request", resourceId: returnId } });
      await queueOrderLifecycleEmail(tx, request.orderId, "return.exchange_updated", `${returnId}:delivery`, { returnNumber: returnId, status: "DELIVERED" }, Boolean(assignment));
    }
    return exchangeDto(record, true);
  });
}

export async function releaseExchange(db: PrismaClient, returnId: string, actorId: string, reason: string) {
  const target = await db.returnRequest.findUnique({ where: { id: returnId }, select: { orderId: true } });
  if (!target) throw new AppError(404, "RETURN_NOT_FOUND", "Return request not found");
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${target.orderId} FOR UPDATE`;
    const record = await tx.returnExchange.findUnique({ where: { returnId } });
    if (!record) throw new AppError(404, "EXCHANGE_NOT_FOUND", "Exchange request not found");
    if (record.status === "CANCELLED") return;
    if (!["REQUESTED", "APPROVED", "RECEIVED"].includes(record.status)) throw new AppError(409, "EXCHANGE_ALREADY_RESOLVED", "A dispatched or resolved exchange cannot be released");
    if (record.status !== "REQUESTED") {
      const inventory = await tx.inventory.findUnique({ where: { variantId: record.replacementVariantId }, select: { id: true } });
      if (!inventory) throw new AppError(409, "EXCHANGE_STOCK_CONFLICT", "Replacement inventory could not be found");
      const released = await tx.$executeRaw`UPDATE \`Inventory\` SET reserved = reserved - ${record.quantity}, version = version + 1 WHERE id = ${inventory.id} AND reserved >= ${record.quantity}`;
      if (released !== 1) throw new AppError(409, "EXCHANGE_STOCK_CONFLICT", "Reserved stock changed. Review inventory before releasing the replacement");
      await recordMovement(tx, inventory.id, returnId, record.quantity, "EXCHANGE_RESERVATION_RELEASED");
    }
    await tx.returnExchange.update({ where: { returnId }, data: { status: "CANCELLED" } });
    await queueOrderLifecycleEmail(tx, target.orderId, "return.exchange_updated", `${returnId}:cancel`, { returnNumber: returnId, status: "CANCELLED" });
    await tx.auditLog.create({ data: { userId: actorId, action: "exchange.released", resource: "return_request", resourceId: returnId, after: { reason } } });
  });
}
