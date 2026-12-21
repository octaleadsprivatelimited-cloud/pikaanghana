import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { reportFormats, reportGroups, type AnalysisMetrics, type AnalysisQuery, type AnalysisResult, type ReportGroup } from "./commerce-analysis-contract.js";
import { historyOrderChannel, initialOrderChannels, orderChannels } from "./admin-order-view-contract.js";
import { deliveryHistorySources } from "./return-deadline.js";
import { notificationObject } from "./email-template-safety.js";
import { matchingCollectionProducts } from "./managed-collections.js";
import { orderExportDates } from "./orders-export.js";
import { decimalMinor, remainingOrderCost } from "./historical-order-cost.js";
import { capturedPaymentReference, indiaCalendarDate } from "./store-performance.js";

const day = 86_400_000;
const orderLimit = 5_000;
const maxLines = 30_000;
const group = z.enum(Object.keys(reportGroups) as ReportGroup[]);
const format = z.enum(Object.keys(reportFormats) as (keyof typeof reportFormats)[]);
const dates = { from: z.iso.date(), to: z.iso.date(), group: group.default("DAY") };
const validRange = (input: AnalysisQuery) => input.from >= "2000-01-01" && input.to <= indiaCalendarDate(new Date()) &&
  input.from <= input.to && Date.parse(input.to) - Date.parse(input.from) < 731 * day;
export const analysisQuery = z.object(dates).strict().refine(validRange, "Choose up to 731 valid India-time dates.");
export const analysisExportQuery = z.object({ ...dates, format }).strict().refine(validRange, "Choose up to 731 valid India-time dates.");
export const analysisScheduleInput = z.object({ label: z.string().trim().min(2).max(60), group, format, cadence: z.enum(["DAILY", "WEEKLY"]), active: z.boolean().default(true) }).strict();

const acceptedPayments = ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"] as const;
const deliveredStatuses = ["DELIVERED", "RETURN_REQUESTED", "RETURN_APPROVED", "RETURNED", "REFUND_PENDING", "REFUNDED"] as const;
const deliveryHistory = { toStatus: "DELIVERED", fromStatus: { in: [...deliveryHistorySources] } } satisfies Prisma.OrderHistoryWhereInput;
const deliveryShipment = {
  idempotencyKey: { not: { startsWith: "parcel:" } }, status: { in: ["DELIVERED", "RETURNED", "COLLECTED"] },
  events: { some: { status: { in: ["DELIVERED", "COLLECTED"] } } },
} satisfies Prisma.ShipmentWhereInput;

const orderSelect = {
  id: true, status: true, createdAt: true, userId: true, subtotal: true, tax: true, discount: true, shipping: true, total: true, addressSnapshot: true,
  coupon: { select: { code: true } }, sourceDraft: { select: { id: true } },
  history: { where: { OR: [deliveryHistory, { fromStatus: null, source: { in: Object.keys(initialOrderChannels) } }] }, select: { source: true, toStatus: true } },
  shipments: { where: deliveryShipment, select: { id: true }, take: 1 },
  payments: { where: { currency: "INR" }, select: { amount: true, status: true, provider: true, verifiedAt: true, externalId: true, gatewayTransactionId: true, refunds: { where: { status: "SUCCEEDED" }, select: { amount: true } } } },
} satisfies Prisma.OrderSelect;
type Order = Prisma.OrderGetPayload<{ select: typeof orderSelect }>;
const lineSelect = {
  id: true, orderId: true, name: true, quantity: true, unitPrice: true, unitCostSnapshot: true, attributes: true,
  returnItems: { where: { returnRequest: { status: "REFUNDED" } }, select: { restocked: true } },
  variant: { select: { productId: true, product: { select: { category: { select: { id: true, name: true } } } } } },
} satisfies Prisma.OrderItemSelect;
type Item = Prisma.OrderItemGetPayload<{ select: typeof lineSelect }>;

function confirmed(order: Order) {
  if (order.status === "FAILED" || order.status === "CANCELLED") return { kind: "pending" as const };
  const snapshot = notificationObject(order.addressSnapshot);
  const total = decimalMinor(order.total);
  if (total < 0n) return { kind: "invalid" as const };
  const cod = snapshot.paymentMethod === "cod" && !order.payments.length && deliveredStatuses.some(status => status === order.status) &&
    (order.shipments.length > 0 || order.history.some(entry => entry.toStatus === "DELIVERED"));
  let refund = 0n;
  if (cod) {
    const amount = notificationObject(snapshot.manualReimbursement).amount;
    if (typeof amount === "number" && Number.isFinite(amount)) refund = BigInt(Math.round(amount * 100));
  } else {
    const reference = (payment: Order["payments"][number]) => capturedPaymentReference(order.id, payment);
    const verified = order.payments.filter(payment => acceptedPayments.some(status => status === payment.status) && reference(payment));
    if (!verified.length) return { kind: "pending" as const };
    if (new Set(verified.map(payment => `${payment.provider}:${reference(payment)}`)).size !== verified.length ||
        verified.reduce((sum, payment) => sum + decimalMinor(payment.amount), 0n) !== total) return { kind: "invalid" as const };
    for (const payment of verified) {
      const amount = payment.refunds.reduce((sum, value) => sum + decimalMinor(value.amount), 0n);
      if (amount < 0n || amount > decimalMinor(payment.amount) || payment.status === "REFUNDED" && amount !== decimalMinor(payment.amount))
        return { kind: "invalid" as const };
      refund += amount;
    }
  }
  if (refund > total || refund < 0n || order.status === "REFUNDED" && refund !== total) return { kind: "invalid" as const };
  return { kind: "accepted" as const, total, refund };
}

function allocate(amount: bigint, weights: bigint[]) {
  const denominator = weights.reduce((total, weight) => total + weight, 0n);
  if (!denominator) return weights.map((_, index) => index === 0 ? amount : 0n);
  let running = 0n, sent = 0n;
  return weights.map(weight => {
    running += weight;
    const cumulative = amount * running / denominator;
    const next = cumulative - sent;
    sent = cumulative;
    return next;
  });
}

const empty = () => ({
  orders: new Set<string>(), buyers: new Map<string, number>(), units: 0, gross: 0n, discounts: 0n, refund: 0n, merchandiseRefund: 0n, revenue: 0n, shipping: 0n, tax: 0n, cost: 0n,
  missingCostUnits: 0, evidenceReview: 0, notYetRecognized: 0, stockOnHand: 0, stockReserved: 0, stockAvailable: 0,
});
type Totals = ReturnType<typeof empty>;
type Money = Pick<Totals, "gross" | "discounts" | "refund" | "merchandiseRefund" | "revenue" | "shipping" | "tax" | "cost" | "missingCostUnits" | "units">;
const zeroMoney: Money = { gross: 0n, discounts: 0n, refund: 0n, merchandiseRefund: 0n, revenue: 0n, shipping: 0n, tax: 0n, cost: 0n, missingCostUnits: 0, units: 0 };
function collect(total: Totals, order: Order, values: Money) {
  if (order.userId && !total.orders.has(order.id)) total.buyers.set(order.userId, (total.buyers.get(order.userId) ?? 0) + 1);
  total.orders.add(order.id);
  total.gross += values.gross; total.discounts += values.discounts; total.refund += values.refund; total.merchandiseRefund += values.merchandiseRefund;
  total.revenue += values.revenue; total.shipping += values.shipping; total.tax += values.tax; total.cost += values.cost;
  total.missingCostUnits += values.missingCostUnits; total.units += values.units;
}
const region = (value: unknown) => typeof value === "string" && /^[\p{L}\p{M} .,&()-]{2,100}$/u.test(value.trim()) ? value.trim() : "";
const field = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9_:.\- ]{1,100}$/.test(value) ? value : "";
function dimensions(order: Order, group: ReportGroup) {
  const snapshot = notificationObject(order.addressSnapshot), address = notificationObject(snapshot.shipping), delivery = notificationObject(snapshot.shippingSelection);
  switch (group) {
    case "DAY": return indiaCalendarDate(order.createdAt);
    case "LOCATION": return [region(address.country), region(address.state), region(address.city)].filter(Boolean).join(" · ") || "Unrecorded location";
    case "CHANNEL": {
      const channel = historyOrderChannel(order.history.map(entry => entry.source), Boolean(order.sourceDraft));
      return channel === "UNKNOWN" ? "Unrecorded channel" : orderChannels[channel];
    }
    case "CUSTOMER": return order.userId || "Guest / redacted";
    case "ACQUISITION": {
      const campaign = notificationObject(snapshot.campaign);
      return field(campaign.source) && field(campaign.tag) ? [field(campaign.source), field(campaign.medium), field(campaign.tag)].filter(Boolean).join(" · ") : "Direct / unrecorded";
    }
    case "DISCOUNT": {
      const discounts = notificationObject(snapshot.discounts);
      const sources = [order.coupon?.code, Number(discounts.onlinePayment) > 0 && "Online payment offer", Number(discounts.automatic) > 0 && "Automatic discount"].filter(Boolean);
      if (sources.length) return sources.join(" + ");
      return decimalMinor(order.discount) > 0n ? "Other recorded discount" : "No discount";
    }
    case "SHIPPING": return [field(delivery.provider), field(delivery.service)].filter(Boolean).join(" · ") || "Unrecorded service";
    case "STATUS": return order.status;
    default: return "Other";
  }
}

function amountAt(value: unknown): bigint | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : typeof value === "string" && /^\d{1,15}$/.test(value) ? BigInt(value) : null;
}

function originalIncludedTax(gst: Record<string, unknown>): bigint | null {
  if (gst.pricing !== "INCLUSIVE" || !Array.isArray(gst.lines) || !gst.lines.length) return null;
  let included = 0n;
  for (const entry of gst.lines) {
    const line = notificationObject(entry), listed = amountAt(line.listedMinor);
    const rate = typeof line.rate === "number" && line.rate >= 0 && line.rate <= 100 ? Math.round(line.rate * 100) : null;
    if (listed === null || rate === null) return null;
    const divisor = 10000n + BigInt(rate);
    included += (listed * BigInt(rate) + divisor / 2n) / divisor;
  }
  return included;
}

function buildMoney(order: Order, recognized: Extract<ReturnType<typeof confirmed>, { kind: "accepted" }>, items: Item[]) {
  const snapshot = notificationObject(order.addressSnapshot), gst = notificationObject(snapshot.gst);
  const includedTax = amountAt(gst.includedTaxMinor) ?? 0n;
  const originalTax = originalIncludedTax(gst) ?? includedTax;
  const gross = decimalMinor(order.subtotal) - originalTax;
  const shipping = decimalMinor(order.shipping);
  const reportedTax = decimalMinor(order.tax) + includedTax;
  const discount = decimalMinor(order.discount) - (originalTax - includedTax);
  const netBefore = gross - discount;
  if (netBefore < 0n || reportedTax < 0n || shipping < 0n || discount < 0n) return null;
  const merchandiseRefund = recognized.total > 0n ? recognized.refund * netBefore / recognized.total : 0n;
  const values: Money = { ...zeroMoney, gross, discounts: discount, refund: recognized.refund, merchandiseRefund,
    revenue: recognized.total - recognized.refund, shipping, tax: reportedTax };
  const weights = items.map(item => decimalMinor(item.unitPrice) * BigInt(item.quantity));
  if (!items.length) { values.missingCostUnits = 1; return { values, parts: [] }; }
  const rewards = [gross, discount, recognized.refund, merchandiseRefund, values.revenue, shipping, reportedTax].map(amount => allocate(amount, weights));
  const parts = items.map((item, index) => {
    const recovered = item.returnItems.reduce((count, row) => count + row.restocked, 0);
    const cost = remainingOrderCost(item.quantity, item.unitCostSnapshot, item.attributes, recovered);
    values.cost += cost.known; values.missingCostUnits += cost.missingUnits; values.units += item.quantity;
    return {
      gross: rewards[0]![index]!, discounts: rewards[1]![index]!, refund: rewards[2]![index]!, merchandiseRefund: rewards[3]![index]!,
      revenue: rewards[4]![index]!, shipping: rewards[5]![index]!, tax: rewards[6]![index]!, cost: cost.known, missingCostUnits: cost.missingUnits, units: item.quantity,
    } satisfies Money;
  });
  return { values, parts };
}

function view(data: Totals, earlier: Set<string>, suppressProfit = false): AnalysisMetrics {
  const net = data.gross - data.discounts - data.merchandiseRefund;
  const known = data.missingCostUnits === 0 && !suppressProfit;
  const buyerIds = [...data.buyers.keys()];
  return { orders: data.orders.size, units: data.units, grossMinor: String(data.gross), discountMinor: String(data.discounts), merchandiseRefundMinor: String(data.merchandiseRefund),
    netSalesMinor: String(net), refundMinor: String(data.refund), revenueMinor: String(data.revenue), shippingMinor: String(data.shipping), taxMinor: String(data.tax),
    costMinor: known ? String(data.cost) : null, grossProfitMinor: known ? String(net - data.cost) : null,
    missingCostUnits: data.missingCostUnits, evidenceReview: data.evidenceReview, notYetRecognized: data.notYetRecognized,
    stockOnHand: data.stockOnHand, stockReserved: data.stockReserved, stockAvailable: data.stockAvailable,
    firstTimeBuyers: buyerIds.filter(id => !earlier.has(id)).length,
    repeatBuyers: buyerIds.filter(id => earlier.has(id) || (data.buyers.get(id) ?? 0) > 1).length, purchaserCount: buyerIds.length,
  };
}

const iso = (timestamp: number) => new Date(timestamp).toISOString().slice(0, 10);
const preceding = (query: AnalysisQuery) => {
  const start = Date.parse(query.from), end = Date.parse(query.to);
  return { from: iso(start - (end - start + day)), to: iso(start - day) };
};

async function readAnalysis(tx: Prisma.TransactionClient, query: AnalysisQuery): Promise<AnalysisResult> {
  const previous = preceding(query);
  const from = orderExportDates(previous).from!, current = orderExportDates(query).from!, until = orderExportDates(query).until!;
  const orders = await tx.order.findMany({ where: { currency: "INR", createdAt: { gte: from, lt: until } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: orderSelect, take: orderLimit + 1 });
  if (orders.length > orderLimit) throw new AppError(422, "ANALYSIS_ORDER_LIMIT", "Choose a period with at most 5,000 combined orders.");
  const accepted = orders.filter(order => confirmed(order).kind === "accepted");
  const items = accepted.length ? await tx.orderItem.findMany({ where: { orderId: { in: accepted.map(order => order.id) } }, select: lineSelect, orderBy: { id: "asc" }, take: maxLines + 1 }) : [];
  if (items.length > maxLines) throw new AppError(422, "ANALYSIS_LINE_LIMIT", "Choose a period with fewer than 30,001 combined order items.");

  const ids = [...new Set(accepted.flatMap(order => order.userId ? [order.userId] : []))];
  const history = ids.length ? await tx.order.findMany({ where: { userId: { in: ids }, currency: "INR", createdAt: { lt: from },
    OR: [{ payments: { some: { verifiedAt: { not: null }, status: { in: [...acceptedPayments] } } } }, { OR: [{ history: { some: deliveryHistory } }, { shipments: { some: deliveryShipment } }] }],
  }, select: orderSelect, take: orderLimit + 1 }) : [];
  if (history.length > orderLimit) throw new AppError(422, "ANALYSIS_HISTORY_LIMIT", "Choose a period with fewer purchasing accounts for the cohort and lifetime calculation.");
  const historicalAccepted = history.filter(order => confirmed(order).kind === "accepted");
  const past = new Set(historicalAccepted.flatMap(order => order.userId ? [order.userId] : []));
  const currentPast = new Set([...past, ...accepted.flatMap(order => order.userId && order.createdAt < current ? [order.userId] : [])]);

  const collectionMap = new Map<string, Array<{ id: string; title: string }>>();
  if (query.group === "COLLECTION" && items.length) {
    const products = [...new Set(items.map(item => item.variant.productId))];
    const collections = await tx.managedCollection.findMany({ where: { status: "ACTIVE" }, select: { id: true, title: true }, orderBy: { id: "asc" }, take: 50 });
    for (const collection of collections) {
      for (const product of await matchingCollectionProducts(tx, [collection.id], products)) {
        const list = collectionMap.get(product) ?? [];
        list.push(collection);
        collectionMap.set(product, list);
      }
    }
  }
  const totals = { current: empty(), previous: empty() };
  const grouped = new Map<string, { label: string; current: Totals; previous: Totals }>();
  const bucket = (key: string, label = key) => {
    const value = grouped.get(key) ?? { label, current: empty(), previous: empty() };
    grouped.set(key, value);
    return value;
  };
  const itemsByOrder = new Map<string, Item[]>();
  for (const item of items) {
    const rows = itemsByOrder.get(item.orderId) ?? [];
    rows.push(item);
    itemsByOrder.set(item.orderId, rows);
  }
  const split = query.group === "PRODUCT" || query.group === "CATEGORY" || query.group === "COLLECTION";
  for (const order of orders) {
    const at = order.createdAt >= current ? "current" : "previous";
    const count = totals[at];
    const row = !split && query.group !== "INVENTORY" ? bucket(dimensions(order, query.group))[at] : undefined;
    const evidence = confirmed(order);
    if (evidence.kind !== "accepted") {
      const key = evidence.kind === "invalid" ? "evidenceReview" : "notYetRecognized";
      count[key]++;
      if (row) row[key]++;
      continue;
    }
    const orderItems = itemsByOrder.get(order.id) ?? [];
    const money = buildMoney(order, evidence, orderItems);
    if (!money) { count.evidenceReview++; if (row) row.evidenceReview++; continue; }
    collect(count, order, money.values);
    if (row) collect(row, order, money.values);
    if (split && !orderItems.length) collect(bucket("UNASSIGNED", "Unassigned order lines")[at], order, money.values);
    if (!split) continue;
    orderItems.forEach((item, index) => {
      const part = money.parts[index]!;
      if (query.group === "PRODUCT") collect(bucket(item.variant.productId, item.name)[at], order, part);
      else if (query.group === "CATEGORY") {
        const category = item.variant.product.category;
        collect(bucket(category.id, category.name)[at], order, part);
      } else {
        const collections = collectionMap.get(item.variant.productId) ?? [{ id: "UNASSIGNED", title: "Outside current collections" }];
        for (const collection of collections) collect(bucket(collection.id, collection.title)[at], order, part);
      }
    });
  }

  if (query.group === "INVENTORY") {
    const inventory = await tx.inventory.findMany({ where: { variant: { active: true, product: { deletedAt: null } } }, take: orderLimit + 1,
      select: { onHand: true, reserved: true, variant: { select: { sku: true } } }, orderBy: { variantId: "asc" } });
    if (inventory.length > orderLimit) throw new AppError(422, "ANALYSIS_INVENTORY_LIMIT", "Use the paginated inventory workspace for more than 5,000 variants.");
    for (const { onHand, reserved, variant } of inventory) {
      const available = Math.max(0, onHand - reserved);
      const item = bucket(variant.sku).current;
      item.stockOnHand += onHand; item.stockReserved += reserved; item.stockAvailable += available;
      totals.current.stockOnHand += onHand; totals.current.stockReserved += reserved; totals.current.stockAvailable += available;
    }
  }

  const buyerSet = new Set(totals.current.buyers.keys());
  const realized = [...accepted, ...historicalAccepted].reduce((sum, order) => {
    const payment = confirmed(order);
    return payment.kind === "accepted" && order.userId && buyerSet.has(order.userId) ? sum + payment.total - payment.refund : sum;
  }, 0n);
  const inventoryLive = query.group === "INVENTORY";
  return { query, previous, current: view(totals.current, currentPast, inventoryLive), prior: view(totals.previous, past, inventoryLive),
    rows: [...grouped.entries()].sort(([left], [right]) => left.localeCompare(right, "en-IN")).map(([key, row]) => ({
      key, label: row.label, current: view(row.current, currentPast, inventoryLive), previous: view(row.previous, past, inventoryLive),
    })), currentMembership: query.group === "COLLECTION", inventoryLive, realizedLifetimeMinor: buyerSet.size ? String(realized) : null, affectedBuyers: buyerSet.size,
  };
}

export function readCommerceAnalysis(db: PrismaClient, query: AnalysisQuery) {
  return db.$transaction(tx => readAnalysis(tx, query), { isolationLevel: "RepeatableRead", timeout: 25_000 });
}
