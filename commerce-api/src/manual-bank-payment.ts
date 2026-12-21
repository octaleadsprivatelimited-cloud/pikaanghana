import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { settlementReferencePattern } from "./payment-settlement-contract.js";
import { queueOrderConfirmation } from "./order-confirmation.js";

const reference = z.string().trim().regex(settlementReferencePattern);
const dateInIndia = (date: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(date);
const checkoutMethod = (value: Prisma.JsonValue) => (value as { paymentMethod?: string; redacted?: boolean } | null);
export function localPaymentsAllowed(environment: string, databaseUrl: string) {
  if (environment === "production") return false;
  try {
    const url = new URL(databaseUrl);
    return url.protocol === "mysql:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch { return false; }
}
export const manualReceiptQuery = z.object({ orderNumber: reference }).strict();
export const manualReceiptInput = z.object({ bankReference: reference, confirmed: z.literal(true) }).strict();

const selection = { id: true, number: true, addressSnapshot: true, status: true, currency: true, total: true, createdAt: true,
  manualPaymentReceipt: { select: { recordedAt: true, bank: { select: { reference: true, bookedDate: true } } } },
} as const;
type ReceiptOrder = Prisma.OrderGetPayload<{ select: typeof selection }>;
function summary(order: ReceiptOrder | null) {
  if (!order || checkoutMethod(order.addressSnapshot)?.paymentMethod !== "manual_bank" || checkoutMethod(order.addressSnapshot)?.redacted || order.currency !== "INR")
    throw new AppError(404, "MANUAL_BANK_ORDER_NOT_FOUND", "Manual bank-transfer order not found.");
  return { orderId: order.id, orderNumber: order.number, status: order.status, total: Number(order.total),
    receipt: order.manualPaymentReceipt && { recordedAt: order.manualPaymentReceipt.recordedAt.toISOString(), reference: order.manualPaymentReceipt.bank.reference,
      bookedDate: order.manualPaymentReceipt.bank.bookedDate.toISOString().slice(0, 10) },
  };
}
export function readManualPayment(db: PrismaClient, number: string) {
  return db.order.findUnique({ where: { number }, select: selection }).then(summary);
}

export async function recordManualPayment(db: PrismaClient, orderId: string, input: z.infer<typeof manualReceiptInput>, actorId: string) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${orderId} FOR UPDATE`;
    const order = await tx.order.findUnique({ where: { id: orderId }, select: selection });
    const current = summary(order);
    if (current.receipt?.reference === input.bankReference) return current;
    if (current.receipt || current.status !== "PAYMENT_PENDING")
      throw new AppError(409, "MANUAL_BANK_ORDER_NOT_PENDING", "The order is no longer awaiting bank payment.");
    const trade = await tx.tradePurchase.findUnique({ where: { orderId }, select: { dueDate: true } });
    if (trade && dateInIndia(new Date()) > trade.dueDate.toISOString().slice(0, 10))
      throw new AppError(409, "TRADE_PAYMENT_EXPIRED", "This wholesale order passed its payment due date. Review any late bank credit separately.");
    const [match] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM \`BankFeedTransaction\` WHERE reference = ${input.bankReference} FOR UPDATE`;
    const bank = match && await tx.bankFeedTransaction.findUnique({ where: { id: match.id }, include: { match: true, manualReceipt: true } });
    if (!bank || bank.reference !== input.bankReference || bank.currency !== "INR" || bank.amountMinor <= 0n || bank.amountMinor !== BigInt(order!.total.mul(100).toFixed(0))
        || bank.bookedDate.toISOString().slice(0, 10) < dateInIndia(order!.createdAt) || bank.bookedDate.toISOString().slice(0, 10) > dateInIndia(new Date()))
      throw new AppError(422, "MANUAL_BANK_AMOUNT_UNVERIFIED", "The bank record needs the exact reference, INR amount and a booking date on or after the order.");
    if (bank.match || bank.manualReceipt)
      throw new AppError(409, "MANUAL_BANK_REFERENCE_USED", "This bank credit has already been allocated.");
    const payment = await tx.payment.findFirst({ where: { orderId, provider: "manual_bank", status: "CREATED" }, select: { id: true, amount: true } });
    if (!payment || !payment.amount.eq(order!.total))
      throw new AppError(409, "MANUAL_BANK_PAYMENT_CHANGED", "The pending payment does not match the order total.");
    if (!await tx.orderItem.count({ where: { orderId } })) throw new AppError(409, "MANUAL_BANK_ORDER_EMPTY", "The order no longer contains items.");
    const items = await tx.orderItem.groupBy({ where: { orderId, inventoryTracked: true }, by: ["variantId"], _sum: { quantity: true }, orderBy: { variantId: "asc" } });
    for (const item of items) {
      const quantity = item._sum.quantity!;
      const changed = await tx.$executeRaw`UPDATE \`Inventory\` SET onHand = onHand - ${quantity}, reserved = reserved - ${quantity}, version = version + 1
        WHERE variantId = ${item.variantId} AND onHand >= ${quantity} AND reserved >= ${quantity}`;
      if (changed !== 1) throw new AppError(409, "MANUAL_BANK_STOCK_CHANGED", "Reserved stock changed. Review the order before recording the payment.");
      const inventory = await tx.inventory.findUniqueOrThrow({ where: { variantId: item.variantId }, select: { id: true } });
      await tx.inventoryMovement.create({ data: { inventoryId: inventory.id, quantity: -quantity, reason: "ORDER_COMMITTED", referenceId: orderId } });
    }
    const now = new Date();
    await tx.manualPaymentReceipt.create({ data: { orderId, transactionId: bank.id } });
    await tx.payment.update({ where: { id: payment.id }, data: { status: "CAPTURED", gatewayTransactionId: bank.reference, verifiedAt: now } });
    await tx.paymentTransaction.create({ data: { paymentId: payment.id, providerEventId: `manual-bank:${bank.id}`, kind: "CAPTURED", amount: payment.amount, safePayload: { source: "BANK_FEED" } } });
    const updated = await tx.order.update({ where: { id: orderId }, data: { status: "PAID" }, select: selection });
    await tx.orderHistory.create({ data: { orderId, fromStatus: "PAYMENT_PENDING", toStatus: "PAID", actorId, source: "MANUAL_BANK", metadata: { transactionId: bank.id } } });
    await tx.auditLog.create({ data: { userId: actorId, action: "payments.manual_bank_recorded", resource: "order", resourceId: orderId, after: { transactionId: bank.id } } });
    await queueOrderConfirmation(tx, orderId);
    return summary(updated);
  }, { isolationLevel: "ReadCommitted" });
}
