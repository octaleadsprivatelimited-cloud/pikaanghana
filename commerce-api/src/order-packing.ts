import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { assertFulfillablePayment } from "./payment-lifecycle.js";
import { assertConfirmedCod } from "./cod-confirmation.js";

const code = z.string().trim().min(1).max(128);
export const scanRequest = z.object({ revision: z.number().int().nonnegative(), code, count: z.number().int().min(0).max(1000) }).strict();
export const packRequest = z.object({ revision: z.number().int().nonnegative(), confirmed: z.literal(true) }).strict();

const orderInclude = {
  items: { include: { variant: { select: { barcode: true } } }, orderBy: { id: "asc" } },
  packing: true,
  payments: { orderBy: { createdAt: "desc" }, select: { status: true }, take: 1 },
  shipments: { select: { id: true }, take: 1 },
} satisfies Prisma.OrderInclude;
type Order = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

async function getOrder(db: Prisma.TransactionClient, orderId: string) {
  const order = await db.order.findUnique({ where: { id: orderId }, include: orderInclude });
  if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found.");
  return order;
}

function describePacking(order: Order) {
  const checks = order.packing?.checks as Record<string, number> | undefined;
  return {
    status: order.status, number: order.number, revision: order.packing?.revision ?? 0,
    canCheck: ["CONFIRMED", "PROCESSING"].includes(order.status) && order.shipments.length === 0,
    packedAt: order.packing?.packedAt ?? null, dispatchRecorded: order.shipments.length > 0,
    items: order.items.map(item => ({ id: item.id, name: item.name, sku: item.sku, barcode: item.variant.barcode, quantity: item.quantity, checked: checks?.[item.id] || 0 })),
  };
}

export async function readPacking(db: PrismaClient, orderId: string) { return describePacking(await getOrder(db, orderId)); }

async function lockForPacking(tx: Prisma.TransactionClient, orderId: string, revision: number) {
  await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${orderId} FOR UPDATE`;
  const order = await getOrder(tx, orderId);
  if ((order.packing?.revision ?? 0) !== revision) throw new AppError(409, "PACKING_CHANGED", "Refresh the packing checklist first.");
  if (!describePacking(order).canCheck || order.archivedAt) throw new AppError(409, "PACKING_NOT_AVAILABLE", "Only open, unshipped orders can be checked.");
  assertFulfillablePayment(order.payments[0]?.status);
  assertConfirmedCod(order.addressSnapshot);
  return order;
}

export async function updatePacking(db: PrismaClient, orderId: string, actor: string, input: z.infer<typeof scanRequest>) {
  return db.$transaction(async tx => {
    const order = await lockForPacking(tx, orderId, input.revision);
    const normalized = input.code.toLowerCase();
    const matches = order.items.filter(item => item.id === input.code || item.sku.toLowerCase() === normalized || item.variant.barcode?.toLowerCase() === normalized);
    if (matches.length !== 1) throw new AppError(422, "PACKING_OPTION_UNKNOWN", "The code must match one order line. Use its order-line control if a code appears twice.");
    const item = matches[0]!;
    if (input.count > item.quantity) throw new AppError(422, "PACKING_QUANTITY_INVALID", "The checked amount cannot exceed ordered quantity.");
    const prior = (order.packing?.checks ?? {}) as Record<string, number>;
    const checks = { ...prior, [item.id]: input.count };
    const revision = input.revision + 1;
    await tx.orderPacking.upsert({ where: { orderId }, create: { orderId, revision, checks, checkedAt: new Date() }, update: { revision, checks, checkedAt: new Date() } });
    await tx.auditLog.create({ data: { userId: actor, action: "order.packing_checked", resource: "order", resourceId: orderId,
      after: { itemId: item.id, previous: prior[item.id] || 0, checked: input.count, revision } } });
    return describePacking(await getOrder(tx, orderId));
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}

export async function completePacking(db: PrismaClient, orderId: string, actor: string, input: z.infer<typeof packRequest>) {
  return db.$transaction(async tx => {
    const order = await lockForPacking(tx, orderId, input.revision);
    if (order.status !== "PROCESSING" || order.items.length === 0 || !order.packing || describePacking(order).items.some(item => item.checked !== item.quantity))
      throw new AppError(409, "PACKING_INCOMPLETE", "Start processing the order and verify each ordered quantity first.");
    await tx.orderPacking.update({ where: { orderId }, data: { revision: { increment: 1 }, packedAt: new Date() } });
    await tx.order.update({ where: { id: orderId }, data: { status: "PACKED" } });
    await tx.orderHistory.create({ data: { orderId, actorId: actor, fromStatus: "PROCESSING", toStatus: "PACKED", source: "PACKING_CHECKLIST" } });
    await tx.auditLog.create({ data: { userId: actor, action: "order.packing_confirmed", resource: "order", resourceId: orderId,
      after: { itemCount: order.items.length, units: order.items.reduce((total, item) => total + item.quantity, 0) } } });
    return describePacking(await getOrder(tx, orderId));
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}
