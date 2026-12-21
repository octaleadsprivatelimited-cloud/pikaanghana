import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { isSplitParcel, legacyCodParcelAmounts } from "./cod-parcel-allocation.js";
import { AppError } from "./errors.js";
import { manualReimbursementSource } from "./manual-reimbursements.js";
import { settlementProviders, settlementReferencePattern } from "./payment-settlement-contract.js";
import { receivablesAgeLabels, receivablesKinds, receivablesReviewLabels, type ReceivableRow, type ReceivablesAge, type ReceivablesReport, type ReceivablesReview } from "./receivables-report-contract.js";
import { deliveryHistorySources } from "./return-deadline.js";
import { settlementReportMoney } from "./settlement-report-contract.js";

const reportLimit = 5_000;
const pageSize = 25;
const day = 86_400_000;
const indiaOffset = 19_800_000;
const indiaDate = (date: number) => new Date(date + indiaOffset).toISOString().slice(0, 10);
const toMinor = (amount: Prisma.Decimal) => BigInt(amount.mul(100).toFixed(0));
const ages = Object.keys(receivablesAgeLabels) as ReceivablesAge[];
const dayBand = (days: number): ReceivablesAge => days <= 7 ? "0-7" : days <= 15 ? "8-15" : days <= 30 ? "16-30" : "31+";

const filters = z.object({ from: z.iso.date(), to: z.iso.date(), kind: z.enum(["GATEWAY", "COD"]).optional(), age: z.enum(["0-7", "8-15", "16-30", "31+"]).optional() }).strict();
function validateDates(input: z.infer<typeof filters>, context: z.RefinementCtx) {
  const days = (Date.parse(input.to) - Date.parse(input.from)) / day + 1;
  if (!(days >= 1 && days <= 366) || input.from < "2000-01-01" || input.to > indiaDate(Date.now())) {
    context.addIssue({ code: "custom", path: ["to"], message: "Choose an inclusive date range of up to 366 days ending today or earlier." });
  }
}
export const receivablesReportQuery = filters.extend({ page: z.coerce.number().int().min(1).max(reportLimit / pageSize).default(1) }).superRefine(validateDates);
export const receivablesReportExportQuery = filters.superRefine(validateDates);
export type ReceivablesReportQuery = z.infer<typeof receivablesReportQuery>;
export type ReceivablesReportExportQuery = z.infer<typeof receivablesReportExportQuery>;

type Candidate = Omit<ReceivableRow, "referenceDate" | "ageDays" | "age" | "amountMinor"> & { evidenceDate: Date | undefined; fallbackDate: Date; amount: bigint | null };
type DateWindow = { gte: Date; lt: Date };
const providers = Object.keys(settlementProviders) as Array<keyof typeof settlementProviders>;
const fundedStatuses = ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"] as const;
const captureTransaction = { kind: { in: ["CAPTURED", "RECONCILE_CAPTURED"] } } satisfies Prisma.PaymentTransactionWhereInput;
const settledCapture = { is: { settlement: { reconciledAt: { not: null } } } } satisfies Prisma.PaymentWhereInput["settlementEntry"];
const deliveredOrders = ["DELIVERED", "RETURN_REQUESTED", "RETURN_APPROVED", "RETURNED", "REFUND_PENDING", "REFUNDED"] as const;
const deliveredShipment = { in: ["DELIVERED", "RETURNED"] };
const deliveryHistory = { toStatus: "DELIVERED", fromStatus: { in: [...deliveryHistorySources] } } satisfies Prisma.OrderHistoryWhereInput;
const deliveryEvent = { status: "DELIVERED" };
const tooMany = () => new AppError(422, "RECEIVABLES_REPORT_LIMIT", "Too many records match. Narrow the dates or choose a payment type.");

async function gatewayCandidates(tx: Prisma.TransactionClient, range: DateWindow, now: number) {
  const payments = await tx.payment.findMany({
    where: { currency: "INR", provider: { in: providers }, status: { in: [...fundedStatuses] }, NOT: { settlementEntry: settledCapture },
      OR: [{ verifiedAt: range }, { verifiedAt: null, OR: [{ createdAt: range }, { transactions: { some: { ...captureTransaction, createdAt: range } } }] }],
    },
    select: { id: true, provider: true, createdAt: true, verifiedAt: true, amount: true, status: true, gatewayTransactionId: true,
      order: { select: { number: true } }, transactions: { where: captureTransaction, orderBy: { createdAt: "asc" }, take: 1, select: { amount: true, createdAt: true } },
    }, take: reportLimit + 1,
  });
  if (payments.length > reportLimit) throw tooMany();
  if (!payments.length) return [];

  const [refunds, ambiguousReferences, settledRefunds] = await Promise.all([
    tx.refund.groupBy({ by: ["paymentId", "status"], where: { paymentId: { in: payments.map(payment => payment.id) }, status: { not: "FAILED" } }, _sum: { amount: true } }),
    Promise.all(providers.map(async provider => {
      const references = payments.flatMap(payment => payment.provider.toLowerCase() === provider && payment.gatewayTransactionId ? [payment.gatewayTransactionId] : []);
      const rows = references.length ? await tx.payment.groupBy({ by: ["gatewayTransactionId"], _count: { _all: true },
        where: { provider, gatewayTransactionId: { in: references } }, having: { gatewayTransactionId: { _count: { gt: 1 } } },
      }) : [];
      return [provider, new Set(rows.map(row => row.gatewayTransactionId?.toLowerCase()))] as const;
    })).then(sets => new Map(sets)),
    tx.refund.groupBy({ by: ["paymentId"], where: { paymentId: { in: payments.map(payment => payment.id) }, status: "SUCCEEDED", settlementEntry: { is: { settlement: { reconciledAt: { not: null } } } } } }),
  ]);
  const separatelyAllocated = new Set(settledRefunds.map(refund => refund.paymentId));
  const adjustments = new Map<string, { refunded: bigint; uncertain: boolean }>();
  for (const row of refunds) {
    const previous = adjustments.get(row.paymentId) ?? { refunded: 0n, uncertain: false };
    if (row.status === "SUCCEEDED" && row._sum.amount?.gt(0)) previous.refunded += toMinor(row._sum.amount);
    else previous.uncertain = true;
    adjustments.set(row.paymentId, previous);
  }

  return payments.flatMap((payment): Candidate[] => {
    const event = payment.transactions[0];
    const capturedAt = payment.verifiedAt ?? (event?.amount.eq(payment.amount) ? event.createdAt : undefined);
    const evidenceDate = capturedAt && capturedAt.getTime() <= now ? capturedAt : undefined;
    const source = payment.provider.toLowerCase() as keyof typeof settlementProviders;
    const reference = payment.gatewayTransactionId;
    const gross = toMinor(payment.amount);
    const { refunded, uncertain } = adjustments.get(payment.id) ?? { refunded: 0n, uncertain: false };
    const net = gross - refunded;
    let review: ReceivablesReview | null = null;
    if (!evidenceDate || !reference || !settlementReferencePattern.test(reference) || gross <= 0n) review = "CAPTURE_EVIDENCE_MISSING";
    else if (ambiguousReferences.get(source)?.has(reference.toLowerCase())) review = "CAPTURE_REFERENCE_AMBIGUOUS";
    else if (uncertain || separatelyAllocated.has(payment.id) || refunded > gross || (payment.status === "REFUNDED" && net !== 0n) || (payment.status === "PARTIALLY_REFUNDED" && (refunded === 0n || net <= 0n))) review = "REFUND_REVIEW";
    if (!review && net === 0n) return [];
    return [{ id: payment.id, kind: "GATEWAY", scope: "CAPTURE", source: settlementProviders[source], orderNumber: payment.order.number,
      evidenceDate, fallbackDate: payment.createdAt, review, amount: review ? null : net }];
  });
}

const shipmentSelect = {
  id: true, createdAt: true, status: true, idempotencyKey: true, codExpectedMinor: true, courier: true, provider: true, awb: true,
  allocations: { select: { orderItemId: true, quantity: true } },
  events: { where: deliveryEvent, select: { occurredAt: true }, orderBy: { occurredAt: "asc" }, take: 1 },
  codRemittanceEntry: { select: { remittance: { select: { reconciledAt: true } } } },
} satisfies Prisma.ShipmentSelect;

async function codCandidates(tx: Prisma.TransactionClient, range: DateWindow, now: number) {
  const orders = await tx.order.findMany({
    where: { currency: "INR", addressSnapshot: { path: "$.paymentMethod", equals: "cod" }, payments: { none: {} },
      status: { in: ["PACKED", "SHIPPED", "OUT_FOR_DELIVERY", ...deliveredOrders] },
      OR: [
        { history: { some: { ...deliveryHistory, createdAt: range } } },
        { shipments: { some: { status: deliveredShipment, events: { some: { ...deliveryEvent, occurredAt: range } } } } },
        { createdAt: range, OR: [{ status: { in: [...deliveredOrders] } }, { shipments: { some: { status: deliveredShipment } } }] },
      ],
    },
    select: { id: true, number: true, status: true, total: true, createdAt: true,
      history: { where: deliveryHistory, select: { createdAt: true }, orderBy: { createdAt: "asc" }, take: 1 },
      shipments: { select: shipmentSelect },
      items: { select: { id: true, quantity: true, unitPrice: true, tax: true } },
    }, take: reportLimit + 1,
  });
  if (orders.length > reportLimit) throw tooMany();
  const reimbursements = orders.length ? await tx.orderHistory.groupBy({ by: ["orderId"], where: { orderId: { in: orders.map(order => order.id) }, source: manualReimbursementSource },
  }) : [];
  const needsReimbursementReview = new Set(reimbursements.map(row => row.orderId));
  const result: Candidate[] = [];
  for (const order of orders) {
    const orderDelivery = order.history[0]?.createdAt;
    const isDeliveredOrder = deliveredOrders.some(status => status === order.status);
    const outstanding = order.shipments.filter(shipment => ["DELIVERED", "RETURNED"].includes(shipment.status) && !shipment.codRemittanceEntry?.remittance.reconciledAt);
    if (isDeliveredOrder && !order.shipments.some(shipment => ["DELIVERED", "RETURNED"].includes(shipment.status))) {
      result.push({ id: order.id, kind: "COD", orderNumber: order.number, source: "Courier missing", scope: "ORDER",
        evidenceDate: orderDelivery && orderDelivery.getTime() <= now ? orderDelivery : undefined,
        fallbackDate: order.createdAt, amount: null, review: "SHIPMENT_EVIDENCE_MISSING",
      });
    }
    const legacy = outstanding.some(shipment => isSplitParcel(shipment) && shipment.codExpectedMinor === null) ? legacyCodParcelAmounts(order) : new Map<string, bigint>();
    for (const shipment of outstanding) {
      const parcel = isSplitParcel(shipment);
      const delivery = parcel ? shipment.events[0]?.occurredAt : orderDelivery ?? shipment.events[0]?.occurredAt;
      const evidenceDate = delivery && delivery.getTime() <= now ? delivery : undefined;
      const amount = parcel ? shipment.codExpectedMinor ?? legacy.get(shipment.id) : toMinor(order.total);
      const source = shipment.courier?.trim() || (shipment.provider === "manual" ? "" : shipment.provider.trim());
      let review: ReceivablesReview | null = null;
      if (!evidenceDate) review = "DELIVERY_EVIDENCE_MISSING";
      else if (!shipment.awb || !source || amount === undefined || amount < 0n || (parcel ? !shipment.allocations.length : !isDeliveredOrder || order.shipments.length !== 1 || shipment.allocations.length > 0)) review = "SHIPMENT_EVIDENCE_MISSING";
      else if (needsReimbursementReview.has(order.id) || shipment.status === "RETURNED" || ["REFUND_PENDING", "REFUNDED"].includes(order.status)) review = "COD_REIMBURSEMENT_REVIEW";
      if (!review && amount === 0n) continue;
      result.push({ id: shipment.id, kind: "COD", orderNumber: order.number, source: source || "Courier missing", scope: parcel ? "PARCEL" : "ORDER",
        evidenceDate, fallbackDate: order.createdAt, amount: review ? null : amount ?? null, review,
      });
    }
    if (result.length > reportLimit) throw tooMany();
  }
  return result;
}

async function read(tx: Prisma.TransactionClient, query: ReceivablesReportExportQuery, page: number, allRows: boolean) {
  const now = Date.now();
  const measuredOn = indiaDate(now);
  const range = { gte: new Date(Date.parse(query.from) - indiaOffset), lt: new Date(Date.parse(query.to) + day - indiaOffset) };
  const candidates = await Promise.all([query.kind !== "COD" ? gatewayCandidates(tx, range, now) : [], query.kind !== "GATEWAY" ? codCandidates(tx, range, now) : []]);
  const totals = new Map(ages.map(age => [age, { count: 0, gatewayMinor: 0n, codMinor: 0n }]));
  let reviewCount = 0;
  const rows = candidates.flat().flatMap(({ evidenceDate, fallbackDate, amount, ...candidate }): ReceivableRow[] => {
    const referenceDate = indiaDate((evidenceDate ?? fallbackDate).getTime());
    if (referenceDate < query.from || referenceDate > query.to) return [];
    const ageDays = evidenceDate ? (Date.parse(measuredOn) - Date.parse(referenceDate)) / day : null;
    const age = ageDays === null ? null : dayBand(ageDays);
    if (query.age && query.age !== age) return [];
    if (candidate.review) reviewCount++;
    if (age && amount !== null) {
      const total = totals.get(age)!;
      total.count++;
      total[candidate.kind === "COD" ? "codMinor" : "gatewayMinor"] += amount;
    }
    return [{ ...candidate, referenceDate, ageDays, age, amountMinor: amount?.toString() ?? null }];
  }).sort((left, right) => left.referenceDate.localeCompare(right.referenceDate) || left.id.localeCompare(right.id));
  if (rows.length > reportLimit) throw tooMany();
  const buckets = Object.fromEntries([...totals.entries()].map(([age, total]) => [age, { count: total.count, gatewayMinor: String(total.gatewayMinor), codMinor: String(total.codMinor) }])) as ReceivablesReport["buckets"];
  const start = (page - 1) * pageSize;
  return { ...query, measuredOn, currency: "INR", buckets, reviewCount, page, pageSize,
    total: rows.length, pages: Math.max(1, Math.ceil(rows.length / pageSize)), rows: allRows ? rows : rows.slice(start, start + pageSize),
  } satisfies ReceivablesReport;
}

export function readAdminReceivablesReport(db: PrismaClient, query: ReceivablesReportQuery) {
  return db.$transaction(tx => read(tx, query, query.page, false), { isolationLevel: "RepeatableRead" });
}

export function exportAdminReceivablesReport(db: PrismaClient, query: ReceivablesReportExportQuery, actorId: string) {
  return db.$transaction(async tx => {
    const report = await read(tx, query, 1, true);
    await tx.auditLog.create({ data: { userId: actorId, action: "settlements.receivables_exported", resource: "receivables_report", after: { ...query, count: report.total } } });
    return report;
  }, { isolationLevel: "RepeatableRead" });
}

export function receivablesSnapshotData(tx: Prisma.TransactionClient, query: ReceivablesReportExportQuery) {
  return read(tx, query, 1, true);
}

function csvText(value: string) {
  const safe = /^[\s\uFEFF]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function receivablesReportCsv(report: ReceivablesReport) {
  const header = "Type,Order,Provider or courier,Scope,Reference date,Age as of,Age days,Age band,Unallocated amount (INR),Review";
  return [header, ...report.rows.map(row => [receivablesKinds[row.kind], row.orderNumber, row.source, row.scope, row.referenceDate,
    report.measuredOn, row.ageDays?.toString() ?? "", row.age ? receivablesAgeLabels[row.age] : "",
    row.amountMinor === null ? "" : settlementReportMoney(row.amountMinor), row.review ? receivablesReviewLabels[row.review] : "",
  ].map(csvText).join(",")), ""].join("\r\n");
}
