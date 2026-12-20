import crypto from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { requireBankMatch } from "./bank-payout-feed.js";
import { refundMinorUnits } from "./refund-amounts.js";
import { settlementMaxEntries, settlementMaxMoneyMinor, settlementReferencePattern, settlementTotals, type SettlementDetail, type SettlementEntryKind, type SettlementMatch, type SettlementPage, type SettlementProvider, type SettlementStatement, type SettlementSummary } from "./payment-settlement-contract.js";

const fundedStatuses = ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"] as const;
const settlementsPageSize = 25;
const reference = z.string().trim().regex(settlementReferencePattern);
const money = z.number().int().max(settlementMaxMoneyMinor);
const ids = z.object({ id: z.uuid() });
const revisionSchema = z.object({ revision: z.number().int().min(0).max(2_000_000_000) }).strict();
const statementSchema = z.object({
  provider: z.enum(["cashfree", "razorpay"]),
  reference,
  payoutDate: z.iso.date().refine(value => value >= "2000-01-01" && value <= new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10), "Enter a payout date from 2000 to today"),
  bankMinor: money.min(-settlementMaxMoneyMinor),
  feeMinor: money.nonnegative(),
  entries: z.array(z.object({ kind: z.enum(["CAPTURE", "REFUND"]), reference, amountMinor: money.positive() }).strict()).min(1).max(settlementMaxEntries),
}).strict().refine(input => new Set(input.entries.map(entry => `${entry.kind}:${entry.reference.toLowerCase()}`)).size === input.entries.length, {
  path: ["entries"], message: "Use each capture or refund reference only once in this statement",
});

export const paymentSettlementCreate = statementSchema;
export const gatewayPaymentSettlementSchema = statementSchema.safeExtend({ bankReference: reference.optional() });
export type GatewayPaymentSettlement = z.infer<typeof gatewayPaymentSettlementSchema>;
export const paymentSettlementEdit = z.object({ revision: revisionSchema.shape.revision, statement: statementSchema }).strict();
export const paymentSettlementReconcile = revisionSchema;
export const paymentSettlementId = ids;
export const paymentSettlementQuery = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  status: z.enum(["REVIEW", "RECONCILED"]).optional(),
  provider: z.enum(["cashfree", "razorpay"]).optional(),
}).strict();

const entryOrder = {
  orderBy: { position: "asc" },
  include: {
    payment: { select: { order: { select: { number: true } } } },
    refund: { select: { payment: { select: { order: { select: { number: true } } } } } },
  },
} as const;
const settlementInclude = { entries: entryOrder, bankMatch: { select: { matchedAt: true, transaction: { select: { bookedDate: true, reference: true } } } } } as const;
type SettlementRecord = Prisma.PaymentSettlementGetPayload<{ include: typeof settlementInclude }>;
type Ledger = PrismaClient | Prisma.TransactionClient;
type MatchRecord = {
  id: string;
  status: string;
  currency: string;
  amount: Prisma.Decimal;
  orderNumber: string;
  settlementId?: string;
};
type EntryCheck = SettlementDetail["entries"][number] & { id: string; matchId?: string };

const invalidReference = () => new AppError(409, "SETTLEMENT_REFERENCE_IN_USE", "A statement with this provider and payout reference already exists.");
const duplicateAllocation = () => new AppError(409, "SETTLEMENT_CONCURRENT_ALLOCATION", "Another settlement already allocated one of these records. Reload and review the matches.");
const sha256 = (value: string) => crypto.createHash("sha256").update(value).digest("hex");

function validatedIdempotencyKey(value: string) {
  if (!/^[a-zA-Z0-9:_-]{8,100}$/.test(value)) throw new AppError(400, "IDEMPOTENCY_KEY_REQUIRED", "A valid Idempotency-Key is required to record a settlement.");
  return value;
}

function summary(record: Omit<SettlementRecord, "entries" | "bankMatch">, entryCount: number): SettlementSummary {
  return {
    id: record.id,
    provider: record.provider as SettlementProvider,
    reference: record.reference,
    payoutDate: record.payoutDate.toISOString().slice(0, 10),
    bankMinor: Number(record.bankMinor),
    feeMinor: Number(record.feeMinor),
    status: record.reconciledAt ? "RECONCILED" : "REVIEW",
    entryCount,
    revision: record.revision,
    reconciledAt: record.reconciledAt?.toISOString() ?? null,
    importedFromFeed: record.importedFromFeed,
    feedBankReference: record.feedBankReference,
  };
}

function matchStatus(kind: SettlementEntryKind, found: MatchRecord[], amountMinor: number, settlementId: string): SettlementMatch {
  if (found.length === 0) return "REFERENCE_NOT_FOUND";
  if (found.length > 1) return "REFERENCE_AMBIGUOUS";
  const record = found[0]!;
  if (record.currency !== "INR") return "CURRENCY_MISMATCH";
  const confirmed = kind === "REFUND" ? record.status === "SUCCEEDED" : fundedStatuses.some(status => status === record.status);
  if (!confirmed) return "NOT_CONFIRMED";
  if (refundMinorUnits(Number(record.amount)) !== amountMinor) return "AMOUNT_MISMATCH";
  if (record.settlementId && record.settlementId !== settlementId) return "ALREADY_RECONCILED";
  return "MATCHED";
}

function addMatch(group: Map<string, MatchRecord[]>, key: string, row: MatchRecord) {
  const candidates = group.get(key) ?? [];
  candidates.push(row);
  group.set(key, candidates);
}

async function checkEntries(db: Ledger, record: SettlementRecord): Promise<EntryCheck[]> {
  const captureIds = record.entries.filter(entry => entry.kind === "CAPTURE" && !entry.paymentId).map(entry => entry.reference);
  const refundIds = record.entries.filter(entry => entry.kind === "REFUND" && !entry.refundId).map(entry => entry.reference);
  const [payments, refunds] = await Promise.all([
    db.payment.findMany({ where: { provider: record.provider, gatewayTransactionId: { in: captureIds } }, take: 2_001, select: {
      id: true, gatewayTransactionId: true, status: true, currency: true, amount: true,
      order: { select: { number: true } }, settlementEntry: { select: { settlementId: true } },
    } }),
    db.refund.findMany({ where: { externalId: { in: refundIds }, payment: { provider: record.provider } }, select: {
      id: true, externalId: true, status: true, amount: true,
      payment: { select: { currency: true, order: { select: { number: true } } } }, settlementEntry: { select: { settlementId: true } },
    } }),
  ]);
  if (payments.length > 2_000) throw new AppError(422, "SETTLEMENT_REFERENCE_LIMIT", "Too many records share these capture references. Review the payment records before continuing.");
  const capturesByReference = new Map<string, MatchRecord[]>();
  const refundsByReference = new Map<string, MatchRecord[]>();
  // Match case exactly even where MySQL's default collation compares IDs case-insensitively.
  for (const payment of payments) if (payment.gatewayTransactionId) addMatch(capturesByReference, payment.gatewayTransactionId, {
    id: payment.id, status: payment.status, currency: payment.currency, amount: payment.amount, orderNumber: payment.order.number, settlementId: payment.settlementEntry?.settlementId,
  });
  for (const refund of refunds) if (refund.externalId) addMatch(refundsByReference, refund.externalId, {
    id: refund.id, status: refund.status, currency: refund.payment.currency, amount: refund.amount, orderNumber: refund.payment.order.number, settlementId: refund.settlementEntry?.settlementId,
  });

  return record.entries.map(entry => {
    const kind = entry.kind as SettlementEntryKind;
    const amountMinor = Number(entry.amountMinor);
    const allocatedId = entry.paymentId || entry.refundId;
    const candidates = (kind === "CAPTURE" ? capturesByReference : refundsByReference).get(entry.reference) ?? [];
    const found = candidates.length === 1 ? candidates[0] : undefined;
    const match = allocatedId ? "MATCHED" : matchStatus(kind, candidates, amountMinor, record.id);
    return {
      id: entry.id, kind, reference: entry.reference, amountMinor, match,
      orderNumber: entry.payment?.order.number ?? entry.refund?.payment.order.number ?? found?.orderNumber,
      recordedAmountMinor: allocatedId ? amountMinor : found ? refundMinorUnits(Number(found.amount)) : undefined,
      matchId: match === "MATCHED" ? allocatedId || found?.id : undefined,
    };
  });
}

function settlementDetail(record: SettlementRecord, entries: EntryCheck[]): SettlementDetail {
  const details = summary(record, entries.length);
  const totals = settlementTotals({ ...details, entries });
  return {
    ...details, ...totals, entries: entries.map(({ id: _id, matchId: _matchId, ...entry }) => entry),
    bankMatch: record.bankMatch ? {
      reference: record.bankMatch.transaction.reference,
      bookedDate: record.bankMatch.transaction.bookedDate.toISOString().slice(0, 10),
      matchedAt: record.bankMatch.matchedAt.toISOString(),
    } : null,
    canReconcile: !record.reconciledAt && (!record.importedFromFeed || Boolean(record.bankMatch)) && totals.differenceMinor === 0 && entries.length > 0 && entries.every(entry => entry.match === "MATCHED"),
  };
}

function settlementColumns(statement: SettlementStatement) {
  return {
    provider: statement.provider, reference: statement.reference, payoutDate: new Date(`${statement.payoutDate}T00:00:00Z`),
    bankMinor: BigInt(statement.bankMinor), feeMinor: BigInt(statement.feeMinor),
    entries: { create: statement.entries.map((entry, position) => ({ ...entry, position, amountMinor: BigInt(entry.amountMinor) })) },
  };
}

async function requireRecord(db: Ledger, id: string) {
  const record = await db.paymentSettlement.findUnique({ where: { id }, include: settlementInclude });
  if (!record) throw new AppError(404, "SETTLEMENT_NOT_FOUND", "Payment settlement not found.");
  return record;
}

async function lockSettlement(db: Prisma.TransactionClient, id: string, revision: number, reconcile = false) {
  await db.$queryRaw`SELECT id FROM \`PaymentSettlement\` WHERE id = ${id} FOR UPDATE`;
  const record = await requireRecord(db, id);
  if (reconcile && record.reconciledAt) return record;
  if (record.revision !== revision) throw new AppError(409, "SETTLEMENT_CHANGED", "The statement changed. Reload it before continuing.");
  if (record.reconciledAt) throw new AppError(409, "SETTLEMENT_FINALIZED", "Reconciled settlements are read-only.");
  return record;
}

async function audit(db: Prisma.TransactionClient, userId: string | null, record: SettlementRecord, action: string) {
  await db.auditLog.create({ data: { userId, action, resource: "payment_settlement", resourceId: record.id, after: {
    provider: record.provider, lineCount: record.entries.length, revision: record.revision,
  } } });
}

export async function listPaymentSettlements(db: PrismaClient, query: z.infer<typeof paymentSettlementQuery>): Promise<SettlementPage> {
  const where = { provider: query.provider, reconciledAt: query.status === "REVIEW" ? null : query.status === "RECONCILED" ? { not: null } : undefined };
  const [records, total] = await db.$transaction([
    db.paymentSettlement.findMany({ where, orderBy: [{ payoutDate: "desc" }, { id: "desc" }], skip: (query.page - 1) * settlementsPageSize,
      take: settlementsPageSize, include: { _count: { select: { entries: true } } } }),
    db.paymentSettlement.count({ where }),
  ]);
  return { page: query.page, pages: Math.max(1, Math.ceil(total / settlementsPageSize)), total, items: records.map(record => summary(record, record._count.entries)) };
}

export async function getPaymentSettlement(db: Ledger, id: string) {
  const record = await requireRecord(db, id);
  return settlementDetail(record, await checkEntries(db, record));
}

export async function createPaymentSettlement(db: PrismaClient, statement: SettlementStatement, actorId: string, idempotencyKey: string) {
  const requestKey = sha256(`${actorId}:${validatedIdempotencyKey(idempotencyKey)}`);
  const requestHash = sha256(JSON.stringify(statement));
  const replay = async () => {
    const existing = await db.paymentSettlement.findUnique({ where: { requestKey } });
    if (!existing) return null;
    if (existing.requestHash !== requestHash) throw new AppError(409, "IDEMPOTENCY_CONFLICT", "This retry key belongs to another statement.");
    return { duplicate: true, settlement: await getPaymentSettlement(db, existing.id) };
  };
  const existing = await replay();
  if (existing) return existing;
  try {
    const record = await db.$transaction(async tx => {
      const created = await tx.paymentSettlement.create({ data: { ...settlementColumns(statement), requestHash, requestKey }, include: settlementInclude });
      await audit(tx, actorId, created, "payment_settlement.created");
      return created;
    });
    return { duplicate: false, settlement: settlementDetail(record, await checkEntries(db, record)) };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const duplicate = await replay();
      if (duplicate) return duplicate;
      throw invalidReference();
    }
    throw error;
  }
}

export async function importGatewayPaymentSettlement(db: PrismaClient, { bankReference, ...statement }: GatewayPaymentSettlement) {
  const { provider, reference, payoutDate, bankMinor, feeMinor } = statement;
  const requestKey = sha256(`gateway-settlement-feed:v1:${provider}:${reference.toLowerCase()}`);
  const entries = [...statement.entries]
    .sort((left, right) => {
      const leftKey = `${left.kind}:${left.reference}`;
      const rightKey = `${right.kind}:${right.reference}`;
      if (leftKey < rightKey) return -1;
      if (leftKey > rightKey) return 1;
      return 0;
    })
    .map(({ kind, reference, amountMinor }) => ({ kind, reference, amountMinor }));
  const requestHash = sha256(JSON.stringify({ provider, reference, payoutDate, bankMinor, feeMinor, bankReference: bankReference ?? null, entries }));
  const replay = async () => {
    const existing = await db.paymentSettlement.findUnique({ where: { requestKey }, select: { requestHash: true, importedFromFeed: true } });
    if (!existing) return null;
    return existing.importedFromFeed && existing.requestHash === requestHash ? "replayed" as const : "conflict" as const;
  };
  const existing = await replay();
  if (existing) return existing;
  try {
    await db.$transaction(async tx => {
      const record = await tx.paymentSettlement.create({
        data: { ...settlementColumns({ ...statement, entries }), feedBankReference: bankReference, importedFromFeed: true, requestHash, requestKey },
        include: settlementInclude,
      });
      await audit(tx, null, record, "payment_settlement.feed_imported");
    });
    return "imported" as const;
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
    const result = await replay();
    if (result) return result;
    if (await db.paymentSettlement.findUnique({ where: { provider_reference: { provider, reference } }, select: { id: true } })) return "conflict" as const;
    throw error;
  }
}

export async function editPaymentSettlement(db: PrismaClient, id: string, input: z.infer<typeof paymentSettlementEdit>, actorId: string) {
  try {
    const updated = await db.$transaction(async tx => {
      const current = await lockSettlement(tx, id, input.revision);
      const { provider, reference, payoutDate, bankMinor } = input.statement;
      if ((current.importedFromFeed || current.bankMatch) && (provider !== current.provider || reference !== current.reference || payoutDate !== current.payoutDate.toISOString().slice(0, 10) || BigInt(bankMinor) !== current.bankMinor))
        throw new AppError(409, "FEED_SETTLEMENT_IDENTITY_FIXED", "A gateway feed statement keeps its imported provider, payout reference, date and amount.");
      await tx.paymentSettlementEntry.deleteMany({ where: { settlementId: id } });
      const record = await tx.paymentSettlement.update({ where: { id }, data: { ...settlementColumns(input.statement), revision: { increment: 1 } }, include: settlementInclude });
      await audit(tx, actorId, record, "payment_settlement.corrected");
      return record;
    });
    return settlementDetail(updated, await checkEntries(db, updated));
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw invalidReference();
    throw error;
  }
}

export async function reconcilePaymentSettlement(db: PrismaClient, id: string, revision: number, actorId: string) {
  try {
    return await db.$transaction(async tx => {
      const record = await lockSettlement(tx, id, revision, true);
      if (record.reconciledAt) return settlementDetail(record, await checkEntries(tx, record));
      requireBankMatch(record);
      const proposed = await checkEntries(tx, record);
      const unbalanced = () => new AppError(409, "SETTLEMENT_NOT_BALANCED", "Resolve all unmatched lines and bank amount differences before reconciling.");
      if (!settlementDetail(record, proposed).canReconcile) throw unbalanced();
      // Always lock captures before refunds, and lock every record in a stable
      // order so concurrent statements cannot both allocate the same funds.
      const captures = proposed.filter(entry => entry.kind === "CAPTURE").map(entry => entry.matchId!).sort();
      const refunds = proposed.filter(entry => entry.kind === "REFUND").map(entry => entry.matchId!).sort();
      if (captures.length) await tx.$queryRaw`SELECT id FROM \`Payment\` WHERE id IN (${Prisma.join(captures)}) ORDER BY id FOR UPDATE`;
      if (refunds.length) await tx.$queryRaw`SELECT id FROM \`Refund\` WHERE id IN (${Prisma.join(refunds)}) ORDER BY id FOR UPDATE`;
      const checks = await checkEntries(tx, record);
      if (!settlementDetail(record, checks).canReconcile || checks.some((entry, index) => entry.matchId !== proposed[index]?.matchId)) throw unbalanced();
      for (const entry of checks) {
        await tx.paymentSettlementEntry.update({ where: { id: entry.id }, data: entry.kind === "CAPTURE" ? { paymentId: entry.matchId } : { refundId: entry.matchId } });
      }
      const updated = await tx.paymentSettlement.update({ where: { id }, data: { reconciledAt: new Date(), revision: { increment: 1 } }, include: settlementInclude });
      await audit(tx, actorId, updated, "payment_settlement.reconciled");
      return settlementDetail(updated, checks);
    }, { isolationLevel: "ReadCommitted", timeout: 15_000 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && ["P2002", "P2034"].includes(error.code)) throw duplicateAllocation();
    throw error;
  }
}
