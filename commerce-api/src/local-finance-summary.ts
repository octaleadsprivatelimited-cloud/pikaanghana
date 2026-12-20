import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { orderExportDates } from "./orders-export.js";
import { capturedPaymentReference, indiaCalendarDate, moneyMinor } from "./store-performance.js";
import { merchantExpenseExport, readMerchantExpenseReport } from "./carrier-expenses.js";
import { readCommerceAnalysis } from "./commerce-analysis.js";
import { manualReimbursementSource, reimbursementRecords } from "./manual-reimbursements.js";
import { notificationObject } from "./email-template-safety.js";
import { readAdminSettlementReport } from "./admin-settlement-report.js";

export const financeRange = merchantExpenseExport;
export const expenseInput = z.object({
  date: z.iso.date().refine(date => date <= indiaCalendarDate(new Date()), "Choose today or a past India date."),
  category: z.enum(["RENT", "PAYROLL", "MARKETING", "SOFTWARE", "UTILITIES", "OTHER"]),
  reference: z.string().trim().toUpperCase().min(3).max(100).regex(/^[A-Z0-9][A-Z0-9 ._/-]+$/),
  amountMinor: z.number().int().positive().max(100_000_000_00), description: z.string().trim().min(3).max(160),
}).strict();
export const expenseId = z.object({ id: z.string().uuid() });
export const expenseVoid = z.object({ revision: z.literal(0), reason: z.string().trim().min(5).max(250) }).strict();
const dateText = (date: Date) => date.toISOString().slice(0, 10);
const entry = { id: true, incurredDate: true, category: true, reference: true, description: true, amountMinor: true, revision: true, voidedAt: true } as const;
type Expense = Prisma.OperatingExpenseGetPayload<{ select: typeof entry }>;
const showExpense = (value: Expense) => ({ ...value, amountMinor: String(value.amountMinor), incurredDate: dateText(value.incurredDate) });

export async function recordOperatingExpense(db: PrismaClient, actor: string, input: z.infer<typeof expenseInput>) {
  try {
    return await db.$transaction(async tx => {
      const current = await tx.operatingExpense.findUnique({ where: { reference: input.reference }, select: entry });
      if (current) {
        if (current.category === input.category && current.description === input.description &&
          Number(current.amountMinor) === input.amountMinor && dateText(current.incurredDate) === input.date && !current.voidedAt) return showExpense(current);
        throw new AppError(409, "EXPENSE_REFERENCE_EXISTS", "This expense reference is already recorded.");
      }
      const row = await tx.operatingExpense.create({ select: entry, data: { category: input.category, description: input.description, amountMinor: BigInt(input.amountMinor), reference: input.reference, incurredDate: new Date(input.date) } });
      await tx.auditLog.create({ data: { userId: actor, action: "finance.operating_expense_recorded", resource: "operating_expense", resourceId: row.id,
        after: { date: input.date, category: input.category, amountMinor: String(input.amountMinor) } } });
      return showExpense(row);
    }, { isolationLevel: "ReadCommitted" });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const current = await db.operatingExpense.findUnique({ where: { reference: input.reference }, select: entry });
      if (current && current.category === input.category && current.description === input.description &&
        Number(current.amountMinor) === input.amountMinor && dateText(current.incurredDate) === input.date && !current.voidedAt) return showExpense(current);
      throw new AppError(409, "EXPENSE_REFERENCE_EXISTS", "This expense reference is already recorded.");
    }
    throw error;
  }
}
export async function voidOperatingExpense(db: PrismaClient, actor: string, id: string, input: z.infer<typeof expenseVoid>) {
  return db.$transaction(async tx => {
    const changed = await tx.operatingExpense.updateMany({ where: { id, revision: input.revision, voidedAt: null }, data: { voidedAt: new Date(), revision: { increment: 1 } } });
    if (!changed.count) throw new AppError(409, "EXPENSE_CHANGED", "This expense is already reversed or unavailable.");
    await tx.auditLog.create({ data: { userId: actor, action: "finance.operating_expense_reversed", resource: "operating_expense", resourceId: id, after: { reason: input.reason } } });
    return { reversed: true };
  });
}
const gstKeys = ["cgst", "sgst", "utgst", "igst"] as const;
const nonNegative = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : 0n;
const sum = (values: bigint[]) => values.reduce((total, value) => total + value, 0n);
const limit = 5000;
export async function readLocalFinanceSummary(db: PrismaClient, range: z.infer<typeof financeRange>) {
  const { from, until } = orderExportDates(range);
  if (!from || !until) throw new AppError(422, "FINANCE_DATES_REQUIRED", "Choose a start and end date.");
  const span = { gte: from, lt: until };
  const [analysis, costs, expenses, refunds, codHistory, fiscalRows, credits, settlements] = await Promise.all([
    readCommerceAnalysis(db, { ...range, group: "DAY" }),
    readMerchantExpenseReport(db, range, 1),
    db.operatingExpense.findMany({ where: { incurredDate: { gte: new Date(range.from), lte: new Date(range.to) } }, select: entry, orderBy: [{ incurredDate: "desc" }, { id: "desc" }], take: limit + 1 }),
    db.refund.findMany({ where: { status: "SUCCEEDED", OR: [{ completedAt: span }, { completedAt: null, createdAt: span }], payment: { currency: "INR" } },
      select: { amount: true, payment: { select: { verifiedAt: true, gatewayTransactionId: true, externalId: true, provider: true, orderId: true } } }, take: limit + 1 }),
    db.orderHistory.findMany({ where: { source: manualReimbursementSource, createdAt: span }, select: { source: true, metadata: true }, take: limit + 1 }),
    db.order.findMany({ where: { currency: "INR", addressSnapshot: { path: "$.invoiceIdentity.issuedAt", string_starts_with: "" },
      AND: [{ addressSnapshot: { path: "$.invoiceIdentity.issuedAt", gte: from.toISOString() } }, { addressSnapshot: { path: "$.invoiceIdentity.issuedAt", lt: until.toISOString() } }] },
      select: { addressSnapshot: true }, take: limit + 1 }),
    db.setting.findMany({ where: { key: { startsWith: "gst-credit:" },
      AND: [{ value: { path: "$.issuedAt", gte: from.toISOString() } }, { value: { path: "$.issuedAt", lt: until.toISOString() } }] }, select: { value: true }, take: limit + 1 }),
    readAdminSettlementReport(db, { ...range, page: 1 }),
  ]);
  if ([expenses, refunds, codHistory, fiscalRows, credits].some(rows => rows.length > limit))
    throw new AppError(422, "FINANCE_RANGE_TOO_LARGE", "Reduce the date range to export at most 5,000 records of each type.");
  const expenseTotal = sum(expenses.filter(row => !row.voidedAt).map(row => row.amountMinor));
  const shippingExpenses = sum(Object.values(costs.totals).map(value => BigInt(value ?? 0)));
  const confirmedRefunds = refunds.filter(row => capturedPaymentReference(row.payment.orderId, row.payment));
  const refundTotal = sum(confirmedRefunds.map(row => moneyMinor(row.amount))) +
    sum(reimbursementRecords(codHistory).filter(row => row.currency === "INR").map(row => BigInt(Math.round(row.amount * 100))));
  const taxes = Object.fromEntries(gstKeys.map(key => {
    const invoiced = sum(fiscalRows.map(row => nonNegative(notificationObject(notificationObject(row.addressSnapshot).gst)[key])));
    const credit = sum(credits.map(row => nonNegative(notificationObject(row.value)[key])));
    return [key, { invoiced: String(invoiced), credit: String(credit), liability: String(invoiced - credit) }];
  }));
  const recordedCost = analysis.current.costMinor;
  const taxCohortReview = BigInt(analysis.current.refundMinor) > 0n && BigInt(analysis.current.taxMinor) > 0n;
  const commerceContribution = recordedCost === null ? null :
    BigInt(analysis.current.revenueMinor) - BigInt(analysis.current.taxMinor) - BigInt(recordedCost);
  const reconciliation = Object.entries(settlements.totals).map(([method, row]) => ({
    method, capturedMinor: row.grossMinor, refundedMinor: row.refundsMinor, feesMinor: row.feesMinor,
    expectedMinor: row.expectedMinor, postedMinor: row.reportedMinor, bankConfirmedMinor: row.bankConfirmedMinor,
    waitingOnBank: row.awaitingBankCount, discrepancies: row.discrepancyCount,
  }));
  return { ...range, revenueMinor: analysis.current.revenueMinor, costMinor: analysis.current.costMinor,
    grossProfitMinor: analysis.current.grossProfitMinor, netSalesMinor: analysis.current.netSalesMinor,
    ordersNeedingReview: analysis.current.evidenceReview, missingCostUnits: analysis.current.missingCostUnits,
    expenses: expenses.slice(0, 100).map(showExpense), expenseCount: expenses.length, operatingMinor: String(expenseTotal),
    shippingAndFeesMinor: String(shippingExpenses), freightUnknown: costs.shipmentsWithoutCost, feesPending: costs.needsReview,
    operatingResultMinor: commerceContribution === null || costs.shipmentsWithoutCost || costs.needsReview || analysis.current.evidenceReview || taxCohortReview
      ? null : String(commerceContribution - shippingExpenses - expenseTotal),
    refundsMinor: String(refundTotal), unverifiedRefunds: refunds.length - confirmedRefunds.length,
    invoiceCount: fiscalRows.length, creditNoteCount: credits.length, taxCohortReview, taxes, reconciliation };
}
export function localFinanceCsv(report: Awaited<ReturnType<typeof readLocalFinanceSummary>>) {
  const rows = [
    ["Net merchandise sales", report.netSalesMinor], ["Realized receipts", report.revenueMinor], ["Cost of goods sold", report.costMinor],
    ["Merchandise gross profit", report.grossProfitMinor], ["Shipping and reconciled fees", report.shippingAndFeesMinor],
    ["Operating expenses", report.operatingMinor], ["Recorded operating result", report.operatingResultMinor], ["Confirmed refunds", report.refundsMinor],
    ...Object.entries(report.taxes).flatMap(([key, value]) => [[key.toUpperCase() + " invoiced", value.invoiced], [key.toUpperCase() + " credited", value.credit], [key.toUpperCase() + " liability movement", value.liability]]),
    ...report.reconciliation.flatMap(row => [[`${row.method} captured on statements`, row.capturedMinor], [`${row.method} refunds on statements`, row.refundedMinor],
      [`${row.method} statement fees`, row.feesMinor], [`${row.method} expected settlement`, row.expectedMinor], [`${row.method} reported settlement`, row.postedMinor],
      [`${row.method} bank-confirmed settlement`, row.bankConfirmedMinor]]),
  ];
  return ["From,To,Account,Amount (paise)", ...rows.map(([label, amount]) => [report.from, report.to, label, amount ?? "Unavailable"].join(",")), ""].join("\r\n");
}
