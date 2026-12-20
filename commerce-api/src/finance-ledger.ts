import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { orderExportDates } from "./orders-export.js";
import { manualReimbursementSource, reimbursementRecords } from "./manual-reimbursements.js";

const kinds = ["TAX", "CAPTURE", "REFUND", "COD_REIMBURSEMENT", "GATEWAY_PAYOUT", "COD_PAYOUT"] as const;
export type FinanceKind = typeof kinds[number];
const limit = 5000;
const schema = z.object({ from: z.iso.date(), to: z.iso.date(), kind: z.enum(kinds).optional() }).strict();
function checkRange({ from, to }: z.infer<typeof schema>, ctx: z.RefinementCtx) {
  const days = (Date.parse(to) - Date.parse(from)) / 86400000;
  if (days < 0 || days > 92) ctx.addIssue({ code: "custom", path: ["to"], message: "Choose a date range of up to 93 days." });
}
export const financeLedgerQuery = schema.extend({ page: z.coerce.number().int().min(1).max(200).default(1) }).superRefine(checkRange);
export const financeLedgerExportQuery = schema.superRefine(checkRange);
type FinanceQuery = z.infer<typeof financeLedgerExportQuery>;
type LedgerRow = { id: string; kind: FinanceKind; date: string; orderNumber: string | null; orderId?: string; reference: string | null; status: string; amountMinor: string };
const minor = (amount: Prisma.Decimal) => amount.mul(100).toFixed(0);
const dateInIndia = (date: Date) => new Date(date.getTime() + 19_800_000).toISOString().slice(0, 10);
const bookedDate = (date: Date) => date.toISOString().slice(0, 10);
const intake = { take: limit + 1 };
const activeSale = { notIn: ["PENDING", "PAYMENT_PENDING", "FAILED", "CANCELLED"] } satisfies Prisma.OrderWhereInput["status"];
const csvText = (value: string) => `"${(/^[\s\uFEFF]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`;
function decimal(minorAmount: string) {
  const signed = BigInt(minorAmount);
  const value = (signed < 0n ? -signed : signed).toString().padStart(3, "0");
  return `${signed < 0n ? "-" : ""}${value.slice(0, -2)}.${value.slice(-2)}`;
}

async function financeRows(tx: Prisma.TransactionClient, query: FinanceQuery): Promise<LedgerRow[]> {
  const { from, until } = orderExportDates(query);
  const time = { gte: from, lt: until };
  const bankDate = { gte: new Date(query.from), lte: new Date(query.to) };
  const has = (kind: FinanceKind) => !query.kind || query.kind === kind;
  const [taxes, payments, refunds, reimbursements, settlements, remittances] = await Promise.all([
    has("TAX") ? tx.order.findMany({ ...intake, where: { currency: "INR", createdAt: time, status: activeSale },
      select: { id: true, number: true, tax: true, status: true, createdAt: true } }) : [],
    has("CAPTURE") ? tx.payment.findMany({ ...intake, where: { currency: "INR", status: { in: ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"] }, verifiedAt: time, gatewayTransactionId: { not: null } },
      select: { id: true, amount: true, status: true, verifiedAt: true, order: { select: { id: true, number: true } } } }) : [],
    has("REFUND") ? tx.refund.findMany({ ...intake, where: { payment: { currency: "INR" }, createdAt: time },
      select: { id: true, amount: true, status: true, createdAt: true, payment: { select: { order: { select: { id: true, number: true } } } } } }) : [],
    has("COD_REIMBURSEMENT") ? tx.orderHistory.findMany({ ...intake, where: { order: { currency: "INR" }, source: manualReimbursementSource, createdAt: time },
      select: { id: true, metadata: true, createdAt: true, order: { select: { id: true, number: true } } } }) : [],
    has("GATEWAY_PAYOUT") ? tx.paymentSettlement.findMany({ ...intake, where: { payoutDate: bankDate },
      select: { id: true, payoutDate: true, reference: true, bankMinor: true, reconciledAt: true, bankMatch: { select: { transactionId: true } } } }) : [],
    has("COD_PAYOUT") ? tx.codRemittance.findMany({ ...intake, where: { remittedDate: bankDate },
      select: { id: true, remittedDate: true, reference: true, receivedMinor: true, reconciledAt: true, bankMatch: { select: { transactionId: true } } } }) : [],
  ]);
  if ([taxes, payments, refunds, reimbursements, settlements, remittances].reduce((sum, group) => sum + group.length, 0) > limit)
    throw new AppError(422, "FINANCE_REPORT_LIMIT", "Too many finance records. Choose a narrower date or transaction type.");
  return [
    ...taxes.map(row => ({ id: row.id, kind: "TAX" as const, date: dateInIndia(row.createdAt), orderNumber: row.number, orderId: row.id, reference: null, status: row.status, amountMinor: minor(row.tax) })),
    ...payments.map(row => ({ id: row.id, kind: "CAPTURE" as const, date: dateInIndia(row.verifiedAt!), orderNumber: row.order.number, orderId: row.order.id, reference: null, status: "VERIFIED", amountMinor: minor(row.amount) })),
    ...refunds.map(row => ({ id: row.id, kind: "REFUND" as const, date: dateInIndia(row.createdAt), orderNumber: row.payment.order.number, orderId: row.payment.order.id, reference: null, status: row.status, amountMinor: minor(row.amount) })),
    ...reimbursements.flatMap(row => reimbursementRecords([row]).map(record => ({
      id: row.id, kind: "COD_REIMBURSEMENT" as const, date: dateInIndia(row.createdAt), orderNumber: row.order.number, orderId: row.order.id, reference: null, status: "RECORDED", amountMinor: String(Math.round(record.amount * 100)),
    }))),
    ...settlements.map(row => ({ id: row.id, kind: "GATEWAY_PAYOUT" as const, date: bookedDate(row.payoutDate), orderNumber: null, reference: row.reference, status: row.reconciledAt ? row.bankMatch ? "BANK_RECONCILED" : "RECONCILED" : "UNDER_REVIEW", amountMinor: String(row.bankMinor) })),
    ...remittances.map(row => ({ id: row.id, kind: "COD_PAYOUT" as const, date: bookedDate(row.remittedDate), orderNumber: null, reference: row.reference, status: row.reconciledAt ? row.bankMatch ? "BANK_RECONCILED" : "RECONCILED" : "UNDER_REVIEW", amountMinor: String(row.receivedMinor) })),
  ].sort((a, b) => b.date.localeCompare(a.date) || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
}

export async function financeLedger(db: PrismaClient, query: FinanceQuery, page: number, exportedBy?: string) {
  return db.$transaction(async tx => {
    const rows = await financeRows(tx, query);
    const totals: Record<string, string> = {};
    for (const row of rows) {
      const key = `${row.kind}:${row.status}`;
      totals[key] = String(BigInt(totals[key] ?? "0") + BigInt(row.amountMinor));
    }
    if (exportedBy) await tx.auditLog.create({ data: {
      userId: exportedBy, action: "payments.finance_ledger_exported", resource: "finance_ledger", after: { ...query, count: rows.length },
    } });
    const size = 25;
    return { ...query, rows: exportedBy ? rows : rows.slice((page - 1) * size, page * size), totals, count: rows.length, page, pages: Math.max(1, Math.ceil(rows.length / size)) };
  }, { isolationLevel: "RepeatableRead" });
}

export function financeLedgerCsv(rows: LedgerRow[]) {
  const data = rows.map(row => [row.date, row.kind, row.orderNumber ?? "", row.reference ?? "", row.status].map(csvText).concat(decimal(row.amountMinor)).join(","));
  return ["India activity date,Type,Order,Reference,State,Amount (INR)", ...data, ""].join("\r\n");
}
