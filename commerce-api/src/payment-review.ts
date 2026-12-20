import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { settlementMaxMoneyMinor, settlementReferencePattern } from "./payment-settlement-contract.js";
import { paymentReviewActive, paymentReviewNext, paymentReviewReasons, type PaymentReviewCase, type PaymentReviewKind, type PaymentReviewOrder, type PaymentReviewStatus } from "./payment-review-contract.js";

const pageSize = 20;
const todayInIndia = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const calendarDate = (date: Date) => date.toISOString().slice(0, 10);
const indiaDate = (date: Date) => calendarDate(new Date(date.getTime() + 330 * 60_000));
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const minor = (amount: Prisma.Decimal) => BigInt(amount.mul(100).toFixed(0));
const ref = z.string().trim().regex(settlementReferencePattern);
const note = z.string().trim().max(1000).refine(value => !/[\x00-\x08\x0b-\x1f\x7f]/u.test(value));
const active = [...paymentReviewActive];
const eligiblePayment = { currency: "INR", provider: { in: ["cashfree", "razorpay"] }, verifiedAt: { not: null },
  gatewayTransactionId: { not: null }, status: { in: ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"] },
} satisfies Prisma.PaymentWhereInput;

export const paymentReviewLookup = z.object({ orderNumber: ref }).strict();
export const paymentReviewParams = z.object({ id: z.uuid() }).strict();
export const paymentReviewQuery = z.object({
  kind: z.enum(["RISK", "DISPUTE"]).optional(), view: z.enum(["ACTIVE", "CLOSED", "OVERDUE", "ALL"]).default("ACTIVE"),
  page: z.coerce.number().int().min(1).max(10000).default(1),
}).strict();
export const paymentReviewCreate = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("RISK"), orderId: z.uuid(), reason: z.enum(Object.keys(paymentReviewReasons.RISK)), note }).strict(),
  z.object({ kind: z.literal("DISPUTE"), orderId: z.uuid(), paymentId: z.uuid().optional(), reason: z.enum(Object.keys(paymentReviewReasons.DISPUTE)), note,
    reference: ref, amountMinor: z.number().int().positive().max(settlementMaxMoneyMinor),
    dueDate: z.iso.date().refine(value => value >= "2000-01-01" && value <= "2099-12-31").optional(),
  }).strict().superRefine((input, ctx) => {
    if (Boolean(input.paymentId) === (input.reason === "COD_COLLECTION_MISMATCH"))
      ctx.addIssue({ code: "custom", path: ["paymentId"], message: "Choose a gateway capture or a COD collection discrepancy." });
  }),
]);
export const paymentReviewUpdate = z.object({
  revision: z.number().int().min(0).max(2_000_000_000),
  status: z.enum(["OPEN", "UNDER_REVIEW", "CLEARED", "CONFIRMED", "WON", "LOST", "WITHDRAWN"]), note,
}).strict();

const caseInclude = { order: { select: { number: true } }, payment: { select: { provider: true } } } as const;
type CaseRow = Prisma.PaymentReviewCaseGetPayload<{ include: typeof caseInclude }>;

function toCase(record: CaseRow, today: string): PaymentReviewCase {
  const dueDate = record.dueDate ? calendarDate(record.dueDate) : null;
  return {
    id: record.id, orderId: record.orderId, orderNumber: record.order.number, paymentProvider: record.payment?.provider ?? (record.reason === "COD_COLLECTION_MISMATCH" ? "COD" : null),
    kind: record.kind as PaymentReviewKind, reason: record.reason, status: record.status as PaymentReviewStatus,
    reference: record.reference, amountMinor: record.amountMinor === null ? null : Number(record.amountMinor), dueDate,
    overdue: !!dueDate && dueDate < today && active.some(status => status === record.status),
    note: record.note, revision: record.revision, updatedAt: record.updatedAt.toISOString(),
  };
}

export async function lookupPaymentReviewOrder(db: PrismaClient, orderNumber: string): Promise<PaymentReviewOrder> {
  const order = await db.order.findUnique({ where: { number: orderNumber }, select: { id: true, number: true, status: true, currency: true, total: true, addressSnapshot: true,
    shipments: { where: { status: { in: ["DELIVERED", "RETURNED"] } }, select: { id: true }, take: 1 },
    payments: { where: eligiblePayment, take: 30, orderBy: [{ verifiedAt: "desc" }, { id: "asc" }], select: { id: true, provider: true, amount: true, verifiedAt: true } },
  } });
  if (!order || order.currency !== "INR") throw new AppError(404, "PAYMENT_REVIEW_ORDER_NOT_FOUND", "An INR order with this reference was not found.");
  return { id: order.id, number: order.number, status: order.status, totalMinor: Number(minor(order.total)),
    ...((order.addressSnapshot as { paymentMethod?: string; redacted?: boolean })?.paymentMethod === "cod" && order.shipments.length > 0 && { codDisputeAvailable: true }),
    payments: order.payments.map(payment => ({ id: payment.id, provider: payment.provider, amountMinor: Number(minor(payment.amount)), verifiedDate: indiaDate(payment.verifiedAt!) })),
  };
}

export async function listPaymentReviews(db: PrismaClient, query: z.infer<typeof paymentReviewQuery>) {
  const today = todayInIndia();
  const where: Prisma.PaymentReviewCaseWhereInput = { kind: query.kind,
    status: query.view === "ALL" ? undefined : query.view === "CLOSED" ? { notIn: active } : { in: active },
    ...(query.view === "OVERDUE" && { dueDate: { lt: new Date(today) } }),
  };
  const [rows, total] = await db.$transaction([
    db.paymentReviewCase.findMany({ where, include: caseInclude, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], skip: (query.page - 1) * pageSize, take: pageSize }),
    db.paymentReviewCase.count({ where }),
  ]);
  return { items: rows.map(row => toCase(row, today)), page: query.page, pages: Math.max(1, Math.ceil(total / pageSize)), total };
}

function checkReplay(existing: CaseRow, requestHash: string) {
  if (existing.requestHash !== requestHash) throw new AppError(409, "PAYMENT_REVIEW_EXISTS", "A review case already uses this order or provider reference.");
  return { record: toCase(existing, todayInIndia()), created: false };
}

export async function createPaymentReview(db: PrismaClient, input: z.infer<typeof paymentReviewCreate>, actorId: string) {
  const requestHash = hash(JSON.stringify(input));
  let caseKey: string | undefined;
  try {
    return await db.$transaction(async tx => {
      const order = await tx.order.findUnique({ where: { id: input.orderId }, select: { id: true, currency: true, total: true, addressSnapshot: true,
        shipments: { where: { status: { in: ["DELIVERED", "RETURNED"] } }, select: { id: true }, take: 1 },
      } });
      if (!order || order.currency !== "INR") throw new AppError(404, "PAYMENT_REVIEW_ORDER_NOT_FOUND", "The INR order was not found.");
      const isCod = input.kind === "DISPUTE" && input.reason === "COD_COLLECTION_MISMATCH";
      const payment = input.kind === "DISPUTE" && !isCod ? await tx.payment.findFirst({ where: { id: input.paymentId, orderId: order.id, ...eligiblePayment },
        select: { provider: true, amount: true },
      }) : null;
      if (isCod && ((order.addressSnapshot as { paymentMethod?: string })?.paymentMethod !== "cod" || !order.shipments.length || BigInt(input.amountMinor) > minor(order.total)))
        throw new AppError(422, "INVALID_COD_DISPUTE_ORDER", "Choose a COD order with delivery evidence and enter an amount within the order total.");
      if (input.kind === "DISPUTE" && !isCod && (!payment || BigInt(input.amountMinor) > minor(payment.amount)))
        throw new AppError(422, "INVALID_DISPUTE_PAYMENT", "Choose a verified payment on this order and enter an amount within its capture.");

      caseKey = input.kind === "RISK" ? hash(`risk:${order.id}`) : hash(`dispute:${isCod ? "COD:" + order.id : payment!.provider}:${input.reference.toLowerCase()}`);
      const existing = await tx.paymentReviewCase.findUnique({ where: { caseKey }, include: caseInclude });
      if (existing) return checkReplay(existing, requestHash);
      const created = await tx.paymentReviewCase.create({ data: { orderId: order.id, kind: input.kind, reason: input.reason, note: input.note, caseKey, requestHash,
        ...(input.kind === "DISPUTE" && { paymentId: input.paymentId, reference: input.reference, amountMinor: BigInt(input.amountMinor), dueDate: input.dueDate ? new Date(input.dueDate) : null }),
      }, include: caseInclude });
      await tx.auditLog.create({ data: { userId: actorId, action: "payment_review.created", resource: "payment_review", resourceId: created.id,
        after: { kind: created.kind, status: created.status, orderId: order.id },
      } });
      return { record: toCase(created, todayInIndia()), created: true };
    }, { isolationLevel: "ReadCommitted" });
  } catch (error) {
    if (caseKey && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const existing = await db.paymentReviewCase.findUnique({ where: { caseKey }, include: caseInclude });
      if (existing) return checkReplay(existing, requestHash);
    }
    throw error;
  }
}

export async function updatePaymentReview(db: PrismaClient, id: string, input: z.infer<typeof paymentReviewUpdate>, actorId: string) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`PaymentReviewCase\` WHERE id = ${id} FOR UPDATE`;
    const record = await tx.paymentReviewCase.findUnique({ where: { id }, include: caseInclude });
    if (!record) throw new AppError(404, "PAYMENT_REVIEW_NOT_FOUND", "Review case not found.");
    if (record.status === input.status && record.note === input.note) return toCase(record, todayInIndia());
    if (record.revision !== input.revision) throw new AppError(409, "PAYMENT_REVIEW_CHANGED", "This case changed. Refresh it before saving again.");
    const next = paymentReviewNext(record.kind as PaymentReviewKind, record.status as PaymentReviewStatus);
    if (!next.length || (input.status !== record.status && !next.includes(input.status)))
      throw new AppError(409, "PAYMENT_REVIEW_STATUS_CONFLICT", "That outcome is unavailable for this case.");
    if (input.status !== record.status && !active.some(status => status === input.status) && !input.note)
      throw new AppError(422, "PAYMENT_REVIEW_OUTCOME_REQUIRED", "Add an internal note explaining the outcome.");
    const updated = await tx.paymentReviewCase.update({ where: { id }, data: { status: input.status, note: input.note, revision: { increment: 1 } }, include: caseInclude });
    await tx.auditLog.create({ data: { userId: actorId, action: "payment_review.updated", resource: "payment_review", resourceId: id,
      before: { status: record.status, revision: record.revision }, after: { status: updated.status, revision: updated.revision },
    } });
    return toCase(updated, todayInIndia());
  });
}
