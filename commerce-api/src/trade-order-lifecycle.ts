import type { PrismaClient } from "@prisma/client";
import { AppError } from "./errors.js";
import { queueOrderLifecycleEmail } from "./lifecycle-notifications.js";
import { localCampaignsAllowed } from "./local-campaigns.js";
import { indiaCalendarDate } from "./store-performance.js";

const missing = () => new AppError(404, "TRADE_RECORD_NOT_FOUND", "The trade purchase was not found.");
const indiaToday = (now: Date) => new Date(`${indiaCalendarDate(now)}T00:00:00Z`);

export function closePendingTradeOrder(db: PrismaClient, orderId: string, actorId: string | null, now = new Date()) {
  return db.$transaction(async tx => {
    const [lock] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM \`Order\` WHERE id = ${orderId} FOR UPDATE`;
    if (!lock) throw missing();
    const purchase = await tx.tradePurchase.findUnique({ where: { orderId }, select: { dueDate: true,
      order: { select: { userId: true, user: { select: { verifiedAt: true, disabledAt: true } }, status: true, manualPaymentReceipt: { select: { orderId: true } },
        payments: { select: { id: true, status: true, provider: true } }, shipments: { select: { id: true }, take: 1 } } },
    } });
    if (!purchase || (actorId && (actorId !== purchase.order.userId || !purchase.order.user?.verifiedAt || purchase.order.user.disabledAt))) throw missing();
    if (purchase.order.status === "CANCELLED") return false;
    if (purchase.order.status !== "PAYMENT_PENDING" || purchase.order.manualPaymentReceipt || purchase.order.shipments.length) {
      if (!actorId) return false;
      throw new AppError(409, "TRADE_ORDER_NOT_CANCELLABLE", "Only unpaid wholesale purchases can be cancelled here.");
    }
    if (!actorId && purchase.dueDate >= indiaToday(now)) return false;
    const [payment] = purchase.order.payments;
    if (purchase.order.payments.length !== 1 || !payment || payment.status !== "CREATED" || payment.provider !== "manual_bank")
      throw new AppError(409, "TRADE_PAYMENT_CHANGED", "The pending payment needs a staff review before the wholesale purchase can be closed.");
    const quantities = await tx.orderItem.groupBy({ where: { orderId }, by: ["variantId"], _sum: { quantity: true }, orderBy: { variantId: "asc" } });
    for (const item of quantities) {
      const quantity = item._sum.quantity!;
      const updated = await tx.$executeRaw`UPDATE \`Inventory\` SET reserved = reserved - ${quantity}, version = version + 1 WHERE variantId = ${item.variantId} AND reserved >= ${quantity}`;
      if (updated !== 1) throw new AppError(409, "TRADE_RESERVATION_CHANGED", "Reserved stock changed. Review the order before closing the purchase.");
      const inventory = await tx.inventory.findUniqueOrThrow({ where: { variantId: item.variantId }, select: { id: true } });
      await tx.inventoryMovement.create({ data: { inventoryId: inventory.id, quantity: 0, reason: "ORDER_RESERVATION_RELEASED", referenceId: orderId } });
    }
    const source = actorId ? "B2B_BUYER_CANCELLED" : "B2B_PAYMENT_EXPIRED";
    await tx.payment.update({ where: { id: payment.id }, data: { status: "CANCELLED" } });
    await tx.order.update({ where: { id: orderId }, data: { status: "CANCELLED", workspaceRevision: { increment: 1 } } });
    await tx.orderHistory.create({ data: { orderId, fromStatus: "PAYMENT_PENDING", toStatus: "CANCELLED", actorId: actorId ?? undefined, source } });
    await tx.auditLog.create({ data: { userId: actorId ?? undefined, action: actorId ? "trade.order_cancelled" : "trade.order_expired", resource: "order", resourceId: orderId } });
    await queueOrderLifecycleEmail(tx, orderId, "order.cancelled", orderId, { status: "CANCELLED" });
    return true;
  }, { isolationLevel: "ReadCommitted" });
}

export async function expireTradeOrders(db: PrismaClient, now = new Date()) {
  const due = await db.tradePurchase.findMany({ where: { dueDate: { lt: indiaToday(now) }, order: { status: "PAYMENT_PENDING" } },
    select: { orderId: true }, orderBy: { dueDate: "asc" }, take: 50,
  });
  let closed = 0;
  let failed = 0;
  for (const order of due) {
    try { if (await closePendingTradeOrder(db, order.orderId, null, now)) closed++; }
    catch { failed++; }
  }
  return { closed, failed };
}

export function startTradeExpiry(db: PrismaClient | undefined, environment: string, databaseUrl: string) {
  if (!db || !localCampaignsAllowed(environment, databaseUrl)) return async () => {};
  let ongoing: Promise<unknown> | undefined;
  const tick = () => {
    if (ongoing) return;
    ongoing = expireTradeOrders(db).catch(() => { /* Retry at the next interval. */ }).finally(() => { ongoing = undefined; });
  };
  const timer = setInterval(tick, 60_000);
  timer.unref();
  tick();
  return async () => { clearInterval(timer); await ongoing; };
}
