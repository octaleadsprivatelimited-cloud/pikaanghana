import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { orderExportDates } from "./orders-export.js";
import { refundMinorUnits } from "./refund-amounts.js";
import { paymentReportStates, shippingReportStates, type CommerceReport, type CommerceReportKind, type PaymentReportOrder, type PaymentReportState, type ShippingReportOrder, type ShippingReportState } from "./commerce-report-contract.js";
import type { StoredOrder } from "./store.js";

export const commerceReportLimit = 5_000;
export const commerceReportPreviewLimit = 50;
const paymentAttemptLimit = 20_000;
const day = 86_400_000;

function reportSchema(states: Record<string, string>) {
  return z.object({
    from: z.iso.date(),
    to: z.iso.date(),
    state: z.string().refine(value => Object.hasOwn(states, value), "Choose a report status").optional(),
  }).strict().refine(query => query.from <= query.to, "The start date must be on or before the end date")
    .refine(query => {
      const { from, until } = orderExportDates(query);
      return until!.getTime() - from!.getTime() <= 93 * day;
    }, "Choose a date range of up to 93 days");
}

export const paymentReportQuery = reportSchema(paymentReportStates);
export const shippingReportQuery = reportSchema(shippingReportStates);
export type CommerceReportQuery = z.infer<typeof paymentReportQuery>;

type ReportPayment = {
  provider: string | null;
  status: string;
  amount: number;
  currency: string | null;
  refunds: Array<{ status: string; amount: number }>;
};

type ReportSource = {
  number: string;
  status: string;
  createdAt: Date;
  total: number;
  shipping: number;
  paymentMethod: string | null;
  codReimbursed: number;
  payments: ReportPayment[];
  shipment: { provider: string; status: string } | null;
};

const fundedStates = new Set(["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"]);
const transitStates = new Set(["SHIPPED", "OUT_FOR_DELIVERY", "IN_TRANSIT", "PARTIAL_DELIVERY", "PARTIALLY_DISPATCHED", "AT_DESTINATION_HUB", "PICKED_UP"]);
const exceptionStates = new Set(["COURIER_CANCELLED", "RETURN_TO_SENDER", "RETURNED_TO_SENDER", "LOST", "PICKUP_ERROR", "PICKUP_EXCEPTION", "UNDELIVERED", "DELAYED", "DESTROYED", "DAMAGED", "CANCELLED"]);

function reportShippingState(status: string | null): ShippingReportState {
  if (!status) return "NO_SHIPMENT";
  if (transitStates.has(status)) return "IN_TRANSIT";
  if (exceptionStates.has(status)) return "EXCEPTION";
  if (status === "DELIVERED" || status === "AWAITING_AWB" || status === "RETURNED") return status;
  return "OTHER";
}

function parcelReportShipment(orderStatus: string, latest: { provider: string; status: string; idempotencyKey: string } | undefined) {
  if (!latest) return null;
  if (!latest.idempotencyKey.startsWith("parcel:")) return latest;
  return { provider: latest.provider, status: orderStatus === "PACKED" ? "PARTIALLY_DISPATCHED" : orderStatus === "SHIPPED" ? "SHIPPED" : "DELIVERED" };
}

function reportPaymentState(payment: ReportPayment | undefined, funded: ReportPayment[], cod: boolean): PaymentReportState {
  if (funded.length) {
    if (funded.every(attempt => attempt.status === "REFUNDED")) return "REFUNDED";
    return funded.some(attempt => attempt.status !== "CAPTURED") ? "PARTIALLY_REFUNDED" : "CAPTURED";
  }
  if (cod) return "CASH_ON_DELIVERY";
  if (payment && Object.hasOwn(paymentReportStates, payment.status)) return payment.status as PaymentReportState;
  return "NO_PAYMENT_RECORD";
}

const sumMoney = (values: number[]) => values.reduce((sum, value) => sum + refundMinorUnits(value), 0) / 100;

function countStates(states: string[]) {
  const counts: Record<string, number> = {};
  for (const state of states) counts[state] = (counts[state] || 0) + 1;
  return counts;
}

export function buildCommerceReport(kind: CommerceReportKind, sources: ReportSource[], query: CommerceReportQuery): CommerceReport {
  if (sources.length > commerceReportLimit)
    throw new AppError(422, "REPORT_ORDER_LIMIT", "More than 5,000 orders were placed in this date range. Choose a shorter date range.");

  const dates = { from: query.from, to: query.to, currency: "INR" as const };
  const orderFields = (order: ReportSource) => ({ orderNumber: order.number, placedAt: order.createdAt.toISOString(), orderStatus: order.status });
  if (kind === "shipping") {
    const rows: ShippingReportOrder[] = sources.map(order => ({
      ...orderFields(order),
      provider: order.shipment?.provider ?? null,
      shipmentStatus: order.shipment?.status ?? null,
      shipmentState: reportShippingState(order.shipment?.status ?? null),
      shippingCharged: order.shipping,
    })).filter(row => !query.state || row.shipmentState === query.state);
    return { kind, ...dates, orderCount: rows.length, states: countStates(rows.map(row => row.shipmentState)), shippingCharged: sumMoney(rows.map(row => row.shippingCharged)), rows };
  }

  const rows: PaymentReportOrder[] = sources.map(order => {
    const payments = order.payments.filter(payment => payment.currency === "INR");
    const funded = payments.filter(payment => fundedStates.has(payment.status));
    const latest = payments[0];
    const cod = order.paymentMethod?.toLowerCase() === "cod" && !funded.length;
    const refunds = payments.flatMap(payment => payment.refunds);
    return {
      ...orderFields(order),
      method: cod ? "cod" : funded[0]?.provider ?? latest?.provider ?? order.paymentMethod,
      paymentState: reportPaymentState(latest, funded, cod),
      orderTotal: order.total,
      captured: sumMoney(funded.map(payment => payment.amount)),
      refunded: sumMoney(refunds.filter(refund => refund.status === "SUCCEEDED").map(refund => refund.amount)),
      refundPending: sumMoney(refunds.filter(refund => refund.status === "PENDING").map(refund => refund.amount)),
      codReimbursed: order.codReimbursed,
    };
  }).filter(row => !query.state || row.paymentState === query.state);
  return {
    kind, ...dates, orderCount: rows.length, states: countStates(rows.map(row => row.paymentState)),
    captured: sumMoney(rows.map(row => row.captured)),
    refunded: sumMoney(rows.map(row => row.refunded)),
    refundPending: sumMoney(rows.map(row => row.refundPending)),
    codOrderValue: sumMoney(rows.filter(row => row.paymentState === "CASH_ON_DELIVERY" && !["CANCELLED", "FAILED"].includes(row.orderStatus)).map(row => row.orderTotal)),
    codReimbursed: sumMoney(rows.map(row => row.codReimbursed)),
    rows,
  };
}

function paymentSnapshot(value: unknown) {
  const snapshot = value as StoredOrder["invoiceSnapshot"];
  const reimbursement = snapshot?.manualReimbursement;
  return {
    paymentMethod: typeof snapshot?.paymentMethod === "string" ? snapshot.paymentMethod : null,
    codReimbursed: reimbursement?.method === "MANUAL_COD" && reimbursement.currency === "INR" && typeof reimbursement.amount === "number" && Number.isFinite(reimbursement.amount) ? reimbursement.amount : 0,
  };
}

export function memoryCommerceReport(kind: CommerceReportKind, orders: Iterable<StoredOrder>, query: CommerceReportQuery) {
  const { from, until } = orderExportDates(query);
  const matching = [...orders].filter(order => new Date(order.createdAt) >= from! && new Date(order.createdAt) < until!);
  matching.sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.number.localeCompare(left.number));
  return buildCommerceReport(kind, matching.map(order => ({
    number: order.number, status: order.status, createdAt: new Date(order.createdAt), total: order.total, shipping: order.shipping,
    ...paymentSnapshot(order.invoiceSnapshot),
    payments: order.payment ? [{ provider: order.payment.provider ?? null, status: order.payment.status ?? "CREATED", amount: order.payment.amount ?? order.total, currency: order.payment.currency ?? "INR", refunds: order.payment.refunds ?? [] }] : [],
    shipment: order.parcels?.length && order.shipment ? parcelReportShipment(order.status, { ...order.shipment, idempotencyKey: "parcel:memory" }) : order.shipment ?? null,
  })), query);
}

type ReportAccess = { tx: Prisma.TransactionClient; kind: CommerceReportKind; query: CommerceReportQuery };

async function readReport({ tx, kind, query }: ReportAccess) {
  const { from, until } = orderExportDates(query);
  const where = { currency: "INR", createdAt: { gte: from, lt: until } };
  const queryOrders = { where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: commerceReportLimit + 1 } satisfies Prisma.OrderFindManyArgs;
  const fields = { id: true, number: true, status: true, createdAt: true, shipping: true, total: true } as const;
  const orders = kind === "payments"
    ? await tx.order.findMany({ ...queryOrders, select: { ...fields, addressSnapshot: true } })
    : await tx.order.findMany({ ...queryOrders, select: { ...fields, shipments: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1, select: { provider: true, status: true, idempotencyKey: true } } } });
  if (orders.length > commerceReportLimit)
    throw new AppError(422, "REPORT_ORDER_LIMIT", "More than 5,000 orders were placed in this date range. Choose a shorter date range.");

  const payments = new Map<string, ReportPayment[]>();
  if (kind === "payments" && orders.length) {
    const attempts = await tx.payment.findMany({
      where: { order: where, currency: "INR" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: paymentAttemptLimit + 1,
      select: { id: true, orderId: true, provider: true, currency: true, status: true, amount: true },
    });
    if (attempts.length > paymentAttemptLimit)
      throw new AppError(422, "REPORT_ATTEMPT_LIMIT", "Too many payment attempts were recorded for these orders. Choose a shorter date range.");
    const refundsByPayment = new Map<string, ReportPayment["refunds"]>();
    if (attempts.length) {
      const refunds = await tx.refund.groupBy({
        by: ["paymentId", "status"], where: { payment: { currency: "INR", order: where }, status: { in: ["PENDING", "SUCCEEDED"] } }, _sum: { amount: true },
      });
      for (const refund of refunds) {
        const group = refundsByPayment.get(refund.paymentId) ?? [];
        group.push({ status: refund.status, amount: Number(refund._sum.amount) });
        refundsByPayment.set(refund.paymentId, group);
      }
    }
    for (const payment of attempts) {
      const group = payments.get(payment.orderId) ?? [];
      group.push({ provider: payment.provider, currency: payment.currency, status: payment.status, amount: Number(payment.amount), refunds: refundsByPayment.get(payment.id) ?? [] });
      payments.set(payment.orderId, group);
    }
  }
  return buildCommerceReport(kind, orders.map(order => ({
    number: order.number, status: order.status, createdAt: order.createdAt, total: Number(order.total), shipping: Number(order.shipping),
    ...paymentSnapshot("addressSnapshot" in order ? order.addressSnapshot : null),
    payments: payments.get(order.id) ?? [], shipment: "shipments" in order ? parcelReportShipment(order.status, order.shipments[0]) : null,
  })), query);
}

export function readAdminCommerceReport(db: PrismaClient, kind: CommerceReportKind, query: CommerceReportQuery, exportedBy?: string) {
  return db.$transaction(async tx => {
    const report = await readReport({ tx, kind, query });
    if (exportedBy) await tx.auditLog.create({ data: {
      userId: exportedBy, action: `${kind}.report_exported`, resource: "commerce_report",
      after: { ...query, count: report.orderCount },
    } });
    return report;
  }, { isolationLevel: "RepeatableRead" });
}

const csvCell = (value: string) => {
  const safe = /^[\s\uFEFF]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
};

export function commerceReportCsv(report: CommerceReport) {
  const shared = (row: PaymentReportOrder | ShippingReportOrder) => [row.orderNumber, row.placedAt, row.orderStatus];
  const header = "Order,Placed at (UTC),Current order status";
  const [columns, rows] = report.kind === "payments" ? [
    `${header},Payment method,Current payment status,Order value (INR),Gateway captured (INR),Succeeded refunds (INR),Pending refunds (INR),Recorded COD reimbursements (INR)`,
    report.rows.map(row => [...shared(row), row.method || "", paymentReportStates[row.paymentState], row.orderTotal.toFixed(2), row.captured.toFixed(2), row.refunded.toFixed(2), row.refundPending.toFixed(2), row.codReimbursed.toFixed(2)]),
  ] : [
    `${header},Shipment provider,Current shipment status,Shipment stage,Recorded shipping charge (INR)`,
    report.rows.map(row => [...shared(row), row.provider || "", row.shipmentStatus || "", shippingReportStates[row.shipmentState], row.shippingCharged.toFixed(2)]),
  ];
  return [columns, ...rows.map(row => row.map(csvCell).join(",")), ""].join("\r\n");
}
