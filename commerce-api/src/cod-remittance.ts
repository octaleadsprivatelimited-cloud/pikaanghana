import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import type { CodRemittanceDetail, CodRemittanceLine, CodRemittancePage, CodRemittanceSummary } from "./cod-remittance-contract.js";
import { isSplitParcel, legacyCodParcelAmounts } from "./cod-parcel-allocation.js";
import { AppError } from "./errors.js";
import { runLocalFeedFiles } from "./local-feed-files.js";
import { settlementMaxEntries, settlementMaxMoneyMinor, settlementReferencePattern } from "./payment-settlement-contract.js";
import { deliveryHistorySources } from "./return-deadline.js";

const pageSize = 25;
const money = z.number().int().nonnegative().max(settlementMaxMoneyMinor);
const dateInIndia = (date: Date) => new Date(date.getTime() + 330 * 60_000).toISOString().slice(0, 10);
const courierName = (value: string) => value.trim().replace(/\s+/gu, " ");
const courierKey = (value: string) => courierName(value).toLowerCase();
const statementSchema = z.object({
  version: z.literal(1),
  currency: z.literal("INR"),
  courier: z.string().transform(courierName).pipe(z.string().min(1).max(100).regex(/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .&'_-]*$/u)),
  reference: z.string().trim().regex(settlementReferencePattern),
  bankReference: z.string().trim().regex(settlementReferencePattern).optional(),
  remittedDate: z.iso.date().refine(date => date >= "2000-01-01" && date <= dateInIndia(new Date())),
  receivedMinor: money,
  entries: z.array(z.object({
    awb: z.string().trim().regex(/^[a-zA-Z0-9_-]{3,80}$/u),
    collectedMinor: money,
    feeMinor: money,
  }).strict().refine(line => line.feeMinor <= line.collectedMinor)).min(1).max(settlementMaxEntries),
}).strict().refine(input => new Set(input.entries.map(entry => entry.awb.toLowerCase())).size === input.entries.length);

export const codRemittanceId = z.object({ id: z.uuid() });
export const codRemittanceReconcile = z.object({ revision: z.number().int().min(0).max(2_000_000_000) }).strict();
export const codRemittanceQuery = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  status: z.enum(["REVIEW", "RECONCILED"]).optional(),
}).strict();

const bankEvidence = { select: { matchedAt: true, transaction: { select: { reference: true, bookedDate: true, amountMinor: true } } } } as const;
const bankAllocation = { select: { amountMinor: true, group: bankEvidence } } as const;
const detailEntries = { orderBy: { position: "asc" }, include: { order: { select: { number: true, total: true } }, shipment: { select: { idempotencyKey: true } } } } as const;
const detailInclude = { entries: detailEntries, bankMatch: bankEvidence, bankAllocation } as const;
type Db = PrismaClient | Prisma.TransactionClient;
type Statement = z.infer<typeof statementSchema>;
type RecordWithEntries = Prisma.CodRemittanceGetPayload<{ include: typeof detailInclude }>;
const deliveredStatuses = new Set(["DELIVERED", "RETURN_REQUESTED", "RETURN_APPROVED", "RETURNED", "REFUND_PENDING", "REFUNDED"]);
const parcelDeliveryStatuses = new Set(["PACKED", "SHIPPED", "OUT_FOR_DELIVERY", ...deliveredStatuses]);
const candidateSelect = {
  id: true, awb: true, courier: true, provider: true, status: true, idempotencyKey: true, codExpectedMinor: true,
  events: { where: { status: "DELIVERED" }, take: 1, orderBy: { occurredAt: "asc" }, select: { occurredAt: true } },
  _count: { select: { allocations: true } },
  codRemittanceEntry: { select: { remittanceId: true } },
  order: { select: {
    id: true, number: true, status: true, currency: true, total: true, addressSnapshot: true,
    history: {
      where: { toStatus: "DELIVERED", fromStatus: { in: [...deliveryHistorySources] } }, take: 1,
      orderBy: { createdAt: "asc" }, select: { createdAt: true },
    },
    _count: { select: { shipments: true, payments: true } },
  } },
} satisfies Prisma.ShipmentSelect;
const legacyOrderSelect = {
  id: true, total: true, items: { select: { id: true, quantity: true, unitPrice: true, tax: true } },
  shipments: { select: { id: true, idempotencyKey: true, createdAt: true, codExpectedMinor: true,
    allocations: { select: { orderItemId: true, quantity: true } },
  } },
} satisfies Prisma.OrderSelect;
type Candidate = Prisma.ShipmentGetPayload<{ select: typeof candidateSelect }>;
type Check = { id: string; line: CodRemittanceLine; allocation?: { orderId: string; shipmentId: string } };

function summary(record: Omit<RecordWithEntries, "entries">, entryCount: number): CodRemittanceSummary {
  const bank = record.bankMatch ?? record.bankAllocation?.group;
  return {
    id: record.id, courier: record.courier, reference: record.reference, remittedDate: record.remittedDate.toISOString().slice(0, 10),
    receivedMinor: Number(record.receivedMinor), status: record.reconciledAt ? "RECONCILED" : "REVIEW", entryCount,
    revision: record.revision, reconciledAt: record.reconciledAt?.toISOString() ?? null,
    expectedBankReference: record.bankReference ?? record.reference, requiresBankMatch: record.requiresBankMatch,
    bankMatch: bank ? { reference: bank.transaction.reference, bookedDate: bank.transaction.bookedDate.toISOString().slice(0, 10),
      amountMinor: Number(record.bankAllocation?.amountMinor ?? bank.transaction.amountMinor), matchedAt: bank.matchedAt.toISOString(),
      ...(record.bankAllocation && { grouped: true as const }),
    } : null,
  };
}

function checkMatch(record: RecordWithEntries, candidate: Candidate, line: CodRemittanceLine): CodRemittanceLine["match"] {
  const { order } = candidate;
  const shipmentCourier = candidate.courier?.trim() || (candidate.provider === "manual" ? "" : candidate.provider);
  if (courierKey(shipmentCourier) !== record.courierKey) return "COURIER_MISMATCH";
  const snapshot = order.addressSnapshot;
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot) || snapshot.paymentMethod !== "cod" || order._count.payments > 0) return "NOT_COD";
  const parcel = isSplitParcel(candidate);
  if (candidate.codRemittanceEntry && candidate.codRemittanceEntry.remittanceId !== record.id) return "ALREADY_RECONCILED";
  if (parcel ? !candidate._count.allocations || line.shipmentExpectedMinor === undefined : candidate._count.allocations > 0 || order._count.shipments !== 1) return "SPLIT_SHIPMENT";
  const deliveryEvent = candidate.events[0]?.occurredAt;
  const deliveredAt = parcel ? deliveryEvent : order.history[0]?.createdAt ?? deliveryEvent;
  const eligibleStatus = parcel ? parcelDeliveryStatuses.has(order.status) : deliveredStatuses.has(order.status);
  if (!deliveredAt || !eligibleStatus || !["DELIVERED", "RETURNED"].includes(candidate.status)) return "NOT_DELIVERED";
  if (dateInIndia(deliveredAt) > record.remittedDate.toISOString().slice(0, 10)) return "BEFORE_DELIVERY";
  if (order.currency !== "INR") return "CURRENCY_MISMATCH";
  if (line.shipmentExpectedMinor !== line.collectedMinor) return "AMOUNT_MISMATCH";
  return "MATCHED";
}

async function checkEntries(db: Db, record: RecordWithEntries): Promise<Check[]> {
  const entriesToCheck = record.entries.filter(entry => !entry.orderId).map(entry => entry.awb);
  const candidates = entriesToCheck.length ? await db.shipment.findMany({ where: { awb: { in: entriesToCheck } }, select: candidateSelect }) : [];
  // The in-memory lookup enforces exact AWB casing under case-insensitive MySQL collations.
  const byAwb = new Map(candidates.map(candidate => [candidate.awb, candidate]));
  const legacyIds = [...new Set(candidates.filter(candidate => isSplitParcel(candidate) && candidate.codExpectedMinor === null).map(candidate => candidate.order.id))];
  const legacyOrders = legacyIds.length ? await db.order.findMany({ where: { id: { in: legacyIds } }, select: legacyOrderSelect }) : [];
  const legacyAmounts = new Map(legacyOrders.flatMap(order => [...legacyCodParcelAmounts(order)]));
  return record.entries.map(entry => {
    const candidate = byAwb.get(entry.awb);
    const collectedMinor = Number(entry.collectedMinor);
    const shipment = entry.shipment ?? candidate;
    const split = shipment && isSplitParcel(shipment);
    const orderTotalMinor = (entry.order ?? candidate?.order)?.total.mul(100).toNumber();
    const allocated = candidate?.codExpectedMinor ?? (candidate && legacyAmounts.get(candidate.id));
    const expectedMinor = entry.shipmentId ? collectedMinor : split ? allocated === undefined ? undefined : Number(allocated) : orderTotalMinor;
    const line: CodRemittanceLine = {
      awb: entry.awb, collectedMinor, feeMinor: Number(entry.feeMinor),
      orderNumber: entry.order?.number ?? candidate?.order.number,
      orderTotalMinor, shipmentExpectedMinor: expectedMinor, scope: shipment ? split ? "PARCEL" : "ORDER" : undefined,
      match: "AWB_NOT_FOUND",
    };
    if (entry.orderId) line.match = "MATCHED";
    else if (candidate) line.match = checkMatch(record, candidate, line);
    const allocation = candidate && line.match === "MATCHED" ? { orderId: candidate.order.id, shipmentId: candidate.id } : undefined;
    return { id: entry.id, line, allocation };
  });
}

function detail(record: RecordWithEntries, checks: Check[]): CodRemittanceDetail {
  const collectedMinor = checks.reduce((sum, check) => sum + check.line.collectedMinor, 0);
  const feeMinor = checks.reduce((sum, check) => sum + check.line.feeMinor, 0);
  const expectedMinor = collectedMinor - feeMinor;
  const differenceMinor = Number(record.receivedMinor) - expectedMinor;
  return {
    ...summary(record, checks.length), collectedMinor, feeMinor, expectedMinor, differenceMinor,
    canReconcile: !record.reconciledAt && (!record.requiresBankMatch || Boolean(record.bankMatch || record.bankAllocation)) && differenceMinor === 0 && checks.length > 0 && checks.every(check => check.allocation),
    entries: checks.map(check => check.line),
  };
}

async function requireRemittance(db: Db, id: string) {
  const record = await db.codRemittance.findUnique({ where: { id }, include: detailInclude });
  if (!record) throw new AppError(404, "COD_REMITTANCE_NOT_FOUND", "COD remittance not found.");
  return record;
}

async function importStatement(db: PrismaClient, statement: Statement) {
  const key = courierKey(statement.courier);
  const entries = [...statement.entries].sort((left, right) => left.awb < right.awb ? -1 : left.awb > right.awb ? 1 : 0);
  const sourceHash = createHash("sha256").update(JSON.stringify({ ...statement, courier: key, entries })).digest("hex");
  try {
    await db.$transaction(async tx => {
      const record = await tx.codRemittance.create({ data: {
        courier: statement.courier, courierKey: key, reference: statement.reference, bankReference: statement.bankReference, sourceHash,
        remittedDate: new Date(`${statement.remittedDate}T00:00:00Z`), receivedMinor: BigInt(statement.receivedMinor),
        entries: { create: entries.map((entry, position) => ({ awb: entry.awb, position, collectedMinor: BigInt(entry.collectedMinor), feeMinor: BigInt(entry.feeMinor) })) },
      } });
      await tx.auditLog.create({ data: { action: "cod_remittance.feed_imported", resource: "cod_remittance", resourceId: record.id, after: { lineCount: entries.length } } });
    });
    return { imported: 1, replayed: 0, conflicts: 0 };
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
    const existing = await db.codRemittance.findUnique({ where: { courierKey_reference: { courierKey: key, reference: statement.reference } }, select: { sourceHash: true } });
    if (!existing) throw error;
    return existing.sourceHash === sourceHash ? { imported: 0, replayed: 1, conflicts: 0 } : { imported: 0, replayed: 0, conflicts: 1 };
  }
}

export function runCodRemittanceFeed(db: PrismaClient, inboxDir: string) {
  return runLocalFeedFiles(inboxDir, async contents => {
    const rejected = { imported: 0, replayed: 0, conflicts: 0, rejected: 1 };
    let input: unknown;
    try { input = JSON.parse(contents); }
    catch { return rejected; }
    const statement = statementSchema.safeParse(input);
    return statement.success ? importStatement(db, statement.data) : rejected;
  });
}

export async function listCodRemittances(db: PrismaClient, query: z.infer<typeof codRemittanceQuery>): Promise<CodRemittancePage> {
  const where = { reconciledAt: query.status === "REVIEW" ? null : query.status === "RECONCILED" ? { not: null } : undefined };
  const [records, total] = await db.$transaction([
    db.codRemittance.findMany({ where, orderBy: [{ remittedDate: "desc" }, { id: "desc" }], skip: (query.page - 1) * pageSize,
      take: pageSize, include: { bankMatch: bankEvidence, bankAllocation, _count: { select: { entries: true } } } }),
    db.codRemittance.count({ where }),
  ]);
  return { items: records.map(record => summary(record, record._count.entries)), total, page: query.page, pages: Math.max(1, Math.ceil(total / pageSize)) };
}

export async function getCodRemittance(db: Db, id: string) {
  const record = await requireRemittance(db, id);
  return detail(record, await checkEntries(db, record));
}

const remittanceConflict = () => new AppError(409, "COD_REMITTANCE_CONFLICT", "The COD matches changed. Recheck the remittance before continuing.");

export async function reconcileCodRemittance(db: PrismaClient, id: string, revision: number, actorId: string) {
  try {
    return await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM \`CodRemittance\` WHERE id = ${id} FOR UPDATE`;
      const record = await requireRemittance(tx, id);
      const current = await checkEntries(tx, record);
      const preview = detail(record, current);
      if (record.reconciledAt) return preview;
      if (record.revision !== revision) throw remittanceConflict();
      if (record.requiresBankMatch && !record.bankMatch && !record.bankAllocation) throw new AppError(409, "COD_BANK_MATCH_REQUIRED", "Match the independent bank transaction before reconciling this COD remittance.");
      if (!preview.canReconcile) throw new AppError(409, "COD_REMITTANCE_UNMATCHED", "Every shipment and amount must match before reconciliation.");

      const orderIds = current.flatMap(check => check.allocation ? [check.allocation.orderId] : []);
      const shipmentIds = current.flatMap(check => check.allocation ? [check.allocation.shipmentId] : []);
      await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id IN (${Prisma.join(orderIds)}) ORDER BY id FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM \`Shipment\` WHERE id IN (${Prisma.join(shipmentIds)}) ORDER BY id FOR UPDATE`;
      const confirmed = await checkEntries(tx, record);
      if (!detail(record, confirmed).canReconcile) throw remittanceConflict();
      for (const [index, check] of confirmed.entries()) {
        const locked = current[index]?.allocation;
        if (!check.allocation || check.allocation.orderId !== locked?.orderId || check.allocation.shipmentId !== locked.shipmentId) throw remittanceConflict();
        await tx.codRemittanceEntry.update({ where: { id: check.id }, data: check.allocation });
      }
      const reconciled = await tx.codRemittance.update({ where: { id }, data: { reconciledAt: new Date(), revision: { increment: 1 } } });
      await tx.auditLog.create({ data: { userId: actorId, action: "cod_remittance.reconciled", resource: "cod_remittance", resourceId: id,
        after: { revision: reconciled.revision, lineCount: confirmed.length } } });
      return detail({ ...record, reconciledAt: reconciled.reconciledAt, revision: reconciled.revision }, confirmed);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 15_000 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2002" || error.code === "P2034")) throw remittanceConflict();
    throw error;
  }
}
