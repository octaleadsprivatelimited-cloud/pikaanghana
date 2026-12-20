import crypto from "node:crypto";
import { z } from "zod";
import { AppError } from "./errors.js";
import { returnReasonCode } from "./return-reasons.js";
import type { StoredOrder } from "./store.js";

export const adminReturnLookupSchema = z.object({
  number: z.string().trim().regex(/^#?[a-zA-Z0-9_-]{3,100}$/).transform(value => value.replace(/^#/, "").toUpperCase()),
}).strict();

export const adminReturnCreateSchema = z.object({
  orderId: z.string().uuid(),
  reasonCode: returnReasonCode,
  details: z.string().trim().min(5).max(900),
  deadlineReviewReason: z.string().trim().min(10).max(500).optional(),
  replacementVariantId: z.string().uuid().optional(),
  items: z.array(z.object({ variantId: z.string().uuid(), quantity: z.number().int().min(1).max(1000) }).strict()).min(1).max(100),
}).strict();

type AdminReturnInput = z.infer<typeof adminReturnCreateSchema>;
export type ReturnRequestInput = Pick<AdminReturnInput, "orderId"> & {
  reason: string;
  reasonCode?: string;
  items?: AdminReturnInput["items"];
  replacementVariantId?: string;
};
export type ReturnRequestActor = { id: string; source: "CUSTOMER"; operationKey?: string; bodyHash?: string } | {
  id: string;
  source: "ADMIN";
  reasonCode: AdminReturnInput["reasonCode"];
  operationKey: string;
  bodyHash: string;
  deadlineReviewReason?: string;
};

export function adminReturnRequest(input: AdminReturnInput, actorId: string, idempotencyKey: string) {
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(idempotencyKey))
    throw new AppError(400, "IDEMPOTENCY_KEY_REQUIRED", "A valid Idempotency-Key header is required");
  const digest = (value: string) => crypto.createHash("sha256").update(value).digest("hex");
  const items = [...input.items].sort((left, right) => left.variantId.localeCompare(right.variantId));
  const actor: Extract<ReturnRequestActor, { source: "ADMIN" }> = {
    id: actorId,
    source: "ADMIN",
    reasonCode: input.reasonCode,
    deadlineReviewReason: input.deadlineReviewReason,
    operationKey: digest(`admin-return:${actorId}:${input.orderId}:${idempotencyKey}`),
    bodyHash: digest(JSON.stringify({ reasonCode: input.reasonCode, details: input.details, items, ...(input.deadlineReviewReason ? { deadlineReviewReason: input.deadlineReviewReason } : {}), ...(input.replacementVariantId ? { replacementVariantId: input.replacementVariantId } : {}) })),
  };
  return { actor, request: { orderId: input.orderId, reason: input.details, reasonCode: input.reasonCode, items, replacementVariantId: input.replacementVariantId } };
}

export function customerReturnActor(input: ReturnRequestInput, id: string, key?: string): Extract<ReturnRequestActor, { source: "CUSTOMER" }> {
  if (!key && !input.replacementVariantId) return { id, source: "CUSTOMER" };
  if (!key || !/^[A-Za-z0-9_-]{8,100}$/.test(key)) throw new AppError(400, "IDEMPOTENCY_KEY_REQUIRED", "A valid Idempotency-Key header is required");
  const digest = (value: string) => crypto.createHash("sha256").update(value).digest("hex");
  const items = input.items ? [...input.items].sort((left, right) => left.variantId.localeCompare(right.variantId)) : undefined;
  return { id, source: "CUSTOMER", operationKey: digest(`customer-return:${id}:${input.orderId}:${key}`),
    bodyHash: digest(JSON.stringify({ reason: input.reason, items, replacementVariantId: input.replacementVariantId, ...(input.reasonCode ? { reasonCode: input.reasonCode } : {}) })) };
}

export function assertAdminReturnOrder(order: { userId?: string | null; snapshot: unknown }) {
  const snapshot = order.snapshot as (StoredOrder["invoiceSnapshot"] & { redacted?: boolean }) | null;
  if (snapshot?.redacted || (!order.userId && !snapshot?.contact?.phone && !snapshot?.contact?.email))
    throw new AppError(409, "RETURN_ORDER_IDENTITY_UNAVAILABLE", "A return cannot be created for an order without retained contact details");
}

export function getReturnReplay(metadata: unknown, actor: ReturnRequestActor) {
  if (!actor.operationKey || !metadata || typeof metadata !== "object" || !("operationKey" in metadata) || metadata.operationKey !== actor.operationKey) return null;
  if (!("bodyHash" in metadata) || metadata.bodyHash !== actor.bodyHash)
    throw new AppError(409, "IDEMPOTENCY_CONFLICT", "This request key was already used for different return details");
  if (!("returnRequestId" in metadata) || typeof metadata.returnRequestId !== "string")
    throw new AppError(409, "RETURN_REQUEST_NOT_FOUND", "The previously recorded return needs review");
  return metadata.returnRequestId;
}
