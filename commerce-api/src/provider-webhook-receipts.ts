import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { AppError } from "./errors.js";

export type ProviderReceipt = { provider: string; eventId: string; payloadHash: string; safePayload?: Prisma.InputJsonValue };
export const providerBodyDigest = (raw: Buffer) => createHash("sha256").update(raw).digest("hex");

export function webhookReplayConflict() {
  return new AppError(409, "WEBHOOK_EVENT_CONFLICT", "This provider event was already recorded with different content.");
}

export async function claimProviderReceipt(tx: Prisma.TransactionClient, receipt: ProviderReceipt, outcome: "PROCESSED" | "IGNORED" = "PROCESSED") {
  // The unique key and the signed digest are checked in the same transaction
  // as the domain mutation. Other unique errors still fail the transaction.
  const now = new Date();
  const created = await tx.webhookEvent.createMany({ skipDuplicates: true, data: {
    provider: receipt.provider, externalId: receipt.eventId, payloadHash: receipt.payloadHash, signatureValid: true,
    status: outcome, safePayload: receipt.safePayload, processedAt: now,
  } });
  if (created.count) return true;
  const existing = await tx.webhookEvent.findUnique({ where: { provider_externalId: { provider: receipt.provider, externalId: receipt.eventId } },
    select: { signatureValid: true, payloadHash: true } });
  if (!existing || !existing.signatureValid || existing.payloadHash !== receipt.payloadHash) throw webhookReplayConflict();
  return false;
}

export function cashfreeRefundReceipt(raw: Buffer, reference: string, status: string): ProviderReceipt {
  const displayStatus = ["SUCCESS", "FAILED", "CANCELLED", "PENDING", "ONHOLD"].includes(status) ? status : "OTHER";
  return { provider: "cashfree", eventId: createHash("sha256").update(JSON.stringify(["REFUND_STATUS_WEBHOOK", reference, status])).digest("hex"),
    payloadHash: providerBodyDigest(raw), safePayload: { type: "REFUND_STATUS_WEBHOOK", status: displayStatus } };
}

export function shiprocketTrackingReceipt(raw: Buffer, eventId: string): ProviderReceipt {
  return { provider: "shiprocket", eventId: `tracking:${eventId}`, payloadHash: providerBodyDigest(raw), safePayload: { type: "SHIPROCKET_TRACKING" } };
}

export function signedEventId(value: unknown, fallback: () => string) {
  if (value === "" || value === null || value === undefined) return fallback();
  if (typeof value !== "string" || value.length > 150 || !/^[a-zA-Z0-9][a-zA-Z0-9:_\-.]{0,149}$/.test(value))
    throw new AppError(422, "WEBHOOK_EVENT_ID_INVALID", "Provider event identifier is invalid.");
  return value;
}
