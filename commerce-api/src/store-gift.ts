import crypto from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";

export const giftIssue = z.object({ amountMinor: z.number().int().min(100).max(10_000_000), validDays: z.number().int().min(1).max(3650) }).strict();
export const giftClaim = z.object({ code: z.string().trim().toUpperCase().regex(/^PG-[0-9A-F]{32}$/) }).strict();
export const giftIdPath = z.object({ id: z.string().uuid() });
const unavailable = () => new AppError(404, "GIFT_CARD_UNAVAILABLE", "That gift card is unavailable.");
const tokenHash = (token: string) => crypto.createHash("sha256").update(token).digest("hex");
const summary = { id: true, suffix: true, balanceMinor: true, expiresAt: true, disabledAt: true } as const;

export async function issueGiftCard(db: PrismaClient, actor: string, input: z.infer<typeof giftIssue>) {
  const token = `PG-${crypto.randomBytes(16).toString("hex").toUpperCase()}`;
  return db.$transaction(async tx => {
    const card = await tx.storeGiftCard.create({ select: summary, data: {
      tokenHash: tokenHash(token), suffix: token.slice(-4), amountMinor: input.amountMinor, balanceMinor: input.amountMinor,
      expiresAt: new Date(Date.now() + input.validDays * 86_400_000),
    } });
    await tx.auditLog.create({ data: { userId: actor, action: "gift_card.issued", resource: "gift_card", resourceId: card.id, after: { amountMinor: input.amountMinor, validDays: input.validDays } } });
    return { ...card, code: token };
  });
}

export async function claimGiftCard(db: PrismaClient, userId: string, token: string) {
  return db.$transaction(async tx => {
    const hash = tokenHash(token);
    await tx.$queryRaw`SELECT id FROM \`StoreGiftCard\` WHERE tokenHash = ${hash} FOR UPDATE`;
    const card = await tx.storeGiftCard.findUnique({ where: { tokenHash: hash } });
    if (!card || card.disabledAt || card.expiresAt.getTime() <= Date.now() || card.userId && card.userId !== userId) throw unavailable();
    if (!card.userId) {
      await tx.storeGiftCard.update({ where: { id: card.id }, data: { userId } });
      await tx.auditLog.create({ data: { userId, action: "gift_card.claimed", resource: "gift_card", resourceId: card.id } });
    }
    return tx.storeGiftCard.findUniqueOrThrow({ where: { id: card.id }, select: summary });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}

export async function accountGifts(db: PrismaClient, userId: string) {
  return db.storeGiftCard.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, select: summary, take: 60 });
}
export async function quoteGiftCard(db: PrismaClient | undefined, userId: string | undefined, giftId: string | undefined, total: number) {
  if (!giftId) return null;
  if (!userId || !db) throw new AppError(422, "GIFT_SIGNIN_REQUIRED", "Sign in to use a claimed gift card.");
  const card = await db.storeGiftCard.findFirst({ where: { id: giftId, userId, disabledAt: null, expiresAt: { gt: new Date() } }, select: summary });
  if (!card) throw unavailable();
  const amount = Math.round(total * 100);
  if (amount <= 0 || card.balanceMinor < amount) throw new AppError(422, "GIFT_FULL_BALANCE_REQUIRED", "Choose a card with enough balance to pay the full order total.");
  return { id: card.id, suffix: card.suffix, amountMinor: amount };
}
export async function debitGiftCard(tx: Prisma.TransactionClient, orderId: string, userId: string, giftId: string, amountMinor: number) {
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) throw unavailable();
  const changed = await tx.storeGiftCard.updateMany({ where: { id: giftId, userId, balanceMinor: { gte: amountMinor }, expiresAt: { gt: new Date() }, disabledAt: null }, data: { balanceMinor: { decrement: amountMinor } } });
  if (!changed.count) throw new AppError(409, "GIFT_BALANCE_CHANGED", "Gift card balance or eligibility changed. Refresh the checkout total.");
  await tx.giftRedemption.create({ data: { orderId, giftCardId: giftId, amountMinor } });
  await tx.auditLog.create({ data: { userId, action: "gift_card.redeemed", resource: "order", resourceId: orderId, after: { amountMinor } } });
}
export async function restoreGiftCardOnCancellation(tx: Prisma.TransactionClient, orderId: string, userId?: string) {
  const redemption = await tx.giftRedemption.findUnique({ where: { orderId }, select: { giftCardId: true, amountMinor: true, restoredAt: true } });
  if (!redemption || redemption.restoredAt) return;
  const payment = await tx.payment.findFirst({ where: { orderId, provider: "gift_card" }, include: { refunds: true } });
  const refunds = payment?.refunds || [];
  if (refunds.some(refund => refund.status === "PENDING")) throw new AppError(409, "GIFT_REFUND_PENDING", "Complete the open gift card refund before cancelling this order.");
  const refundedMinor = refunds.filter(refund => refund.status === "SUCCEEDED").reduce((sum, refund) => sum + Math.round(Number(refund.amount) * 100), 0);
  const amountMinor = redemption.amountMinor - refundedMinor;
  const restoredAt = new Date();
  const changed = await tx.giftRedemption.updateMany({ where: { orderId, restoredAt: null }, data: { restoredAt } });
  if (changed.count && amountMinor > 0) {
    await tx.storeGiftCard.update({ where: { id: redemption.giftCardId }, data: { balanceMinor: { increment: amountMinor } } });
    await tx.payment.updateMany({ where: { orderId, provider: "gift_card", status: { in: ["CAPTURED", "PARTIALLY_REFUNDED"] } }, data: { status: "CANCELLED" } });
    await tx.auditLog.create({ data: { userId, action: "gift_card.cancellation_credited", resource: "order", resourceId: orderId, after: { amountMinor } } });
  }
}

export async function creditGiftCardRefund(tx: Prisma.TransactionClient, orderId: string, amountMinor: number, refundedMinor: number) {
  const redemption = await tx.giftRedemption.findUnique({ where: { orderId } });
  if (!redemption || redemption.restoredAt || amountMinor <= 0 || refundedMinor > redemption.amountMinor) {
    throw new AppError(409, "GIFT_REFUND_CONFLICT", "The gift card redemption is unavailable for this refund.");
  }
  await tx.storeGiftCard.update({ where: { id: redemption.giftCardId }, data: { balanceMinor: { increment: amountMinor } } });
}
