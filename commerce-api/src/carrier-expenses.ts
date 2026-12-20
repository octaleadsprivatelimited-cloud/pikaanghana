import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { expenseKinds, type ExpenseKind, type MerchantExpenseReport, type MerchantExpenseRow, type ShipmentExpense } from "./carrier-expenses-contract.js";
import { orderExportDates } from "./orders-export.js";
import { settlementReportMoney } from "./settlement-report-contract.js";
import { indiaCalendarDate } from "./store-performance.js";

const maximum = 5_000;
const pageSize = 25;
const reference = z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9][A-Za-z0-9 ._:/#-]*$/);
const filters = z.object({ from: z.iso.date(), to: z.iso.date() }).strict();
const validRange = ({ from, to }: z.infer<typeof filters>) => from <= to && to <= indiaCalendarDate(new Date()) && Date.parse(to) - Date.parse(from) < 93 * 86_400_000;
export const merchantExpenseQuery = filters.extend({ page: z.coerce.number().int().min(1).max(Math.ceil(maximum / pageSize)).default(1) }).refine(validRange, "Choose up to 93 current or past India dates.");
export const merchantExpenseExport = filters.refine(validRange, "Choose up to 93 current or past India dates.");
export const shipmentExpenseLookup = z.object({ awb: reference }).strict();
export const carrierExpenseInput = z.object({ date: z.iso.date().refine(date => date <= indiaCalendarDate(new Date()), "Choose a current or past invoice date."),
  amountMinor: z.number().int().min(0).max(100_000_000_00), reference, expectedUpdatedAt: z.iso.datetime().nullable() }).strict();

type Filters = z.infer<typeof filters>;
const dateKey = (date: Date) => date.toISOString().slice(0, 10);
const shippable = { status: { not: "AWAITING_AWB" }, provider: { not: "pickup" }, order: { currency: "INR" } } satisfies Prisma.ShipmentWhereInput;
const shipmentSelect = { id: true, awb: true, courier: true, provider: true, order: { select: { number: true } }, carrierExpense: true } satisfies Prisma.ShipmentSelect;
type Shipment = Prisma.ShipmentGetPayload<{ select: typeof shipmentSelect }>;

function shipmentDto(row: Shipment): ShipmentExpense {
  const expense = row.carrierExpense;
  return { id: row.id, orderNumber: row.order.number, awb: row.awb, courier: row.courier ?? row.provider, expense: expense && {
    date: dateKey(expense.incurredDate), amountMinor: String(expense.amountMinor), reference: expense.evidenceReference, updatedAt: expense.updatedAt.toISOString(),
  } };
}
const missing = () => new AppError(404, "CARRIER_SHIPMENT_NOT_FOUND", "No eligible shipment matches this tracking number.");

export async function lookupShipmentExpense(db: PrismaClient, awb: string) {
  const shipment = await db.shipment.findFirst({ where: { ...shippable, awb }, select: shipmentSelect });
  if (!shipment) throw missing();
  return shipmentDto(shipment);
}

export function saveShipmentExpense(db: PrismaClient, actorId: string, shipmentId: string, input: z.infer<typeof carrierExpenseInput>) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`Shipment\` WHERE id = ${shipmentId} FOR UPDATE`;
    const shipment = await tx.shipment.findFirst({ where: { ...shippable, id: shipmentId, awb: { not: null } }, select: shipmentSelect });
    if (!shipment) throw missing();
    const previous = shipment.carrierExpense;
    const amountMinor = BigInt(input.amountMinor), incurredDate = new Date(`${input.date}T00:00:00.000Z`);
    if (previous && previous.evidenceReference === input.reference && previous.amountMinor === amountMinor && dateKey(previous.incurredDate) === input.date) return shipmentDto(shipment);
    if ((previous?.updatedAt.toISOString() ?? null) !== input.expectedUpdatedAt) throw new AppError(409, "CARRIER_EXPENSE_CHANGED", "Reload the shipment cost before saving a correction.");
    const updatedAt = new Date(Math.max(Date.now(), (previous?.updatedAt.getTime() ?? 0) + 1));
    const data = { amountMinor, evidenceReference: input.reference, incurredDate, updatedAt };
    const carrierExpense = await tx.carrierExpense.upsert({ where: { shipmentId }, create: { shipmentId, ...data }, update: data });
    await tx.auditLog.create({ data: { userId: actorId, action: previous ? "shipping.carrier_expense_corrected" : "shipping.carrier_expense_recorded", resource: "shipment", resourceId: shipmentId,
      ...(previous && { before: { amountMinor: String(previous.amountMinor), date: dateKey(previous.incurredDate) } }), after: { amountMinor: String(amountMinor), date: input.date },
    } });
    return shipmentDto({ ...shipment, carrierExpense });
  });
}

export function readMerchantExpenseReport(db: PrismaClient, query: Filters, page: number, actorId?: string): Promise<MerchantExpenseReport> {
  return db.$transaction(async tx => {
    const dates = { gte: new Date(query.from), lte: new Date(query.to) }, take = maximum + 1;
    const { from, until } = orderExportDates(query);
    const [carrier, gateway, cod, missingCosts] = await Promise.all([
      tx.carrierExpense.findMany({ where: { incurredDate: dates }, take, select: { shipmentId: true, incurredDate: true, amountMinor: true, evidenceReference: true,
        shipment: { select: { courier: true, provider: true } },
      } }),
      tx.paymentSettlement.findMany({ where: { payoutDate: dates }, take, select: { id: true, provider: true, reference: true, payoutDate: true, feeMinor: true, reconciledAt: true } }),
      tx.codRemittance.findMany({ where: { remittedDate: dates }, take, select: { id: true, courier: true, reference: true, remittedDate: true, reconciledAt: true } }),
      tx.shipment.count({ where: { ...shippable, createdAt: { gte: from, lt: until }, carrierExpense: null } }),
    ]);
    if (carrier.length + gateway.length + cod.length > maximum) throw new AppError(422, "EXPENSE_REPORT_LIMIT", "Choose a range with at most 5,000 expenses.");
    const codFees = cod.length ? await tx.codRemittanceEntry.groupBy({ by: ["remittanceId"], where: { remittanceId: { in: cod.map(row => row.id) } }, _sum: { feeMinor: true } }) : [];
    const feesByCod = new Map(codFees.map(row => [row.remittanceId, row._sum.feeMinor ?? 0n]));
    const rows: MerchantExpenseRow[] = [
      ...carrier.map((row): MerchantExpenseRow => ({ id: row.shipmentId, kind: "CARRIER", source: row.shipment.courier ?? row.shipment.provider, reference: row.evidenceReference, date: dateKey(row.incurredDate), amountMinor: String(row.amountMinor), verified: true })),
      ...gateway.map((row): MerchantExpenseRow => ({ id: row.id, kind: "GATEWAY", source: row.provider, reference: row.reference, date: dateKey(row.payoutDate), amountMinor: String(row.feeMinor), verified: !!row.reconciledAt })),
      ...cod.map((row): MerchantExpenseRow => ({ id: row.id, kind: "COD", source: row.courier, reference: row.reference, date: dateKey(row.remittedDate), amountMinor: String(feesByCod.get(row.id) ?? 0n), verified: !!row.reconciledAt })),
    ].sort((a, b) => b.date.localeCompare(a.date) || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
    const totals: Record<ExpenseKind, string | null> = { CARRIER: null, COD: null, GATEWAY: null };
    for (const row of rows) if (row.verified) totals[row.kind] = String(BigInt(totals[row.kind] ?? 0) + BigInt(row.amountMinor));
    if (actorId) await tx.auditLog.create({ data: { userId: actorId, action: "payments.expenses_exported", resource: "merchant_expenses", after: { ...query, count: rows.length } } });
    return { ...query, rows: actorId ? rows : rows.slice((page - 1) * pageSize, page * pageSize), totals, needsReview: rows.filter(row => !row.verified).length,
      shipmentsWithoutCost: missingCosts, total: rows.length, page, pages: Math.max(1, Math.ceil(rows.length / pageSize)),
    };
  }, { isolationLevel: "RepeatableRead" });
}

function csvText(value: string) {
  const safe = /^[\s\uFEFF]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}
export function merchantExpenseCsv(report: MerchantExpenseReport) {
  return ["Date,Type,Source,Evidence reference,Status,Recorded amount (INR)", ...report.rows.map(row => [
    ...[row.date, expenseKinds[row.kind], row.source, row.reference, row.verified ? "Recorded" : "Awaiting reconciliation"].map(csvText),
    settlementReportMoney(row.amountMinor),
  ].join(",")), ""].join("\r\n");
}
