import type express from "express";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { getCodRemittance } from "./cod-remittance.js";
import { AppError } from "./errors.js";
import { localPaymentsAllowed } from "./manual-bank-payment.js";
import { settlementReferencePattern } from "./payment-settlement-contract.js";
import { authorize } from "./security.js";
import { validate } from "./validate.js";

const base = "/api/v1/admin/payments/cod-bank-groups";
const maximum = 20;
const dayMs = 86_400_000;
const groupLookup = z.object({ reference: z.string().trim().regex(settlementReferencePattern) }).strict();
const groupInput = groupLookup.extend({ remittances: z.array(z.object({ id: z.uuid(), revision: z.number().int().nonnegative() }).strict()).min(2).max(maximum),
  confirmed: z.literal(true) }).strict().refine(input => new Set(input.remittances.map(row => row.id)).size === input.remittances.length);
type Db = Prisma.TransactionClient;
const bankPick = { id: true, reference: true, bookedDate: true, currency: true, amountMinor: true,
  match: { select: { transactionId: true, matchedAt: true, codAllocations: { select: { codRemittanceId: true, amountMinor: true }, orderBy: { codRemittanceId: "asc" as const } } } },
  manualReceipt: { select: { orderId: true } }, affiliatePayout: { select: { id: true } } } as const;
const codPick = { id: true, reference: true, bankReference: true, courier: true, courierKey: true, receivedMinor: true, remittedDate: true, revision: true,
  reconciledAt: true, bankMatch: { select: { transactionId: true } }, bankAllocation: { select: { transactionId: true } } } as const;
const invalidGroup = (code: string, message: string) => new AppError(409, code, message);
const ymd = (date: Date) => date.toISOString().slice(0, 10);
type Bank = Prisma.BankFeedTransactionGetPayload<{ select: typeof bankPick }>;
type Cod = Prisma.CodRemittanceGetPayload<{ select: typeof codPick }>;

async function lookupBank(db: Db, reference: string) {
  const bank = await db.bankFeedTransaction.findUnique({ where: { reference }, select: bankPick });
  if (!bank || bank.reference !== reference) throw new AppError(404, "COD_BANK_CREDIT_NOT_FOUND", "Import the exact bank deposit reference before grouping COD statements.");
  return bank;
}
function groupDto(bank: Bank, rows: Cod[], amountIsMatched: boolean) {
  const allocated = rows.reduce((sum, row) => sum + row.receivedMinor, 0n);
  return { reference: bank.reference, bookedDate: ymd(bank.bookedDate), amountMinor: bank.amountMinor.toString(),
    allocatedMinor: allocated.toString(), differenceMinor: (bank.amountMinor - allocated).toString(), matched: amountIsMatched,
    statements: rows.map(row => ({ id: row.id, reference: row.reference, courier: row.courier, remittedDate: ymd(row.remittedDate), amountMinor: row.receivedMinor.toString(), revision: row.revision })) };
}
async function findGroupRows(db: Db, bank: Bank) {
  const linkedIds = bank.match?.codAllocations.map(row => row.codRemittanceId) ?? [];
  if (linkedIds.length) return db.codRemittance.findMany({ where: { id: { in: linkedIds } }, select: codPick, orderBy: { id: "asc" } });
  if (bank.match || bank.manualReceipt || bank.affiliatePayout) throw invalidGroup("COD_BANK_CREDIT_USED", "This deposit is already allocated to another payment or statement.");
  const rows = await db.codRemittance.findMany({ where: { requiresBankMatch: true, bankReference: bank.reference }, select: codPick, take: maximum + 1, orderBy: { id: "asc" } });
  return rows.filter(row => row.bankReference === bank.reference);
}
function assertGroupBank(bank: Bank, rows: Cod[]) {
  if (rows.length < 2 || rows.length > maximum) throw invalidGroup("COD_GROUP_SIZE", "Use 2 to 20 courier statements that explicitly share the bank reference.");
  if (new Set(rows.map(row => row.courierKey)).size !== 1) throw invalidGroup("COD_GROUP_COURIER_MISMATCH", "Grouped statements must belong to one courier.");
  if (bank.currency !== "INR" || bank.amountMinor <= 0n || rows.some(row => row.receivedMinor <= 0n || bank.bookedDate < row.remittedDate ||
    bank.bookedDate.getTime() - row.remittedDate.getTime() > 3 * dayMs))
    throw invalidGroup("COD_GROUP_DATE_CURRENCY", "Use a positive INR deposit booked within three days of every statement.");
}
export async function previewCodGroup(db: PrismaClient, reference: string) {
  const bank = await lookupBank(db, reference);
  const rows = await findGroupRows(db, bank);
  assertGroupBank(bank, rows);
  return groupDto(bank, rows, Boolean(bank.match));
}
export function matchCodGroup(db: PrismaClient, input: z.infer<typeof groupInput>, actorId: string) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`BankFeedTransaction\` WHERE reference = ${input.reference} FOR UPDATE`;
    const bank = await lookupBank(tx, input.reference);
    const before = await findGroupRows(tx, bank);
    assertGroupBank(bank, before);
    const revisions = new Map(input.remittances.map(row => [row.id, row.revision]));
    const ids = before.map(row => row.id);
    if (ids.length !== revisions.size || ids.some(id => !revisions.has(id))) throw invalidGroup("COD_GROUP_CHANGED", "Review the current group before matching the bank deposit.");
    if (bank.match) return groupDto(bank, before, true);
    await tx.$queryRaw`SELECT id FROM \`CodRemittance\` WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
    // Locking cannot protect unimported statement rows. A late matching reference remains a separate, visibly unmatched statement.
    const after = await findGroupRows(tx, bank);
    assertGroupBank(bank, after);
    if (after.length !== revisions.size || after.some(row => revisions.get(row.id) !== row.revision || row.reconciledAt || row.bankMatch || row.bankAllocation))
      throw invalidGroup("COD_GROUP_CHANGED", "Refresh and review every unallocated statement before matching.");
    const gateway = await tx.paymentSettlement.findMany({ where: { OR: [{ feedBankReference: bank.reference }, { feedBankReference: null, reference: bank.reference }] }, select: { reference: true, feedBankReference: true } });
    if (gateway.some(row => (row.feedBankReference ?? row.reference) === bank.reference))
      throw invalidGroup("COD_GROUP_GATEWAY_COLLISION", "The reference also identifies a gateway payout. Resolve the conflicting statements before matching.");
    if (after.reduce((sum, row) => sum + row.receivedMinor, 0n) !== bank.amountMinor)
      throw invalidGroup("COD_GROUP_AMOUNT_MISMATCH", "The deposit must equal the sum of the courier statement amounts.");
    // Each statement must still match delivered shipments and total collections less fees.
    const details = await Promise.all(after.map(row => getCodRemittance(tx, row.id)));
    const awbs = details.flatMap(row => row.entries.map(entry => entry.awb.toLowerCase()));
    if (details.some(row => row.differenceMinor !== 0 || !row.entries.length || row.entries.some(entry => entry.match !== "MATCHED")) || new Set(awbs).size !== awbs.length)
      throw invalidGroup("COD_GROUP_SHIPMENTS_UNMATCHED", "Verify every unique shipment, collection amount and courier fee before matching this group.");
    // A COD anchor preserves the bank match table's exactly-one-target constraint.
    await tx.bankPayoutMatch.create({ data: { transactionId: bank.id, codRemittanceId: after[0]!.id,
      codAllocations: { createMany: { data: after.map(row => ({ codRemittanceId: row.id, amountMinor: row.receivedMinor })) } } } });
    await tx.codRemittance.updateMany({ where: { id: { in: ids } }, data: { revision: { increment: 1 } } });
    await tx.auditLog.create({ data: { userId: actorId, resource: "bank_payout", resourceId: bank.id, action: "cod_remittance.group_bank_matched",
      after: { statementIds: ids, allocatedMinor: bank.amountMinor.toString() } } });
    const matched = await lookupBank(tx, bank.reference);
    return groupDto(matched, await findGroupRows(tx, matched), true);
  }, { isolationLevel: "ReadCommitted", timeout: 15_000 });
}

type RouteSettings = { db?: PrismaClient; environment: string; databaseUrl: string; auth: express.RequestHandler;
  limiter: (limit: number, duration: number) => express.RequestHandler };
export function registerGroupedCodRoutes(app: express.Express, { db, environment, databaseUrl, auth, limiter }: RouteSettings) {
  const local: express.RequestHandler = (request, response, next) => {
    response.set("Cache-Control", "private, no-store");
    const hosts = ["localhost", "127.0.0.1", "[::1]", "::1"];
    const peers = ["127.0.0.1", "::ffff:127.0.0.1", "::1"];
    if (!db || !localPaymentsAllowed(environment, databaseUrl) || !hosts.includes(request.hostname) || !peers.includes(request.socket.remoteAddress || "") || request.get("Sec-Fetch-Site") === "cross-site")
      throw new AppError(404, "COD_GROUP_UNAVAILABLE", "Grouped COD reconciliation is available locally.");
    next();
  };
  app.get(base, local, auth, authorize("payments:read"), limiter(30, 60_000), validate(groupLookup, "query"), async (request, response) =>
    response.json({ success: true, data: await previewCodGroup(db!, groupLookup.parse(request.query).reference) }));
  app.post(base, local, auth, authorize("payments:read", "settlements:update"), limiter(12, 60_000), validate(groupInput), async (request, response) =>
    response.json({ success: true, data: await matchCodGroup(db!, request.body, request.principal!.sub) }));
}
