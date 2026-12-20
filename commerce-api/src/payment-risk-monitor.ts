import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { AppError } from "./errors.js";
import { z } from "zod";
import { settlementReferencePattern } from "./payment-settlement-contract.js";

const funded = { in: ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"] } satisfies Prisma.PaymentWhereInput["status"];
const active = ["OPEN", "UNDER_REVIEW"];
const limit = 5000;
const day = 86_400_000;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export const paymentRiskQuery = z.object({ days: z.coerce.number().int().min(1).max(30).default(7) }).strict();
export const disputeEvidenceInput = z.object({
  category: z.enum(["INVOICE", "DELIVERY", "REFUND", "COMMUNICATION", "SUBMISSION_RECEIPT"]),
  reference: z.string().trim().regex(settlementReferencePattern),
  summary: z.string().trim().min(3).max(400),
}).strict();
export const paymentRiskReasons = {
  DUPLICATE_CAPTURE_REFERENCE: "The same gateway reference appears on multiple orders.",
  MULTIPLE_ORDER_CAPTURES: "The order has more than one verified capture.",
  REPEATED_PAYMENT_FAILURE: "Three or more gateway attempts failed within the review period.",
  HIGH_VALUE_COD: "Unverified cash on delivery of ₹20,000 or more.",
} as const;
type Signal = keyof typeof paymentRiskReasons;
type Candidate = { orderId: string; orderNumber: string; signals: Set<Signal> };

async function riskCandidates(tx: Prisma.TransactionClient, days: number) {
  const from = new Date(Date.now() - days * day);
  const [orders, captures, attempts] = await Promise.all([
    tx.order.findMany({ where: { createdAt: { gte: from }, currency: "INR", status: { in: ["CONFIRMED", "PROCESSING", "PACKED"] }, total: { gte: 20000 }, addressSnapshot: { path: "$.paymentMethod", equals: "cod" } },
      select: { id: true, number: true, addressSnapshot: true }, take: limit + 1 }),
    tx.payment.findMany({ where: { currency: "INR", provider: { in: ["cashfree", "razorpay"] }, status: funded, verifiedAt: { gte: from }, gatewayTransactionId: { not: null } },
      select: { orderId: true, order: { select: { number: true } }, gatewayTransactionId: true, provider: true }, take: limit + 1 }),
    tx.payment.groupBy({ by: ["orderId"], where: { createdAt: { gte: from }, currency: "INR", provider: { in: ["cashfree", "razorpay"] }, status: "FAILED", order: { status: "PAYMENT_PENDING" } },
      _count: { _all: true }, having: { orderId: { _count: { gte: 3 } } }, orderBy: { orderId: "asc" }, take: limit + 1 }),
  ]);
  if (orders.length > limit || captures.length > limit || attempts.length > limit) throw new AppError(422, "RISK_SCAN_LIMIT", "Choose a shorter period to review this many orders.");
  const result = new Map<string, Candidate>();
  function add(id: string, number: string, reason: Signal) {
    const candidate = result.get(id) ?? { orderId: id, orderNumber: number, signals: new Set<Signal>() };
    candidate.signals.add(reason);
    result.set(id, candidate);
  }
  for (const order of orders) {
    const snapshot = order.addressSnapshot as { codConfirmation?: { at?: string }; redacted?: boolean };
    if (!snapshot?.codConfirmation?.at && !snapshot?.redacted) add(order.id, order.number, "HIGH_VALUE_COD");
  }
  const byOrder = new Set<string>();
  const byReference = new Map<string, typeof captures>();
  for (const capture of captures) {
    if (byOrder.has(capture.orderId)) add(capture.orderId, capture.order.number, "MULTIPLE_ORDER_CAPTURES");
    byOrder.add(capture.orderId);
    const reference = `${capture.provider}:${capture.gatewayTransactionId!.toLowerCase()}`;
    const group = byReference.get(reference) ?? [];
    group.push(capture); byReference.set(reference, group);
  }
  for (const group of byReference.values())
    if (new Set(group.map(item => item.orderId)).size > 1) for (const row of group) add(row.orderId, row.order.number, "DUPLICATE_CAPTURE_REFERENCE");
  if (attempts.length) {
    const rows = await tx.order.findMany({ where: { id: { in: attempts.map(row => row.orderId) } }, select: { id: true, number: true } });
    for (const row of rows) add(row.id, row.number, "REPEATED_PAYMENT_FAILURE");
  }
  return [...result.values()];
}

export function scanPaymentRisk(db: PrismaClient, days: number, actorId?: string) {
  return db.$transaction(async tx => {
    const rows = await riskCandidates(tx, days);
    const entries = rows.map(({ orderId, signals }) => ({
      orderId, kind: "RISK", reason: signals.has("DUPLICATE_CAPTURE_REFERENCE") ? "SUSPECTED_DUPLICATE" : "PAYMENT_INCONSISTENCY",
      note: [...signals].map(signal => paymentRiskReasons[signal]).join(" "),
      caseKey: hash(`risk:${orderId}`), requestHash: hash(`monitor:${orderId}`),
    }));
    let created = 0;
    // Keep each manually started scan bounded while reporting all flagged orders.
    if (actorId && entries.length) {
      created = (await tx.paymentReviewCase.createMany({ data: entries.slice(0, 100), skipDuplicates: true })).count;
      await tx.auditLog.create({ data: { userId: actorId, action: "payments.risk_scan", resource: "payment_review", after: { days, flagged: rows.length, created } } });
    }
    return { days, flagged: rows.length, created, rows: rows.slice(0, 50).map(({ orderId, orderNumber, signals }) => ({ orderId, orderNumber, signals: [...signals] })) };
  });
}

export async function readDisputeEvidence(db: PrismaClient, caseId: string) {
  const record = await db.paymentReviewCase.findUnique({ where: { id: caseId }, select: { kind: true } });
  if (record?.kind !== "DISPUTE") throw new AppError(404, "DISPUTE_NOT_FOUND", "Payment dispute not found.");
  const rows = await db.auditLog.findMany({ where: { resourceId: caseId, resource: "payment_review", action: "payment_review.evidence_recorded" },
    select: { id: true, after: true, createdAt: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 30 });
  return rows.flatMap(row => {
    const result = disputeEvidenceInput.safeParse(row.after);
    return result.success ? [{ id: row.id, createdAt: row.createdAt.toISOString(), ...result.data }] : [];
  });
}

export async function recordDisputeEvidence(db: PrismaClient, caseId: string, input: z.infer<typeof disputeEvidenceInput>, actorId: string) {
  await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`PaymentReviewCase\` WHERE id = ${caseId} FOR UPDATE`;
    const record = await tx.paymentReviewCase.findUnique({ where: { id: caseId }, select: { kind: true, status: true } });
    if (record?.kind !== "DISPUTE") throw new AppError(404, "DISPUTE_NOT_FOUND", "Payment dispute not found.");
    const rows = await tx.auditLog.findMany({ where: { resourceId: caseId, resource: "payment_review", action: "payment_review.evidence_recorded" }, select: { after: true }, take: 30 });
    if (rows.some(row => JSON.stringify(row.after) === JSON.stringify(input) ||
      (row.after as { reference?: string; category?: string; summary?: string })?.reference === input.reference &&
      (row.after as { category?: string })?.category === input.category &&
      (row.after as { summary?: string })?.summary === input.summary)) return;
    if (!active.includes(record.status)) throw new AppError(409, "DISPUTE_CLOSED", "This dispute is closed.");
    if (rows.length >= 30) throw new AppError(422, "EVIDENCE_LIMIT", "This dispute already contains 30 evidence records.");
    await tx.auditLog.create({ data: { userId: actorId, action: "payment_review.evidence_recorded", resource: "payment_review", resourceId: caseId, after: input } });
  }, { isolationLevel: "ReadCommitted" });
  return readDisputeEvidence(db, caseId);
}
