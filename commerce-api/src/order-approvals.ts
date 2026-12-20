import { createHash } from "node:crypto";
import { Prisma, type OrderApproval, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";

const note = z.string().trim().min(5).max(500);
const uuid = z.string().uuid();
export const orderApprovalCreate = z.discriminatedUnion("type", [
  z.object({ type: z.literal("CANCEL"), reason: note }).strict(),
  z.object({ type: z.literal("REFUND"), reason: note, amountMinor: z.number().int().min(1).max(10_000_000_000), returnId: uuid.optional() }).strict(),
]);
export const orderApprovalDecision = z.object({ revision: z.number().int().min(0), decision: z.enum(["APPROVE", "REJECT", "COMMENT", "WITHDRAW"]), comment: note }).strict();
export const orderApprovalPolicy = z.object({
  cancellation: z.boolean(),
  refund: z.boolean(),
  secondReviewAt: z.number().int().min(0).max(10_000_000_000),
}).strict();
export const orderApprovalPath = z.object({ id: uuid });
export const orderApprovalReviewPath = z.object({ id: uuid, approvalId: uuid });
export type ApprovalCommand = z.infer<typeof orderApprovalCreate>;

const policyKey = "orders:approval-policy";
const defaultPolicy: z.infer<typeof orderApprovalPolicy> = { cancellation: false, refund: false, secondReviewAt: 0 };
const cancelStates = ["PENDING", "CONFIRMED", "PROCESSING", "PACKED"];
const digest = (input: string) => createHash("sha256").update(input).digest("hex");
const missing = () => new AppError(404, "APPROVAL_NOT_FOUND", "Approval request not found.");
type Event = { action: string; actor: string; comment: string; at: string };

export async function loadApprovalPolicy(db: Prisma.TransactionClient) {
  const row = await db.setting.findUnique({ where: { key: policyKey } });
  return row ? orderApprovalPolicy.parse(row.value) : defaultPolicy;
}

export async function saveApprovalPolicy(db: PrismaClient, actor: string, policy: z.infer<typeof orderApprovalPolicy>) {
  await db.$transaction(async tx => {
    await tx.setting.upsert({ where: { key: policyKey }, update: { value: policy }, create: { key: policyKey, value: policy } });
    await tx.auditLog.create({ data: { userId: actor, action: "order_approvals.policy_updated", resource: "setting", resourceId: policyKey, after: policy } });
  });
  return policy;
}

const approvalDto = (entry: OrderApproval) => ({
  id: entry.id, type: entry.approvalType, status: entry.status, revision: entry.revision, payload: entry.payload,
  minimumReviews: entry.minimumReviews, events: entry.events, createdAt: entry.createdAt, updatedAt: entry.updatedAt,
});
export const approvalRefundKey = (orderId: string, approvalId: string) => `refund:${orderId}:approved-${approvalId}`;

export async function listOrderApprovals(db: PrismaClient, orderId: string, canReadFinance: boolean) {
  const rows = await db.orderApproval.findMany({ where: { orderId, ...(canReadFinance ? {} : { approvalType: "CANCEL" }) }, take: 50, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
  const keys = rows.filter(row => row.approvalType === "REFUND").map(row => approvalRefundKey(orderId, row.id));
  const refunds = keys.length ? await db.refund.findMany({ where: { idempotencyKey: { in: keys } }, select: { idempotencyKey: true, status: true, id: true } }) : [];
  return rows.map(row => {
    const refund = refunds.find(item => item.idempotencyKey === approvalRefundKey(orderId, row.id));
    return { ...approvalDto(row), ...(refund && { refund: { id: refund.id, status: refund.status } }) };
  });
}

export async function listOrderApprovalQueue(db: PrismaClient, canReadFinance: boolean, financeOnly = false) {
  const rows = await db.orderApproval.findMany({
    where: { status: { in: ["REQUESTED", "APPROVED"] }, ...(financeOnly ? { approvalType: "REFUND" } : canReadFinance ? {} : { approvalType: "CANCEL" }) },
    include: { order: { select: { number: true } } },
    take: 100,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const keys = rows.filter(row => row.approvalType === "REFUND").map(row => approvalRefundKey(row.orderId, row.id));
  const refunds = keys.length ? await db.refund.findMany({ where: { idempotencyKey: { in: keys }, status: { in: ["SUCCEEDED", "PENDING"] } }, select: { idempotencyKey: true } }) : [];
  const submitted = new Set(refunds.map(refund => refund.idempotencyKey));
  return rows.filter(row => !submitted.has(approvalRefundKey(row.orderId, row.id))).map(row => ({
    id: row.id, orderId: row.orderId, orderNumber: row.order.number, type: row.approvalType, status: row.status,
    remainingReviews: Math.max(0, row.minimumReviews - (row.events as Event[]).filter(event => event.action === "APPROVE").length),
  }));
}

const addEvent = (action: string, actor: string, comment: string) => ({ action, actor, comment, at: new Date().toISOString() });

export async function requestOrderApproval(db: PrismaClient, orderId: string, actor: string, requestId: string, input: ApprovalCommand) {
  if (!/^[A-Za-z0-9_-]{8,96}$/.test(requestId)) throw new AppError(400, "IDEMPOTENCY_KEY_REQUIRED", "Enter a valid approval request reference.");
  const requestKey = digest(`${orderId}:${actor}:${requestId}`);
  const requestHash = digest(JSON.stringify(input));
  const openScope = digest(`${orderId}:${input.type}:${input.type === "REFUND" ? input.returnId ?? "order" : "order"}`);
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${orderId} FOR UPDATE`;
    const order = await tx.order.findUnique({ where: { id: orderId }, select: {
      status: true, addressSnapshot: true, currency: true, payments: {
        orderBy: { createdAt: "desc" },
        select: { status: true, provider: true, amount: true, externalId: true, refunds: { select: { status: true, amount: true } } },
      }, shipments: { select: { id: true }, take: 1 },
    } });
    if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found.");
    const replay = await tx.orderApproval.findUnique({ where: { requestKey } });
    if (replay) {
      if (replay.requestHash !== requestHash) throw new AppError(409, "IDEMPOTENCY_CONFLICT", "Use a new reference for a different request.");
      return approvalDto(replay);
    }
    if ((order.addressSnapshot as { redacted?: boolean }).redacted) throw new AppError(409, "ORDER_DETAILS_REDACTED", "This order is retained as a financial record.");
    if (input.type === "CANCEL") {
      if (!cancelStates.includes(order.status) || order.shipments.length || order.payments.some(payment => payment.provider !== "gift_card" && !["FAILED", "CANCELLED", "REFUNDED"].includes(payment.status)))
        throw new AppError(409, "ORDER_NOT_CANCELLABLE", "This workflow cancels eligible orders without an active payment or shipment.");
    } else {
      const payment = order.payments.find(item => item.externalId && item.provider !== "manual_bank" && ["CAPTURED", "PARTIALLY_REFUNDED"].includes(item.status));
      const refundable = payment && (Math.round(Number(payment.amount) * 100) - payment.refunds.filter(row => ["PENDING", "SUCCEEDED"].includes(row.status)).reduce((sum, row) => sum + Math.round(Number(row.amount) * 100), 0));
      if (order.currency !== "INR" || !refundable || refundable < input.amountMinor)
        throw new AppError(422, "REFUND_AMOUNT_INVALID", "The request exceeds the verified refundable balance.");
      if (!input.returnId && await tx.returnRequest.findFirst({ where: { orderId, status: { in: ["APPROVED", "RECEIVED"] } }, select: { id: true } }))
        throw new AppError(409, "REFUND_RETURN_REQUIRED", "Select the received return when requesting this refund.");
      if (input.returnId && !await tx.returnRequest.findFirst({ where: { id: input.returnId, orderId, status: "RECEIVED", OR: [{ exchange: null }, { exchange: { status: "CANCELLED" } }] }, select: { id: true } }))
        throw new AppError(409, "RETURN_NOT_RECEIVED", "Select an inspected, received return that is eligible for refund.");
    }
    const active = await tx.orderApproval.findUnique({ where: { openScope } });
    if (active) throw new AppError(409, "APPROVAL_ALREADY_OPEN", "Review or withdraw the existing request first.");
    const policy = await loadApprovalPolicy(tx);
    const minimumReviews = input.type === "REFUND" && policy.secondReviewAt > 0 && input.amountMinor >= policy.secondReviewAt ? 2 : 1;
    const row = await tx.orderApproval.create({ data: {
      orderId, approvalType: input.type, minimumReviews, requesterId: actor, openScope, payload: input,
      requestKey, requestHash, events: [addEvent("REQUESTED", actor, input.reason)],
    } });
    await tx.auditLog.create({ data: { userId: actor, action: "order_approval.requested", resource: "order_approval", resourceId: row.id,
      after: { orderId, type: input.type, minimumReviews } } });
    return approvalDto(row);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}

export async function reviewOrderApproval(db: PrismaClient, orderId: string, approvalId: string, actor: string,
  input: z.infer<typeof orderApprovalDecision>, canReview: boolean) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${orderId} FOR UPDATE`;
    const row = await tx.orderApproval.findFirst({ where: { id: approvalId, orderId } });
    if (!row) throw missing();
    if (row.revision !== input.revision) throw new AppError(409, "APPROVAL_CHANGED", "Refresh the request before taking another action.");
    const history = row.events as Event[];
    if (history.length >= 60) throw new AppError(409, "APPROVAL_HISTORY_LIMIT", "This approval has reached the limit for review entries.");
    if (input.decision === "WITHDRAW") {
      if (row.requesterId !== actor || !["REQUESTED", "APPROVED"].includes(row.status)) throw new AppError(403, "APPROVAL_WITHDRAW_FORBIDDEN", "Only the requester can withdraw an open request.");
    } else if (input.decision !== "COMMENT" && !canReview) {
      throw new AppError(403, "APPROVAL_REVIEW_FORBIDDEN", "Approval permission is required.");
    }
    if (input.decision === "WITHDRAW" && row.approvalType === "REFUND" && await tx.refund.findUnique({ where: { idempotencyKey: approvalRefundKey(orderId, approvalId) }, select: { id: true } }))
      throw new AppError(409, "APPROVAL_ALREADY_USED", "This request is linked to a refund.");
    if (input.decision !== "WITHDRAW" && input.decision !== "COMMENT" && row.status !== "REQUESTED")
      throw new AppError(409, "APPROVAL_ALREADY_DECIDED", "The request already has a decision.");
    if (input.decision === "APPROVE" && (history.some(item => item.action === "APPROVE" && item.actor === actor) || row.minimumReviews > 1 && row.requesterId === actor))
      throw new AppError(409, "DISTINCT_REVIEWER_REQUIRED", "This request needs a different authorized reviewer.");
    const events = [...history, addEvent(input.decision, actor, input.comment)];
    const status = input.decision === "WITHDRAW" ? "WITHDRAWN" : input.decision === "REJECT" ? "REJECTED"
      : events.filter(event => event.action === "APPROVE").length >= row.minimumReviews ? "APPROVED" : row.status;
    const updated = await tx.orderApproval.update({ where: { id: row.id }, data: { status, revision: { increment: 1 }, events: events as Prisma.InputJsonArray,
      ...(status === "WITHDRAWN" || status === "REJECTED" ? { openScope: null } : {}),
    } });
    await tx.auditLog.create({ data: { userId: actor, action: `order_approval.${input.decision.toLowerCase()}`, resource: "order_approval", resourceId: row.id,
      after: { orderId, status, revision: updated.revision } } });
    return approvalDto(updated);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}

export async function assertRefundApproval(tx: Prisma.TransactionClient, orderId: string, amountMinor: number, reason: string, returnId?: string, approvalId?: string) {
  const policy = await loadApprovalPolicy(tx);
  if (!approvalId && !policy.refund) return;
  const row = approvalId ? await tx.orderApproval.findFirst({ where: { id: approvalId, orderId, approvalType: "REFUND", status: "APPROVED" } }) : null;
  const payload = row && orderApprovalCreate.parse(row.payload);
  if (!payload || payload.type !== "REFUND" || payload.amountMinor !== amountMinor || payload.reason !== reason || (payload.returnId ?? null) !== (returnId ?? null))
    throw new AppError(409, "REFUND_APPROVAL_REQUIRED", "Use the approved request with the exact refund amount, reason and return.");
}

export async function requireCancellationApproval(tx: Prisma.TransactionClient, orderId: string, source?: string, approvalId?: string) {
  if (source === "CUSTOMER_CANCELLATION") return null;
  const policy = await loadApprovalPolicy(tx);
  if (!approvalId && !policy.cancellation) return null;
  const row = approvalId ? await tx.orderApproval.findFirst({ where: { id: approvalId, orderId, approvalType: "CANCEL", status: "APPROVED" } }) : null;
  if (!row) throw new AppError(409, "CANCELLATION_APPROVAL_REQUIRED", "Approve and select a cancellation request before cancelling this order.");
  return row;
}

export async function markCancellationExecuted(tx: Prisma.TransactionClient, row: OrderApproval, actor: string) {
  await tx.orderApproval.update({ where: { id: row.id }, data: {
    status: "EXECUTED", revision: { increment: 1 }, openScope: null,
    events: [...row.events as Event[], addEvent("EXECUTED", actor, "Cancellation recorded")] as Prisma.InputJsonArray,
  } });
  await tx.auditLog.create({ data: { userId: actor, action: "order_approval.executed", resource: "order_approval", resourceId: row.id, after: { orderId: row.orderId, status: "EXECUTED" } } });
}

export async function markApprovedRefundExecuted(tx: Prisma.TransactionClient, orderId: string, operationKey: string, actor?: string) {
  const prefix = `refund:${orderId}:approved-`;
  if (!operationKey.startsWith(prefix)) return;
  const approvalId = operationKey.slice(prefix.length);
  if (!uuid.safeParse(approvalId).success) return;
  const existing = await tx.orderApproval.findFirst({ where: { id: approvalId, orderId, status: "APPROVED", approvalType: "REFUND" } });
  if (!existing) return;
  await tx.orderApproval.update({ where: { id: approvalId }, data: {
    status: "EXECUTED", revision: { increment: 1 }, openScope: null,
    events: [...existing.events as Event[], addEvent("EXECUTED", actor || "payment-system", "Refund confirmed")] as Prisma.InputJsonArray,
  } });
  await tx.auditLog.create({ data: { userId: actor, action: "order_approval.executed", resource: "order_approval", resourceId: approvalId, after: { orderId, status: "EXECUTED" } } });
}
