import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { orderExportDates } from "./orders-export.js";
import { orderChannels } from "./admin-order-view-contract.js";
import { deliveryHistorySources } from "./return-deadline.js";
import { notificationObject } from "./email-template-safety.js";
import { insightIntervals, type StorePerformance } from "./store-insights-contract.js";

const day = 86_400_000;
const istOffset = 19_800_000;
export const indiaCalendarDate = (date: Date) => new Date(date.getTime() + istOffset).toISOString().slice(0, 10);
export const moneyMinor = (amount: Prisma.Decimal) => BigInt(amount.mul(100).toFixed(0));
const orderLimit = 5_000;
export const performanceQuery = z.object({ from: z.iso.date(), to: z.iso.date(), interval: z.enum(Object.keys(insightIntervals) as Array<keyof typeof insightIntervals>).default("DAY") }).strict()
  .refine(value => value.from >= "2000-01-01" && value.to <= indiaCalendarDate(new Date()) && Date.parse(value.to) - Date.parse(value.from) >= 0 && Date.parse(value.to) - Date.parse(value.from) < (value.interval === "DAY" ? 93 : 731) * day, "Choose a valid date range. Daily reports cover up to 93 days and other intervals cover up to 731 days.");
type Query = z.infer<typeof performanceQuery>;
const funded = ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"] as const;
const delivered = ["DELIVERED", "RETURN_REQUESTED", "RETURN_APPROVED", "RETURNED", "REFUND_PENDING", "REFUNDED"] as const;
const evidence = { toStatus: "DELIVERED", fromStatus: { in: [...deliveryHistorySources] } } satisfies Prisma.OrderHistoryWhereInput;
export function capturedPaymentReference(orderId: string, payment: { provider: string; externalId: string | null; gatewayTransactionId: string | null; verifiedAt: Date | null }) {
  if (!payment.verifiedAt) return null;
  if (payment.provider === "gift_card") return payment.externalId === `gift:${orderId}` ? payment.externalId : null;
  return payment.gatewayTransactionId?.trim() || null;
}

function dateKey(value: string, interval: Query["interval"]) {
  if (interval === "MONTH") return value.slice(0, 7);
  if (interval === "YEAR") return value.slice(0, 4);
  if (interval === "DAY") return value;
  const received = new Date(value);
  return new Date(received.getTime() - ((received.getUTCDay() + 6) % 7) * day).toISOString().slice(0, 10);
}

const amounts = () => ({ orders: 0, gross: 0n, discounts: 0n, refunds: 0n, income: 0n, merchandiseNet: 0n, reviewCount: 0 });
type Amounts = ReturnType<typeof amounts>;
function exportAmounts(value: Amounts) {
  return { orders: value.orders, grossMinor: String(value.gross), discountsMinor: String(value.discounts), refundMinor: String(value.refunds), revenueMinor: String(value.income),
    netMerchandiseMinor: value.reviewCount > 0 ? null : String(value.merchandiseNet),
    averageOrderMinor: value.orders ? String(((value.income + value.refunds) + BigInt(Math.floor(value.orders / 2))) / BigInt(value.orders)) : null,
    reviewCount: value.reviewCount,
  };
}

function add(target: Amounts, input: Amounts) {
  target.orders += input.orders; target.gross += input.gross; target.discounts += input.discounts; target.refunds += input.refunds;
  target.income += input.income; target.merchandiseNet += input.merchandiseNet; target.reviewCount += input.reviewCount;
}

function addRank(map: Map<string, { gross: bigint; orders: number }>, name: string, gross: bigint) {
  const row = map.get(name) ?? { gross: 0n, orders: 0 };
  row.gross += gross;
  row.orders++;
  map.set(name, row);
}

function rank(map: Map<string, { gross: bigint; orders: number }>) {
  return [...map.entries()].sort(([name, a], [other, b]) => a.gross === b.gross ? name.localeCompare(other) : a.gross > b.gross ? -1 : 1)
    .map(([name, value]) => ({ name, grossMinor: String(value.gross), orders: value.orders }));
}

async function readPerformance(tx: Prisma.TransactionClient, query: Query): Promise<StorePerformance> {
  const { from, until } = orderExportDates(query);
  const when = { gte: from, lt: until };
  const [orders, accounts, registered] = await Promise.all([
    tx.order.findMany({ where: { currency: "INR", createdAt: when }, take: orderLimit + 1, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: {
      id: true, createdAt: true, status: true, userId: true, subtotal: true, discount: true, total: true, addressSnapshot: true,
      sourceDraft: { select: { id: true } },
      history: { where: { OR: [evidence, { fromStatus: null, source: { in: ["CHECKOUT", "ADMIN_DRAFT"] } }] }, select: { source: true, fromStatus: true, toStatus: true } },
      shipments: { where: { idempotencyKey: { not: { startsWith: "parcel:" } }, status: { in: ["DELIVERED", "RETURNED"] }, events: { some: { status: "DELIVERED" } } }, take: 1, select: { id: true } },
      payments: { where: { status: { in: [...funded] }, currency: "INR" }, select: { amount: true, status: true, verifiedAt: true, provider: true,
        gatewayTransactionId: true, externalId: true, refunds: { where: { status: "SUCCEEDED" }, select: { amount: true } },
      } },
    } }),
    tx.user.findMany({ where: { role: "CUSTOMER", disabledAt: null, createdAt: when }, take: orderLimit + 1, select: { createdAt: true } }),
    tx.user.count({ where: { role: "CUSTOMER", disabledAt: null } }),
  ]);
  if (orders.length > orderLimit || accounts.length > orderLimit) throw new AppError(422, "PERFORMANCE_REPORT_LIMIT", "Choose a shorter period. This report supports up to 5,000 orders and 5,000 new accounts.");
  const periods = new Map<string, Amounts & { newAccounts: number; statuses: Record<string, number> }>();
  for (let timestamp = Date.parse(query.from); timestamp <= Date.parse(query.to); timestamp += day) {
    const key = dateKey(new Date(timestamp).toISOString().slice(0, 10), query.interval);
    if (!periods.has(key)) periods.set(key, { ...amounts(), newAccounts: 0, statuses: {} });
  }
  for (const account of accounts) periods.get(dateKey(indiaCalendarDate(account.createdAt), query.interval))!.newAccounts++;

  const customerIds = [...new Set(orders.flatMap(order => order.userId ? [order.userId] : []))];
  const purchasedBefore = customerIds.length ? await tx.order.findMany({ where: {
    userId: { in: customerIds }, currency: "INR", createdAt: { lt: from }, status: { notIn: ["FAILED", "CANCELLED"] },
    OR: [{ payments: { some: { status: { in: [...funded] }, currency: "INR", verifiedAt: { not: null }, OR: [
      { gatewayTransactionId: { not: null } }, { provider: "gift_card", externalId: { startsWith: "gift:" } },
    ] } } },
      { payments: { none: {} }, status: { in: [...delivered] }, addressSnapshot: { path: "$.paymentMethod", equals: "cod" }, OR: [
        { history: { some: evidence } }, { shipments: { some: { idempotencyKey: { not: { startsWith: "parcel:" } }, status: { in: ["DELIVERED", "RETURNED"] }, events: { some: { status: "DELIVERED" } } } } },
      ] },
    ],
  }, distinct: ["userId"], select: { userId: true } }) : [];
  const past = new Set(purchasedBefore.map(order => order.userId));
  const buyers = new Map<string, number>();
  const channels = new Map<string, { gross: bigint; orders: number }>();
  const states = new Map<string, { gross: bigint; orders: number }>();
  const totals = amounts();
  for (const order of orders) {
    const row = periods.get(dateKey(indiaCalendarDate(order.createdAt), query.interval))!;
    row.statuses[order.status] = (row.statuses[order.status] ?? 0) + 1;
    if (["FAILED", "CANCELLED"].includes(order.status)) continue;
    const snapshot = notificationObject(order.addressSnapshot);
    const total = moneyMinor(order.total);
    const eligibleCod = snapshot.paymentMethod === "cod" && order.payments.length === 0 && delivered.some(status => status === order.status)
      && (order.shipments.length > 0 || order.history.some(entry => entry.toStatus === "DELIVERED" && !!entry.fromStatus));
    const verified = order.payments.filter(payment => capturedPaymentReference(order.id, payment));
    if (!eligibleCod && !verified.length) continue;
    const distinct = new Set(verified.map(payment => `${payment.provider}:${capturedPaymentReference(order.id, payment)}`));
    const captured = verified.reduce((value, payment) => value + moneyMinor(payment.amount), 0n);
    if (!eligibleCod && (captured !== total || distinct.size !== verified.length)) { row.reviewCount++; totals.reviewCount++; continue; }

    const codRefund = notificationObject(snapshot.manualReimbursement).amount;
    const refunds = eligibleCod ? typeof codRefund === "number" && Number.isFinite(codRefund) && codRefund > 0 ? BigInt(Math.round(codRefund * 100)) : 0n
      : verified.reduce((total, payment) => total + payment.refunds.reduce((sum, refund) => sum + moneyMinor(refund.amount), 0n), 0n);
    if (refunds < 0n || refunds > total || (order.status === "REFUNDED" && refunds !== total) || verified.some(payment => payment.status === "REFUNDED" && payment.refunds.reduce((sum, refund) => sum + moneyMinor(refund.amount), 0n) !== moneyMinor(payment.amount))) {
      row.reviewCount++; totals.reviewCount++; continue;
    }
    const gross = moneyMinor(order.subtotal);
    const discounts = moneyMinor(order.discount);
    const value = { orders: 1, gross, discounts, refunds, income: total - refunds, merchandiseNet: gross - discounts, reviewCount: refunds > 0n ? 1 : 0 };
    add(row, value);
    add(totals, value);
    if (order.userId) buyers.set(order.userId, (buyers.get(order.userId) ?? 0) + 1);
    const channel = order.sourceDraft || order.history.some(entry => entry.source === "ADMIN_DRAFT") ? orderChannels.DRAFT_ORDER
      : order.history.some(entry => entry.source === "CHECKOUT") ? orderChannels.ONLINE_STORE : orderChannels.UNKNOWN;
    addRank(channels, channel, gross);
    const state = notificationObject(snapshot.shipping).state;
    addRank(states, typeof state === "string" && /^[\p{L}\p{M} .&-]{2,70}$/u.test(state) ? state.trim() || "Unknown" : "Unknown", gross);
  }
  const returningBuyers = [...buyers].filter(([id, count]) => past.has(id) || count > 1).length;
  return { ...query, totals: exportAmounts(totals), customers: { registered, newAccounts: accounts.length, returningBuyers,
    newBuyers: [...buyers.keys()].filter(id => !past.has(id)).length,
    repeatBasisPoints: buyers.size ? Math.round(returningBuyers * 10_000 / buyers.size) : null,
  }, periods: [...periods].map(([period, row]) => ({ period, ...exportAmounts(row), newAccounts: row.newAccounts, statuses: row.statuses })),
  ranks: { channels: rank(channels), states: rank(states) } };
}

export function readStorePerformance(db: PrismaClient, query: Query) {
  return db.$transaction(tx => readPerformance(tx, query), { isolationLevel: "RepeatableRead", timeout: 15_000 });
}
