import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { runLocalFeedFiles } from "./local-feed-files.js";
import { settlementMaxMoneyMinor, settlementReferencePattern } from "./payment-settlement-contract.js";

const indiaOffset = 19_800_000;
const day = 86_400_000;
export const bankPayoutSchema = z.object({
  reference: z.string().trim().regex(settlementReferencePattern),
  bookedDate: z.iso.date().refine(value => value >= "2000-01-01" && value <= new Date(Date.now() + indiaOffset).toISOString().slice(0, 10)),
  currency: z.literal("INR"),
  amountMinor: z.number().int().min(-settlementMaxMoneyMinor).max(settlementMaxMoneyMinor).refine(value => value !== 0),
}).strict();
const bankFile = z.object({ version: z.literal(1), transactions: z.array(bankPayoutSchema).min(1).max(200) }).strict()
  .refine(file => new Set(file.transactions.map(line => line.reference.toLowerCase())).size === file.transactions.length);
export type BankPayout = z.infer<typeof bankPayoutSchema>;
type Database = PrismaClient | Prisma.TransactionClient;
export const bankPayoutPageSchema = z.object({ page: z.coerce.number().int().min(1).max(10000).default(1),
  status: z.enum(["MATCHED", "REVIEW"]).optional(),
}).strict();

function decodeFile(text: string) {
  try {
    const value = bankFile.safeParse(JSON.parse(text));
    return value.success ? value.data.transactions : null;
  } catch { return null; }
}

type SourceSettlement = { id: string; reference: string; feedBankReference?: string | null; payoutDate: Date; bankMinor: bigint };
type Transaction = { id: string; reference: string; bookedDate: Date; amountMinor: bigint; currency: string };

export function bankMatchReason(transaction: Pick<Transaction, "reference" | "bookedDate" | "amountMinor" | "currency">, payout: Omit<SourceSettlement, "id">) {
  if (transaction.reference !== (payout.feedBankReference || payout.reference)) return "REFERENCE_MISMATCH" as const;
  if (transaction.amountMinor !== payout.bankMinor || transaction.currency !== "INR") return "AMOUNT_MISMATCH" as const;
  const difference = transaction.bookedDate.getTime() - payout.payoutDate.getTime();
  return difference < 0 || difference > day * 3 ? "DATE_MISMATCH" as const : "MATCHED" as const;
}

async function importTransaction(db: PrismaClient, row: BankPayout) {
  const data = { reference: row.reference, bookedDate: new Date(`${row.bookedDate}T00:00:00Z`), amountMinor: BigInt(row.amountMinor), currency: row.currency };
  return db.$transaction(async tx => {
    const written = await tx.bankFeedTransaction.createMany({ data, skipDuplicates: true });
    const record = await tx.bankFeedTransaction.findUniqueOrThrow({ where: { reference: row.reference } });
    if (written.count) return "imported" as const;
    return record.reference === data.reference && record.amountMinor === data.amountMinor && record.currency === data.currency && record.bookedDate.getTime() === data.bookedDate.getTime()
      ? "replayed" as const : "conflicts" as const;
  }, { isolationLevel: "ReadCommitted" });
}

const transactionSelection = { id: true, reference: true, bookedDate: true, amountMinor: true, currency: true } as const;
const payoutSelection = { id: true, reference: true, payoutDate: true, bankMinor: true, feedBankReference: true, bankMatch: { select: { transactionId: true } } } as const;
const codSelection = { id: true, reference: true, remittedDate: true, receivedMinor: true, bankReference: true, requiresBankMatch: true,
  bankMatch: { select: { transactionId: true } }, bankAllocation: { select: { transactionId: true } } } as const;
const serializeCod = (record: { id: string; reference: string; remittedDate: Date; receivedMinor: bigint; bankReference: string | null }) => ({
  id: record.id, reference: record.reference, payoutDate: record.remittedDate, bankMinor: record.receivedMinor, feedBankReference: record.bankReference,
});
const sameReference = (reference: string, candidate: SourceSettlement) => reference === (candidate.feedBankReference || candidate.reference);

type BankTarget = { kind: "GATEWAY" | "COD"; id: string };
export const emptyBankMatches = () => ({ matched: 0, matchedGateway: 0, matchedCod: 0 });

// Both sources contend for the same bank transaction and the same exact-reference
// namespace. Count potential targets before comparing amount and date.
const targetsFor = (references: string[]) => ({ OR: [
  { bankReference: { in: references } }, { bankReference: null, reference: { in: references } },
], requiresBankMatch: true });
const payoutsFor = (references: string[]) => ({ OR: [
  { feedBankReference: { in: references } }, { feedBankReference: null, reference: { in: references } },
] });

export async function matchBankPayouts(db: PrismaClient) {
  // Scan unmatched transactions via the unique statement reference so old
  // unmatched bank lines cannot crowd out a later matching payout.
  const candidates = await db.$queryRaw<Array<BankTarget & { transactionId: string }>>`
    WITH targets AS (
      SELECT b.id AS transactionId, b.bookedDate, b.currency, b.amountMinor, p.id, 'GATEWAY' AS kind,
        p.bankMinor AS expectedAmount, p.payoutDate AS expectedDate, m.transactionId AS linked
      FROM \`BankFeedTransaction\` b JOIN \`PaymentSettlement\` p
        ON (p.feedBankReference = b.reference OR (p.feedBankReference IS NULL AND p.reference = b.reference))
      LEFT JOIN \`BankPayoutMatch\` t ON t.transactionId = b.id
      LEFT JOIN \`ManualPaymentReceipt\` r ON r.transactionId = b.id
      LEFT JOIN \`AffiliatePayout\` f ON f.transactionId = b.id
      LEFT JOIN \`BankPayoutMatch\` m ON m.settlementId = p.id
      WHERE t.transactionId IS NULL AND r.transactionId IS NULL AND f.transactionId IS NULL AND BINARY COALESCE(p.feedBankReference, p.reference) = BINARY b.reference
      UNION ALL
      SELECT b.id, b.bookedDate, b.currency, b.amountMinor, c.id, 'COD', c.receivedMinor, c.remittedDate, COALESCE(m.transactionId, a.transactionId)
      FROM \`BankFeedTransaction\` b JOIN \`CodRemittance\` c
        ON (c.bankReference = b.reference OR (c.bankReference IS NULL AND c.reference = b.reference))
      LEFT JOIN \`BankPayoutMatch\` t ON t.transactionId = b.id
      LEFT JOIN \`ManualPaymentReceipt\` r ON r.transactionId = b.id
      LEFT JOIN \`AffiliatePayout\` f ON f.transactionId = b.id
      LEFT JOIN \`BankPayoutMatch\` m ON m.codRemittanceId = c.id
      LEFT JOIN \`CodBankAllocation\` a ON a.codRemittanceId = c.id
      WHERE t.transactionId IS NULL AND r.transactionId IS NULL AND f.transactionId IS NULL AND c.requiresBankMatch = TRUE
        AND BINARY COALESCE(c.bankReference, c.reference) = BINARY b.reference
    ), counted AS (
      SELECT *, COUNT(*) OVER (PARTITION BY transactionId) AS targetCount FROM targets
    )
    SELECT transactionId, id, kind FROM counted
    WHERE targetCount = 1 AND linked IS NULL AND currency = 'INR' AND amountMinor = expectedAmount
      AND bookedDate BETWEEN expectedDate AND DATE_ADD(expectedDate, INTERVAL 3 DAY)
    ORDER BY bookedDate, transactionId LIMIT 100`;
  const counts = emptyBankMatches();
  for (const candidate of candidates) {
    try {
      const saved = await db.$transaction(async tx => {
        const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM \`BankFeedTransaction\` WHERE id = ${candidate.transactionId} FOR UPDATE`;
        if (!rows.length) return false;
        const bank = await tx.bankFeedTransaction.findUniqueOrThrow({ where: { id: candidate.transactionId }, select: { ...transactionSelection, match: { select: { transactionId: true } }, manualReceipt: { select: { orderId: true } }, affiliatePayout: { select: { id: true } } } });
        if (bank.match || bank.manualReceipt || bank.affiliatePayout) return false;
        if (candidate.kind === "COD") await tx.$queryRaw`SELECT id FROM \`CodRemittance\` WHERE id = ${candidate.id} FOR UPDATE`;
        else await tx.$queryRaw`SELECT id FROM \`PaymentSettlement\` WHERE id = ${candidate.id} FOR UPDATE`;
        const [payouts, remittances] = await Promise.all([
          tx.paymentSettlement.findMany({ where: payoutsFor([bank.reference]), select: payoutSelection }),
          tx.codRemittance.findMany({ where: targetsFor([bank.reference]), select: codSelection }),
        ]);
        const exact = [
          ...payouts.map(row => ({ ...row, kind: "GATEWAY" })),
          ...remittances.map(row => ({ ...serializeCod(row), bankMatch: row.bankMatch ?? row.bankAllocation, kind: "COD" })),
        ].filter(row => sameReference(bank.reference, row));
        const target = exact[0];
        if (exact.length !== 1 || !target || target.id !== candidate.id || target.kind !== candidate.kind || target.bankMatch || bankMatchReason(bank, target) !== "MATCHED") return false;
        const cod = candidate.kind === "COD";
        await tx.bankPayoutMatch.create({ data: { transactionId: bank.id, ...(cod ? { codRemittanceId: target.id } : { settlementId: target.id }) } });
        const resource = cod ? "cod_remittance" : "payment_settlement";
        await tx.auditLog.create({ data: { action: `${resource}.bank_feed_matched`, resource, resourceId: target.id,
          after: { transactionId: bank.id } } });
        return true;
      }, { isolationLevel: "ReadCommitted" });
      if (saved) {
        counts.matched += 1;
        counts[candidate.kind === "COD" ? "matchedCod" : "matchedGateway"] += 1;
      }
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
    }
  }
  return counts;
}

export async function runBankPayoutFeed(db: PrismaClient, inboxDir: string, statementsCurrent = true) {
  const result = await runLocalFeedFiles(inboxDir, async text => {
    const transactions = decodeFile(text);
    const outcome = { imported: 0, replayed: 0, conflicts: 0 };
    if (!transactions) return { ...outcome, rejected: 1 };
    for (const record of transactions) outcome[await importTransaction(db, record)]++;
    return outcome;
  });
  return { ...result, ...(statementsCurrent ? await matchBankPayouts(db) : emptyBankMatches()) };
}

export async function listBankPayouts(db: Database, input: z.infer<typeof bankPayoutPageSchema>) {
  const limit = 25;
  const where = input.status === "MATCHED" ? { OR: [{ match: { isNot: null } }, { manualReceipt: { isNot: null } }, { affiliatePayout: { isNot: null } }] }
    : input.status === "REVIEW" ? { match: { is: null }, manualReceipt: { is: null }, affiliatePayout: { is: null } } : {};
  const [transactions, total] = await Promise.all([
    db.bankFeedTransaction.findMany({ where, select: { ...transactionSelection, match: { select: {
      settlement: { select: { id: true, provider: true, reference: true } }, codRemittance: { select: { id: true, courier: true, reference: true } },
      codAllocations: { select: { remittance: { select: { id: true, courier: true, reference: true } } }, orderBy: { codRemittanceId: "asc" } },
    } }, manualReceipt: { select: { order: { select: { number: true } } } }, affiliatePayout: { select: { id: true, campaignId: true } } },
      orderBy: [{ bookedDate: "desc" }, { id: "desc" }], skip: (input.page - 1) * limit, take: limit }),
    db.bankFeedTransaction.count({ where }),
  ]);
  const references = transactions.filter(transaction => !transaction.match && !transaction.manualReceipt && !transaction.affiliatePayout).map(transaction => transaction.reference);
  const [payouts, remittances] = references.length ? await Promise.all([
    db.paymentSettlement.findMany({ where: payoutsFor(references), select: payoutSelection }),
    db.codRemittance.findMany({ where: targetsFor(references), select: codSelection }),
  ]) : [[], []];
  const grouped = new Map<string, Array<SourceSettlement & { bankMatch: unknown }>>();
  for (const payout of [...payouts, ...remittances.map(row => ({ ...serializeCod(row), bankMatch: row.bankMatch ?? row.bankAllocation }))]) {
    const reference = payout.feedBankReference || payout.reference;
    const group = grouped.get(reference) || [];
    group.push(payout);
    grouped.set(reference, group);
  }
  return { page: input.page, pages: Math.max(1, Math.ceil(total / limit)), total, items: transactions.map(transaction => {
    const group = grouped.get(transaction.reference) || [];
    const candidate = group[0];
    const linked = Boolean(transaction.match || transaction.manualReceipt || transaction.affiliatePayout);
    const reason = transaction.affiliatePayout ? "AFFILIATE_PAYOUT" : transaction.manualReceipt ? "MANUAL_ORDER_RECEIPT" : transaction.match ? "MATCHED" : group.length > 1 ? "AMBIGUOUS_REFERENCE" : !candidate ? "PAYOUT_NOT_FOUND" : candidate.bankMatch ? "PAYOUT_ALREADY_MATCHED" : bankMatchReason(transaction, candidate);
    return { id: transaction.id, reference: transaction.reference, amountMinor: Number(transaction.amountMinor), bookedDate: transaction.bookedDate.toISOString().slice(0, 10),
      status: linked ? "MATCHED" : "REVIEW", reason: reason === "MATCHED" && !linked ? "AWAITING_SYNC" : reason,
      ...(transaction.manualReceipt ? { orderNumber: transaction.manualReceipt.order.number } : {}),
      ...(transaction.match?.settlement ? { payout: transaction.match.settlement } : {}),
      ...(transaction.match?.codRemittance && !transaction.match.codAllocations.length ? { remittance: transaction.match.codRemittance } : {}),
      ...(transaction.match?.codAllocations.length ? { groupedRemittances: transaction.match.codAllocations.map(row => row.remittance) } : {}),
      ...(transaction.affiliatePayout ? { affiliatePayout: transaction.affiliatePayout } : {}),
    };
  }) };
}

export function requireBankMatch(record: { importedFromFeed: boolean; bankMatch?: unknown }) {
  if (record.importedFromFeed && !record.bankMatch) throw new AppError(409, "SETTLEMENT_BANK_MATCH_REQUIRED", "Match the independent bank feed transaction before reconciling this imported payout.");
}

export const manualBankMatchInput = z.object({
  kind: z.enum(["GATEWAY", "COD"]), statementId: z.uuid(),
  reasonCode: z.enum(["REFERENCE_CHANGED_IN_BANK", "REFERENCE_TRUNCATED"]),
  confirmed: z.literal(true),
}).strict();

export async function manuallyMatchLocalPayout(db: PrismaClient, transactionId: string, input: z.infer<typeof manualBankMatchInput>, actorId: string) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`BankFeedTransaction\` WHERE id = ${transactionId} FOR UPDATE`;
    const bank = await tx.bankFeedTransaction.findUnique({ where: { id: transactionId }, select: { ...transactionSelection,
      match: { include: { _count: { select: { codAllocations: true } } } }, manualReceipt: { select: { orderId: true } }, affiliatePayout: { select: { id: true } } } });
    if (!bank) throw new AppError(404, "BANK_TRANSACTION_NOT_FOUND", "Bank record not found.");
    const targetKey = input.kind === "COD" ? { codRemittanceId: input.statementId } : { settlementId: input.statementId };
    if (bank.match?.codRemittanceId === input.statementId && input.kind === "COD" && !bank.match._count.codAllocations || bank.match?.settlementId === input.statementId && input.kind === "GATEWAY")
      return { linked: true, duplicate: true };
    if (bank.match || bank.manualReceipt || bank.affiliatePayout) throw new AppError(409, "BANK_TRANSACTION_ALLOCATED", "This bank record is already allocated.");

    if (input.kind === "COD") await tx.$queryRaw`SELECT id FROM \`CodRemittance\` WHERE id = ${input.statementId} FOR UPDATE`;
    else await tx.$queryRaw`SELECT id FROM \`PaymentSettlement\` WHERE id = ${input.statementId} FOR UPDATE`;
    const cod = input.kind === "COD" ? await tx.codRemittance.findUnique({ where: { id: input.statementId }, select: { ...codSelection, reconciledAt: true } }) : null;
    const gateway = input.kind === "GATEWAY" ? await tx.paymentSettlement.findUnique({ where: { id: input.statementId }, select: { ...payoutSelection, reconciledAt: true, importedFromFeed: true } }) : null;
    const target = cod?.requiresBankMatch && !cod.reconciledAt ? { ...serializeCod(cod), bankMatch: cod.bankMatch ?? cod.bankAllocation }
      : gateway?.importedFromFeed && !gateway.reconciledAt ? gateway : null;
    if (!target || target.bankMatch) throw new AppError(409, "BANK_MATCH_STATEMENT_UNAVAILABLE", "Choose an imported, unmatched statement under review.");
    const dateDifference = bank.bookedDate.getTime() - target.payoutDate.getTime();
    if (bank.currency !== "INR" || bank.amountMinor !== target.bankMinor || dateDifference < 0 || dateDifference > 3 * day)
      throw new AppError(422, "BANK_MATCH_AMOUNT_OR_DATE", "Match the exact INR amount and use a booking date within three days of the statement.");

    const [payouts, remittances, originalBank] = await Promise.all([
      tx.paymentSettlement.findMany({ where: payoutsFor([bank.reference]), select: payoutSelection }),
      tx.codRemittance.findMany({ where: targetsFor([bank.reference]), select: codSelection }),
      tx.bankFeedTransaction.findUnique({ where: { reference: target.feedBankReference || target.reference }, select: transactionSelection }),
    ]);
    if (payouts.some(row => sameReference(bank.reference, row)) || remittances.some(row => sameReference(bank.reference, serializeCod(row))) || originalBank)
      throw new AppError(409, "BANK_MATCH_EXACT_EVIDENCE", "Resolve the exact-reference bank or statement record before matching an alternate reference.");
    await tx.bankPayoutMatch.create({ data: { transactionId, ...targetKey } });
    const resource = input.kind === "COD" ? "cod_remittance" : "payment_settlement";
    await tx.auditLog.create({ data: { userId: actorId, action: `${resource}.bank_match_reviewed`, resource, resourceId: input.statementId,
      after: { transactionId, reasonCode: input.reasonCode },
    } });
    return { linked: true, duplicate: false };
  }, { isolationLevel: "ReadCommitted" });
}
