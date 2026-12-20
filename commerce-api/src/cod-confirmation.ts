import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { settlementReferencePattern } from "./payment-settlement-contract.js";

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const actionable = ["CONFIRMED", "PROCESSING", "PACKED"];
const invalidState = () => new AppError(409, "COD_CONFIRMATION_UNAVAILABLE", "Confirm cash on delivery before dispatch, while the order is active.");

export const codConfirmationQuery = z.object({ orderNumber: z.string().trim().regex(settlementReferencePattern) }).strict();
export const codConfirmationParams = z.object({ id: z.uuid() }).strict();
export const codConfirmationRequest = z.object({
  revision: z.string().datetime({ offset: true }),
  method: z.enum(["VOICE_CALL", "IN_PERSON", "CUSTOMER_SUPPORT"]),
  confirmed: z.literal(true),
}).strict();

export function assertConfirmedCod(value: unknown) {
  const snapshot = object(value);
  if (snapshot.paymentMethod === "cod" && snapshot.codConfirmationRequired === true && !object(snapshot.codConfirmation).at)
    throw new AppError(409, "COD_CONFIRMATION_REQUIRED", "Verify cash on delivery in the Payments workspace before fulfilling this order.");
}

const orderSelection = {
  id: true, number: true, status: true, currency: true, total: true, addressSnapshot: true, updatedAt: true,
  shipments: { select: { id: true }, take: 1 }, payments: { select: { id: true }, take: 1 },
} as const;
type Order = Prisma.OrderGetPayload<{ select: typeof orderSelection }>;

function codStatus(order: Order | null) {
  const snapshot = object(order?.addressSnapshot);
  if (!order || order.currency !== "INR" || snapshot.paymentMethod !== "cod" || snapshot.redacted || order.payments.length)
    throw new AppError(404, "COD_ORDER_NOT_FOUND", "Cash-on-delivery order not found.");
  const confirmation = object(snapshot.codConfirmation);
  return { id: order.id, number: order.number, status: order.status, total: Number(order.total),
    fee: typeof snapshot.codFee === "number" ? snapshot.codFee : 0, revision: order.updatedAt.toISOString(),
    required: snapshot.codConfirmationRequired === true, canConfirm: actionable.includes(order.status) && !order.shipments.length,
    confirmedAt: typeof confirmation.at === "string" ? confirmation.at : null,
    method: typeof confirmation.method === "string" ? confirmation.method : null };
}

export function readCodConfirmation(db: PrismaClient, orderNumber: string) {
  return db.order.findUnique({ where: { number: orderNumber }, select: orderSelection }).then(codStatus);
}

export async function confirmCodOrder(db: PrismaClient, id: string, input: z.infer<typeof codConfirmationRequest>, actorId: string) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${id} FOR UPDATE`;
    const order = await tx.order.findUnique({ where: { id }, select: orderSelection });
    const current = codStatus(order);
    if (current.confirmedAt && current.method === input.method) return current;
    if (!current.canConfirm || current.confirmedAt) throw invalidState();
    if (current.revision !== input.revision) throw new AppError(409, "COD_ORDER_CHANGED", "The order changed. Look it up again before confirming.");
    const codConfirmation = { at: new Date().toISOString(), method: input.method };
    const addressSnapshot = { ...object(order!.addressSnapshot), codConfirmation } as Prisma.InputJsonObject;
    const changed = await tx.order.update({ where: { id }, data: { addressSnapshot }, select: orderSelection });
    await tx.auditLog.create({ data: { userId: actorId, action: "payments.cod_confirmed", resource: "order", resourceId: id, after: codConfirmation } });
    await tx.orderHistory.create({ data: { orderId: id, fromStatus: order!.status, toStatus: order!.status, actorId, source: "COD_CONFIRMATION", metadata: codConfirmation } });
    return codStatus(changed);
  }, { isolationLevel: "ReadCommitted" });
}
