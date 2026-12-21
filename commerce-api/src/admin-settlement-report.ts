import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { settlementProviders } from "./payment-settlement-contract.js";
import { settlementReportBankStatuses, settlementReportKinds, settlementReportMoney, settlementReportStatuses, type SettlementReport, type SettlementReportKind, type SettlementReportRow, type SettlementReportTotals } from "./settlement-report-contract.js";

const reportLimit = 5_000;
const pageSize = 25;
const dayMs = 86_400_000;
const filters = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  kind: z.enum(["GATEWAY", "COD"]).optional(),
  status: z.enum(["REVIEW", "RECONCILED"]).optional(),
}).strict();
function validateDates(query: z.infer<typeof filters>, context: z.RefinementCtx) {
  const days = (Date.parse(query.to) - Date.parse(query.from)) / dayMs + 1;
  if (days < 1 || days > 93) context.addIssue({ code: "custom", path: ["to"], message: "Choose an inclusive date range of up to 93 days" });
}

export const settlementReportQuery = filters.extend({ page: z.coerce.number().int().min(1).max(Math.ceil(reportLimit / pageSize)).default(1) }).superRefine(validateDates);
export const settlementReportExportQuery = filters.superRefine(validateDates);
export type SettlementReportQuery = z.infer<typeof settlementReportQuery>;
export type SettlementReportExportQuery = z.infer<typeof settlementReportExportQuery>;

const bankSelect = { select: { transaction: { select: { reference: true, amountMinor: true, bookedDate: true } } } } as const;
type BankEvidence = { transaction: { reference: string; amountMinor: bigint; bookedDate: Date } };
type Statement = {
  id: string;
  kind: SettlementReportKind;
  source: string;
  reference: string;
  date: Date;
  reconciledAt: Date | null;
  requiresBank: boolean;
  expectedBankReference: string | null;
  bankMatch: BankEvidence | null;
  gross: bigint;
  refund: bigint;
  fees: bigint;
  reported: bigint;
};
const isoDate = (value: Date) => value.toISOString().slice(0, 10);

async function readStatements(tx: Prisma.TransactionClient, query: SettlementReportExportQuery): Promise<Statement[]> {
  // These fields are stored as calendar dates, independent from order timestamps.
  const dateFilter = { gte: new Date(query.from), lte: new Date(query.to) };
  const reconciledAt = query.status === "RECONCILED" ? { not: null } : query.status === "REVIEW" ? null : undefined;
  const take = reportLimit + 1;
  const [gateway, cod] = await Promise.all([
    query.kind === "COD" ? [] : tx.paymentSettlement.findMany({
      where: { payoutDate: dateFilter, reconciledAt }, take, orderBy: [{ payoutDate: "desc" }, { id: "desc" }],
      select: { id: true, provider: true, reference: true, payoutDate: true, bankMinor: true, feeMinor: true,
        importedFromFeed: true, feedBankReference: true, reconciledAt: true, bankMatch: bankSelect },
    }),
    query.kind === "GATEWAY" ? [] : tx.codRemittance.findMany({
      where: { remittedDate: dateFilter, reconciledAt }, take, orderBy: [{ remittedDate: "desc" }, { id: "desc" }],
      select: { id: true, courier: true, reference: true, remittedDate: true, receivedMinor: true,
        requiresBankMatch: true, bankReference: true, reconciledAt: true, bankMatch: bankSelect,
        bankAllocation: { select: { amountMinor: true, group: bankSelect } } },
    }),
  ]);
  if (gateway.length + cod.length > reportLimit) {
    throw new AppError(422, "SETTLEMENT_REPORT_LIMIT", "More than 5,000 statements match. Refine the dates, type or status.");
  }

  const [gatewayAmounts, codAmounts] = await Promise.all([
    gateway.length ? tx.paymentSettlementEntry.groupBy({
      by: ["settlementId", "kind"], where: { settlementId: { in: gateway.map(row => row.id) }, kind: { in: ["CAPTURE", "REFUND"] } },
      _sum: { amountMinor: true },
    }) : [],
    cod.length ? tx.codRemittanceEntry.groupBy({
      by: ["remittanceId"], where: { remittanceId: { in: cod.map(row => row.id) } },
      _sum: { collectedMinor: true, feeMinor: true },
    }) : [],
  ]);
  const gatewayByIdAndKind = new Map(gatewayAmounts.map(row => [`${row.settlementId}:${row.kind}`, row._sum.amountMinor ?? 0n]));
  const codById = new Map(codAmounts.map(row => [row.remittanceId, row._sum]));
  return [
    ...gateway.map((row): Statement => ({
      id: row.id, kind: "GATEWAY", source: settlementProviders[row.provider as keyof typeof settlementProviders] ?? row.provider,
      reference: row.reference, date: row.payoutDate, reconciledAt: row.reconciledAt, bankMatch: row.bankMatch,
      requiresBank: row.importedFromFeed, expectedBankReference: row.importedFromFeed ? row.feedBankReference ?? row.reference : null,
      gross: gatewayByIdAndKind.get(`${row.id}:CAPTURE`) ?? 0n, refund: gatewayByIdAndKind.get(`${row.id}:REFUND`) ?? 0n,
      fees: row.feeMinor, reported: row.bankMinor,
    })),
    ...cod.map((row): Statement => {
      const sums = codById.get(row.id);
      return { id: row.id, kind: "COD", source: row.courier, reference: row.reference, date: row.remittedDate, reconciledAt: row.reconciledAt,
        bankMatch: row.bankAllocation ? { transaction: { ...row.bankAllocation.group.transaction, amountMinor: row.bankAllocation.amountMinor } } : row.bankMatch,
        requiresBank: row.requiresBankMatch, expectedBankReference: row.bankReference ?? (row.requiresBankMatch ? row.reference : null),
        gross: sums?.collectedMinor ?? 0n, refund: 0n, fees: sums?.feeMinor ?? 0n, reported: row.receivedMinor,
      };
    }),
  ].sort((left, right) => right.date.getTime() - left.date.getTime() || left.kind.localeCompare(right.kind) || right.id.localeCompare(left.id));
}

function emptyTotals() {
  return { count: 0, reconciledCount: 0, reviewCount: 0, matchedCount: 0, awaitingBankCount: 0, manualCount: 0, discrepancyCount: 0,
    grossMinor: 0n, refundsMinor: 0n, feesMinor: 0n, expectedMinor: 0n, reportedMinor: 0n, bankConfirmedMinor: 0n,
    reconciledMinor: 0n, reviewMinor: 0n, excessMinor: 0n, shortfallMinor: 0n,
  };
}

function stringifyTotals(totals: ReturnType<typeof emptyTotals>): SettlementReportTotals {
  return { ...totals, grossMinor: String(totals.grossMinor), refundsMinor: String(totals.refundsMinor), feesMinor: String(totals.feesMinor),
    expectedMinor: String(totals.expectedMinor), reportedMinor: String(totals.reportedMinor), bankConfirmedMinor: String(totals.bankConfirmedMinor),
    reconciledMinor: String(totals.reconciledMinor), reviewMinor: String(totals.reviewMinor), excessMinor: String(totals.excessMinor), shortfallMinor: String(totals.shortfallMinor),
  };
}

function buildReport(statements: Statement[], query: SettlementReportExportQuery, page: number): SettlementReport {
  const totals = { GATEWAY: emptyTotals(), COD: emptyTotals() };
  const rows = statements.map((statement): SettlementReportRow => {
    const total = totals[statement.kind];
    const expected = statement.gross - statement.refund - statement.fees;
    const difference = statement.reported - expected;
    const bank = statement.bankMatch?.transaction;
    total.count++;
    total.grossMinor += statement.gross;
    total.refundsMinor += statement.refund;
    total.feesMinor += statement.fees;
    total.expectedMinor += expected;
    total.reportedMinor += statement.reported;
    total.bankConfirmedMinor += bank?.amountMinor ?? 0n;
    if (statement.reconciledAt) {
      total.reconciledCount++;
      total.reconciledMinor += statement.reported;
    } else {
      total.reviewCount++;
      total.reviewMinor += statement.reported;
    }
    if (bank) total.matchedCount++;
    else if (statement.requiresBank) total.awaitingBankCount++;
    else total.manualCount++;
    if (difference !== 0n) {
      total.discrepancyCount++;
      if (difference > 0n) total.excessMinor += difference;
      else total.shortfallMinor -= difference;
    }
    return { id: statement.id, kind: statement.kind, source: statement.source, reference: statement.reference, date: isoDate(statement.date),
      status: statement.reconciledAt ? "RECONCILED" : "REVIEW", bankStatus: bank ? "MATCHED" : statement.requiresBank ? "AWAITING" : "MANUAL",
      bankReference: bank?.reference ?? statement.expectedBankReference, bookedDate: bank ? isoDate(bank.bookedDate) : null,
      bankConfirmedMinor: bank ? String(bank.amountMinor) : null, grossMinor: String(statement.gross), refundMinor: String(statement.refund),
      feesMinor: String(statement.fees), expectedMinor: String(expected), reportedMinor: String(statement.reported), differenceMinor: String(difference),
    };
  });
  return { from: query.from, to: query.to, currency: "INR", totals: { GATEWAY: stringifyTotals(totals.GATEWAY), COD: stringifyTotals(totals.COD) },
    rows, page, pageSize, pages: Math.max(1, Math.ceil(rows.length / pageSize)), total: rows.length,
  };
}

export function readAdminSettlementReport(db: PrismaClient, query: SettlementReportQuery) {
  return db.$transaction(async tx => {
    const report = buildReport(await readStatements(tx, query), query, query.page);
    const start = (query.page - 1) * pageSize;
    return { ...report, rows: report.rows.slice(start, start + pageSize) };
  }, { isolationLevel: "RepeatableRead" });
}

export function exportAdminSettlementReport(db: PrismaClient, query: SettlementReportExportQuery, actorId: string) {
  return db.$transaction(async tx => {
    const report = buildReport(await readStatements(tx, query), query, 1);
    await tx.auditLog.create({ data: { userId: actorId, action: "settlements.report_exported", resource: "settlement_report", after: { ...query, count: report.total } } });
    return report;
  }, { isolationLevel: "RepeatableRead" });
}

export async function settlementSnapshotData(tx: Prisma.TransactionClient, query: SettlementReportExportQuery) {
  return buildReport(await readStatements(tx, query), query, 1);
}

function csvText(value: string) {
  const safe = /^[\s\uFEFF]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function settlementReportCsv(report: SettlementReport) {
  const header = "Type,Provider or courier,Statement reference,Statement date,Review status,Bank evidence,Bank reference,Bank booked date,Gross (INR),Refunds (INR),Fees (INR),Expected net (INR),Reported net (INR),Bank confirmed (INR),Reported difference (INR)";
  return [header, ...report.rows.map(row => [
    ...[settlementReportKinds[row.kind], row.source, row.reference, row.date, settlementReportStatuses[row.status], settlementReportBankStatuses[row.bankStatus], row.bankReference ?? "", row.bookedDate ?? ""].map(csvText),
    ...[row.grossMinor, row.refundMinor, row.feesMinor, row.expectedMinor, row.reportedMinor, row.bankConfirmedMinor, row.differenceMinor].map(value => value === null ? "" : settlementReportMoney(value)),
  ].join(",")), ""].join("\r\n");
}
