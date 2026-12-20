import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { orderExportDates } from "./orders-export.js";
import { deliveryHistorySources } from "./return-deadline.js";
import type { MerchandiseMetrics, MerchandisePerformance, MerchandisePeriod } from "./merchandise-performance-contract.js";

const day = 86_400_000;
const pageSize = 25;
const orderLimit = 5_000;
const lineLimit = 40_000;
export const merchandisePerformanceQuery = z.object({
  from: z.iso.date().refine(value => value >= "2000-01-01"),
  to: z.iso.date(),
  group: z.enum(["COLLECTION", "PRODUCT"]).default("COLLECTION"),
  rank: z.enum(["GROSS", "UNITS"]).default("GROSS"),
  direction: z.enum(["TOP", "BOTTOM"]).default("TOP"),
  page: z.coerce.number().int().min(1).max(Math.ceil(lineLimit / pageSize)).default(1),
}).strict().refine(query => {
  const duration = Date.parse(query.to) - Date.parse(query.from);
  return duration >= 0 && duration < 93 * day;
}, "Choose a date range of up to 93 days");

export type MerchandisePerformanceQuery = z.infer<typeof merchandisePerformanceQuery>;

function previousPeriod(current: MerchandisePeriod): MerchandisePeriod {
  const from = Date.parse(current.from);
  const date = (timestamp: number) => new Date(timestamp).toISOString().slice(0, 10);
  const duration = Date.parse(current.to) - from + day;
  return { from: date(from - duration), to: date(from - day) };
}

const empty = () => ({ grossMinor: 0n, units: 0 });
const periodTotals = () => ({ ...empty(), orders: 0, gatewayOrders: 0, codOrders: 0 });
const summary = <T extends { grossMinor: bigint }>(value: T) => ({ ...value, grossMinor: String(value.grossMinor) });
const deliveredStatuses: Prisma.OrderWhereInput["status"] = { in: ["DELIVERED", "RETURN_REQUESTED", "RETURN_APPROVED", "RETURNED", "REFUND_PENDING", "REFUNDED"] };

async function readOrders(tx: Prisma.TransactionClient, from: Date, until: Date, now: Date) {
  const deliveryHistory = { fromStatus: { in: [...deliveryHistorySources] }, toStatus: "DELIVERED", createdAt: { lte: now } } satisfies Prisma.OrderHistoryWhereInput;
  const normalDeliveredShipment = { status: { in: ["DELIVERED", "RETURNED"] }, idempotencyKey: { not: { startsWith: "parcel:" } }, events: { some: { status: "DELIVERED", occurredAt: { lte: now } } } };
  const funded = {
    currency: "INR", status: { in: ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"] }, verifiedAt: { not: null, lte: now }, gatewayTransactionId: { not: null },
  } satisfies Prisma.PaymentWhereInput;
  const codWhere = {
    payments: { none: {} }, addressSnapshot: { path: "$.paymentMethod", equals: "cod" }, status: deliveredStatuses,
    OR: [{ history: { some: deliveryHistory } }, { shipments: { some: normalDeliveredShipment } }],
  } satisfies Prisma.OrderWhereInput;
  const orders = await tx.order.findMany({
    where: { currency: "INR", createdAt: { gte: from, lt: until, lte: now }, status: { notIn: ["CANCELLED", "FAILED"] },
      OR: [{ payments: { some: funded } }, codWhere], items: { some: {} },
    },
    take: orderLimit + 1,
    select: { id: true, createdAt: true, total: true,
      payments: { where: funded, distinct: ["amount", "gatewayTransactionId"], select: { amount: true, gatewayTransactionId: true } },
    },
  });
  if (orders.length > orderLimit) throw new AppError(422, "MERCHANDISE_ORDER_LIMIT", "More than 5,000 orders qualify across these periods. Choose a shorter date range.");
  return orders.flatMap<{ id: string; createdAt: Date; payment: "COD" | "GATEWAY" }>(({ id, createdAt, total, payments }) => {
    if (!payments.length) return [{ id, createdAt, payment: "COD" }];
    if (!payments.some(payment => payment.amount.equals(total) && payment.gatewayTransactionId?.trim())) return [];
    return [{ id, createdAt, payment: "GATEWAY" }];
  });
}

async function readPerformance(tx: Prisma.TransactionClient, query: MerchandisePerformanceQuery, now: Date): Promise<MerchandisePerformance> {
  const previous = previousPeriod(query);
  const from = orderExportDates(previous).from!;
  const currentDates = orderExportDates(query);
  const orders = await readOrders(tx, from, currentDates.until!, now);
  const orderById = new Map(orders.map(order => [order.id, order]));
  const items = orders.length ? await tx.orderItem.findMany({
    where: { orderId: { in: orders.map(order => order.id) }, quantity: { gt: 0 }, unitPrice: { gte: 0 } },
    take: lineLimit + 1,
    select: { id: true, orderId: true, name: true, quantity: true, unitPrice: true,
      variant: { select: { productId: true, product: { select: { category: { select: { id: true, name: true } } } } } },
    },
  }) : [];
  if (items.length > lineLimit) throw new AppError(422, "MERCHANDISE_LINE_LIMIT", "More than 40,000 item lines qualify. Choose a shorter date range.");

  const totals = { current: periodTotals(), previous: periodTotals() };
  const ranks = new Map<string, { name: string; collection: string; nameTimestamp: number; nameItemId: string; current: ReturnType<typeof empty>; previous: ReturnType<typeof empty> }>();
  const counted = new Set<string>();
  for (const item of items) {
    const order = orderById.get(item.orderId)!;
    const timestamp = order.createdAt.getTime();
    const period = timestamp >= currentDates.from!.getTime() ? "current" : "previous";
    const total = totals[period];
    if (!counted.has(order.id)) {
      counted.add(order.id);
      total.orders += 1;
      total[order.payment === "COD" ? "codOrders" : "gatewayOrders"] += 1;
    }
    const gross = BigInt(item.unitPrice.mul(100).toFixed(0)) * BigInt(item.quantity);
    total.grossMinor += gross;
    total.units += item.quantity;

    const category = item.variant.product.category;
    const id = query.group === "COLLECTION" ? category.id : item.variant.productId;
    const name = query.group === "COLLECTION" ? category.name : item.name;
    const row = ranks.get(id) ?? { name, collection: category.name, nameTimestamp: timestamp, nameItemId: item.id, current: empty(), previous: empty() };
    if (timestamp > row.nameTimestamp || (timestamp === row.nameTimestamp && item.id > row.nameItemId)) {
      row.name = name;
      row.nameTimestamp = timestamp;
      row.nameItemId = item.id;
    }
    row[period].grossMinor += gross;
    row[period].units += item.quantity;
    ranks.set(id, row);
  }

  const measure = query.rank === "GROSS" ? "grossMinor" : "units";
  const sorted = [...ranks.entries()].sort(([leftId, left], [rightId, right]) => {
    if (left.current[measure] === right.current[measure]) return left.name.localeCompare(right.name, "en-IN") || leftId.localeCompare(rightId);
    const higher = left.current[measure] > right.current[measure];
    return higher === (query.direction === "TOP") ? -1 : 1;
  });
  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const page = Math.min(query.page, pages);
  const start = (page - 1) * pageSize;
  return { currency: "INR", current: { from: query.from, to: query.to, ...summary(totals.current) satisfies MerchandiseMetrics },
    previous: { ...previous, ...summary(totals.previous) }, group: query.group, page, pages, total: sorted.length,
    rows: sorted.slice(start, start + pageSize).map(([id, row]) => ({ id, name: row.name, collection: row.collection,
      current: summary(row.current), previous: summary(row.previous),
    })),
  };
}

export function readMerchandisePerformance(db: PrismaClient, query: MerchandisePerformanceQuery) {
  return db.$transaction(tx => readPerformance(tx, query, new Date()), { isolationLevel: "RepeatableRead" });
}
