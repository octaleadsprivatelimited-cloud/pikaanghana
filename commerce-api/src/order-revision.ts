import { createHmac, timingSafeEqual } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { reviseOrderCost } from "./historical-order-cost.js";
import { freeDeliveryQualifies } from "./delivery-policy.js";
import { getManualDeliveryRates, deliveryRateExtras } from "./delivery-services.js";
import type { DeliveryRateExtras } from "./delivery-service-contract.js";
import type { ShippingRate } from "./contracts.js";
import { DevelopmentShippingProvider } from "./providers.js";
import { orderConfirmationId, orderConfirmationMessage } from "./order-confirmation.js";
import { notificationObject } from "./email-template-safety.js";
import type { StorefrontConfig } from "./storefront-config.js";

const address = z.object({
  line1: z.string().trim().min(3).max(200),
  line2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(2).max(100),
  state: z.string().trim().min(2).max(100),
  postalCode: z.string().regex(/^[1-9]\d{5}$/),
  country: z.literal("IN"),
}).strict();
const lines = z.array(z.object({ variantId: z.uuid(), quantity: z.number().int().min(1).max(20) }).strict()).min(1).max(100)
  .refine(values => new Set(values.map(line => line.variantId)).size === values.length, "Each variant can only be selected once.");
const revision = z.number().int().min(0).max(2_000_000_000);

export const orderRevisionParams = z.object({ id: z.uuid() });
export const orderItemSearch = z.object({ q: z.string().trim().min(2).max(100) }).strict();
export const orderRevisionInput = z.object({
  revision,
  contact: z.object({ name: z.string().trim().min(2).max(100), email: z.email().max(254), phone: z.string().trim().regex(/^(?:\+91)?[6-9]\d{9}$/) }).strict(),
  shipping: address,
  billing: address.optional(),
  lines,
  service: z.string().trim().min(1).max(120).optional(),
  discountMinor: z.number().int().min(0).max(9_999_999_999).optional(),
  reason: z.enum(["CUSTOMER_REQUEST", "CORRECT_ORDER", "ITEM_UNAVAILABLE", "DELIVERY_CHANGED"]),
}).strict();
export const orderRevisionApply = orderRevisionInput.extend({
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  requestId: z.uuid(),
});
export const orderBulkInput = z.object({
  action: z.enum(["ARCHIVE", "RESTORE", "PROCESSING", "PACKED"]),
  orders: z.array(z.object({ id: z.uuid(), revision }).strict()).min(1).max(25)
    .refine(rows => new Set(rows.map(row => row.id)).size === rows.length, "Select each order once."),
}).strict();

type Revision = z.infer<typeof orderRevisionInput>;
type RevisionApply = z.infer<typeof orderRevisionApply>;
type Context = { settings: StorefrontConfig; allowDevelopment: boolean; canDiscount: boolean; secret: string };
type Reader = Prisma.TransactionClient;
const commitReason = "ORDER_COMMITTED";
const restockReason = "ORDER_EDIT_RESTOCK";
const moneyMinor = (value: unknown) => Math.round(Number(value) * 100);
const shippingBlocked = () => new AppError(409, "ORDER_DELIVERY_NOT_EDITABLE", "Change delivery on local/manual COD orders with a supported rate.");
const stale = () => new AppError(409, "ORDER_REVISION_CHANGED", "The order, stock or rates changed. Review an updated estimate before saving.");
type DeliveryOption = DeliveryRateExtras & { provider: string; service: string; label: string; etaDays: number; etaMinDays?: number; quotedAmount: number; chargedAmount: number; currency: string };

const includeOrder = {
  items: { orderBy: [{ sku: "asc" }, { id: "asc" }] },
  _count: { select: { payments: true, shipments: true, returns: true, codRemittanceEntries: true } },
} satisfies Prisma.OrderInclude;

export async function searchOrderVariants(db: PrismaClient, query: string) {
  const filter = query.replace(/[\\%_]/g, "\\$&");
  const variants = await db.productVariant.findMany({
    where: { active: true, product: { status: "ACTIVE", deletedAt: null },
      OR: [{ sku: { contains: filter } }, { title: { contains: filter } }, { product: { name: { contains: filter } } }],
      inventory: { is: { onHand: { gt: db.inventory.fields.reserved } } },
    },
    select: { id: true, sku: true, title: true, price: true, product: { select: { name: true } }, inventory: { select: { onHand: true, reserved: true } } },
    orderBy: [{ sku: "asc" }, { id: "asc" }], take: 30,
  });
  return variants.map(({ product, inventory, price, ...item }) => ({ ...item, name: product.name, price: Number(price), available: inventory!.onHand - inventory!.reserved }));
}

export function mayEditPlacedOrder(input: { status: string; currency?: string; paymentMethod?: string; shipmentCount?: number; archived?: boolean; redacted?: boolean; provider?: string }) {
  return ["CONFIRMED", "PROCESSING"].includes(input.status) && (input.currency ?? "INR") === "INR" &&
    input.paymentMethod === "cod" && !input.shipmentCount && !input.archived && !input.redacted &&
    (input.provider === "manual" || input.provider === "development");
}

async function proposal(tx: Reader, orderId: string, input: Revision, context: Context) {
  const order = await tx.order.findUnique({ where: { id: orderId }, include: includeOrder });
  if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
  const snapshot = notificationObject(order.addressSnapshot);
  if (snapshot.gst) throw new AppError(409, "ORDER_FISCAL_EDIT_REVIEW", "GST-invoiced orders require a documented adjustment. Open the invoice or confirmed refund records.");
  const existingDelivery = notificationObject(snapshot.shippingSelection);
  if (!mayEditPlacedOrder({ status: order.status, currency: order.currency, paymentMethod: String(snapshot.paymentMethod ?? ""),
    shipmentCount: order._count.shipments, archived: Boolean(order.archivedAt), redacted: Boolean(snapshot.redacted), provider: String(existingDelivery.provider ?? "") }) ||
    order._count.payments || order._count.returns || order._count.codRemittanceEntries)
    throw new AppError(409, "ORDER_NOT_EDITABLE", "This order has progressed past eligible COD editing or needs a separate financial review.");
  if (input.revision !== order.workspaceRevision) throw stale();
  if (order.items.length < 1 || order.items.length > 100) throw new AppError(409, "ORDER_ITEM_LIMIT", "This order needs manual review before editing.");
  const before = new Map(order.items.map(item => [item.variantId, item]));
  if (before.size !== order.items.length) throw new AppError(409, "ORDER_ITEMS_NEED_REVIEW", "This order has repeated item lines and needs review before editing.");
  const requested = new Map(input.lines.map(line => [line.variantId, line.quantity]));
  const ids = [...new Set([...before.keys(), ...requested.keys()])].sort();
  const variants = await tx.productVariant.findMany({
    where: { id: { in: ids } },
    include: { product: true, inventory: true },
  });
  if (variants.length !== ids.length || variants.some(variant => !variant.inventory))
    throw new AppError(409, "INVENTORY_NOT_FOUND", "An affected item has no inventory record.");
  const movements = await tx.inventoryMovement.groupBy({
    by: ["inventoryId"], where: { referenceId: orderId, reason: { in: [commitReason, restockReason] }, inventoryId: { in: variants.map(variant => variant.inventory!.id) } },
    _sum: { quantity: true },
  });
  const committed = new Map(movements.map(row => [row.inventoryId, -(row._sum.quantity || 0)]));
  const byVariant = new Map(variants.map(variant => [variant.id, variant]));
  const changes = ids.flatMap(variantId => {
    const variant = byVariant.get(variantId)!;
    const previous = before.get(variantId);
    const prior = previous?.quantity || 0;
    const inventoryTracked = previous?.inventoryTracked ?? variant.inventory!.tracked;
    if ((committed.get(variant.inventory!.id) || 0) !== (inventoryTracked ? prior : 0))
      throw new AppError(409, "ORDER_STOCK_NEEDS_REVIEW", "The existing order does not have a matching committed stock ledger.");
    const delta = (requested.get(variantId) || 0) - prior;
    if (delta && inventoryTracked !== variant.inventory!.tracked)
      throw new AppError(409, "ORDER_TRACKING_CHANGED", "Inventory tracking changed since this item was placed. Review its quantity separately.");
    if (delta > 0 && (!variant.active || variant.product.status !== "ACTIVE" || variant.product.deletedAt))
      throw new AppError(409, "PRODUCT_UNAVAILABLE", "A product option you selected is no longer available.");
    if (inventoryTracked && delta > variant.inventory!.onHand - variant.inventory!.reserved)
      throw new AppError(409, "INSUFFICIENT_STOCK", `Insufficient stock for ${variant.sku}.`);
    return delta ? [{ variantId, delta, inventoryId: inventoryTracked ? variant.inventory!.id : null }] : [];
  });
  if (order.couponId && changes.length && input.discountMinor === undefined)
    throw new AppError(409, "ORDER_COUPON_REVIEW_REQUIRED", "Review and set an explicit revised discount when editing items on an order with a coupon.");
  if (input.discountMinor !== undefined && !context.canDiscount)
    throw new AppError(403, "ORDER_DISCOUNT_FORBIDDEN", "Permission to change order discounts is required.");
  const nextLines = input.lines.map(({ variantId, quantity }) => {
    const variant = byVariant.get(variantId)!;
    const previous = before.get(variantId);
    const unitMinor = moneyMinor(previous?.unitPrice ?? variant.price);
    const persistedTax = notificationObject(previous?.attributes).orderTaxMinorPerUnit;
    const taxMinorPerUnit = typeof persistedTax === "number" && Number.isFinite(persistedTax) && persistedTax >= 0 ? persistedTax
      : previous ? moneyMinor(previous.tax) / previous.quantity : unitMinor * Number(variant.product.taxRate) / 100;
    const taxMinor = previous?.quantity === quantity ? moneyMinor(previous.tax) : Math.round(taxMinorPerUnit * quantity);
    return { variantId, productId: variant.product.id, quantity, name: previous?.name ?? variant.product.name, title: variant.title, sku: previous?.sku ?? variant.sku, unitMinor, taxMinor, taxMinorPerUnit, unitCostSnapshot: variant.unitCost,
      inventoryTracked: previous?.inventoryTracked ?? variant.inventory!.tracked,
      weightGrams: variant.weightGrams, packageLengthMm: variant.packageLengthMm, packageWidthMm: variant.packageWidthMm, packageHeightMm: variant.packageHeightMm,
    };
  });
  const subtotalMinor = nextLines.reduce((sum, line) => sum + line.unitMinor * line.quantity, 0);
  const revisedLineTaxMinor = nextLines.reduce((sum, line) => sum + line.taxMinor, 0);
  // Original checkout rounds total tax once, while MySQL also rounds each saved line.
  // Keep the recorded total for unchanged items and recompute after a basket edit.
  const taxMinor = changes.length ? revisedLineTaxMinor : moneyMinor(order.tax);
  const weightGrams = nextLines.reduce((sum, line) => sum + line.weightGrams * line.quantity, 0);
  const discountMinor = input.discountMinor ?? moneyMinor(order.discount);
  if (discountMinor > subtotalMinor) throw new AppError(422, "ORDER_DISCOUNT_EXCEEDS_SUBTOTAL", "The revised discount cannot exceed the item subtotal.");
  const previousShip = notificationObject(snapshot.shipping);
  const sameRateContext = !changes.length && input.discountMinor === undefined && ["postalCode", "city", "state", "country"].every(key => input.shipping[key as keyof Revision["shipping"]] === previousShip[key]);
  const codFeeMinor = moneyMinor(snapshot.codFee ?? 0);
  if (!Number.isSafeInteger(codFeeMinor) || codFeeMinor < 0) throw new AppError(409, "ORDER_COD_FEE_INVALID", "The saved cash-on-delivery fee needs review.");
  const provider = String(existingDelivery.provider);
  const rateInput = {
    origin: "500001", destination: input.shipping.postalCode, city: input.shipping.city, state: input.shipping.state, country: input.shipping.country,
    cod: true, weightGrams, subtotal: subtotalMinor / 100, lines: nextLines,
  };
  const allowRates = provider === "manual" ? context.settings.manualDeliveryEnabled : context.allowDevelopment && provider === "development";
  const rates: ShippingRate[] = allowRates ? (provider === "manual" ? getManualDeliveryRates(context.settings, rateInput) : await new DevelopmentShippingProvider().rates(rateInput)) : [];
  const shippingOptions: DeliveryOption[] = rates.map(rate => ({
    ...deliveryRateExtras(rate), provider, service: rate.service, label: rate.label, etaDays: rate.etaDays, etaMinDays: rate.etaMinDays,
    quotedAmount: rate.amount.amount,
    chargedAmount: (rate.eligibleForFreeDelivery !== false && ((input.discountMinor === undefined && notificationObject(snapshot.discounts).couponFreeShipping === true) ||
      freeDeliveryQualifies(context.settings, subtotalMinor / 100))) ? 0 : rate.amount.amount,
    currency: rate.amount.currency,
  }));
  const currentOption: DeliveryOption = {
    ...existingDelivery as Partial<DeliveryRateExtras>,
    provider, service: String(existingDelivery.service ?? ""), label: String(existingDelivery.label ?? ""),
    etaDays: Number(existingDelivery.etaDays ?? 0), ...(existingDelivery.etaMinDays != null && { etaMinDays: Number(existingDelivery.etaMinDays) }),
    quotedAmount: Number(existingDelivery.quotedAmount ?? order.shipping), chargedAmount: Number(order.shipping), currency: "INR",
  };
  if (sameRateContext && currentOption.service) {
    const alternatives = shippingOptions.filter(rate => rate.service !== currentOption.service);
    shippingOptions.splice(0, shippingOptions.length, currentOption, ...alternatives);
  }
  const pickupEdit = currentOption.fulfillment === "PICKUP";
  if (pickupEdit && !sameRateContext) throw shippingBlocked();
  if (pickupEdit) shippingOptions.splice(0, shippingOptions.length, currentOption);
  else for (let index = shippingOptions.length - 1; index >= 0; index--) {
    if (shippingOptions[index]!.fulfillment === "PICKUP") shippingOptions.splice(index, 1);
  }
  if (!shippingOptions.length) throw shippingBlocked();
  const service = input.service || currentOption.service;
  const delivery = shippingOptions.find(rate => rate.service === service);
  const previewDelivery = delivery ?? (!input.service ? shippingOptions[0] : null);
  if (!previewDelivery) throw new AppError(422, "SHIPPING_SERVICE_UNAVAILABLE", "Choose an available delivery service for the revised order.");
  const { chargedAmount } = previewDelivery;
  const totalMinor = subtotalMinor + taxMinor + moneyMinor(chargedAmount) + codFeeMinor - discountMinor;
  if (totalMinor > 99_999_999_999 || totalMinor < 0) throw new AppError(422, "ORDER_TOTAL_LIMIT", "The revised order total is outside the supported range.");
  return { order, snapshot, before, changes, nextLines, subtotalMinor, taxMinor, discountMinor, weightGrams, selectedShipping: previewDelivery, shippingOptions, totalMinor, codFeeMinor };
}

function sign(context: Context, message: unknown) {
  return createHmac("sha256", context.secret).update(JSON.stringify(message)).digest("hex");
}

function toQuote(context: Context, input: Revision, plan: Awaited<ReturnType<typeof proposal>>) {
  const { order, changes, nextLines, subtotalMinor, taxMinor, discountMinor, weightGrams, selectedShipping, shippingOptions, totalMinor, codFeeMinor } = plan;
  return {
    orderId: order.id, revision: order.workspaceRevision, shipping: selectedShipping, shippingOptions,
    oldTotal: Number(order.total), subtotal: subtotalMinor / 100, tax: taxMinor / 100, discount: discountMinor / 100,
    total: totalMinor / 100, codFee: codFeeMinor / 100, stockChanges: changes.filter(change => change.inventoryId).map(({ variantId, delta }) => ({ variantId, delta })),
    fingerprint: sign(context, { orderId: order.id, status: order.status, updatedAt: order.updatedAt.toISOString(), input, nextLines, totalMinor, codFeeMinor, weightGrams, selectedShipping }),
  };
}

export async function previewPlacedOrder(db: PrismaClient, orderId: string, input: Revision, context: Context) {
  return db.$transaction(async tx => toQuote(context, input, await proposal(tx, orderId, input, context)), { isolationLevel: "RepeatableRead" });
}

export async function applyPlacedOrder(db: PrismaClient, orderId: string, actorId: string, body: RevisionApply, context: Context) {
  const { fingerprint, requestId, ...input } = body;
  const operationHash = sign(context, { orderId, actorId, body });
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${orderId} FOR UPDATE`;
    const previousEvent = await tx.orderHistory.findUnique({ where: { id: requestId }, select: { orderId: true, actorId: true, source: true, metadata: true } });
    if (previousEvent) {
      if (previousEvent.orderId !== orderId || previousEvent.actorId !== actorId || previousEvent.source !== "ADMIN_ORDER_EDIT" || notificationObject(previousEvent.metadata).operationHash !== operationHash)
        throw new AppError(409, "IDEMPOTENCY_CONFLICT", "This edit request was already used for another operation.");
      return { orderId, replayed: true };
    }
    const previousVariants = await tx.orderItem.findMany({ where: { orderId }, select: { variantId: true } });
    const inventoryIds = [...new Set([...input.lines, ...previousVariants].map(line => line.variantId))].sort();
    await tx.$queryRaw`SELECT id FROM \`ProductVariant\` WHERE id IN (${Prisma.join(inventoryIds)}) ORDER BY id LOCK IN SHARE MODE`;
    await tx.$queryRaw`SELECT id FROM \`Product\` WHERE id IN (SELECT productId FROM \`ProductVariant\` WHERE id IN (${Prisma.join(inventoryIds)})) ORDER BY id LOCK IN SHARE MODE`;
    await tx.$queryRaw`SELECT id FROM \`Inventory\` WHERE variantId IN (${Prisma.join(inventoryIds)}) ORDER BY variantId FOR UPDATE`;
    const plan = await proposal(tx, orderId, input, context);
    const quote = toQuote(context, input, plan);
    if (!timingSafeEqual(Buffer.from(quote.fingerprint, "hex"), Buffer.from(fingerprint, "hex"))) throw stale();
    for (const { variantId, delta, inventoryId } of plan.changes) {
      if (!inventoryId) continue;
      const changed = delta > 0
        ? await tx.$executeRaw`UPDATE \`Inventory\` SET onHand = onHand - ${delta}, version = version + 1 WHERE id = ${inventoryId} AND onHand - reserved >= ${delta}`
        : await tx.$executeRaw`UPDATE \`Inventory\` SET onHand = onHand - ${delta}, version = version + 1 WHERE id = ${inventoryId}`;
      if (changed !== 1) throw stale();
      await tx.inventoryMovement.create({ data: { inventoryId, quantity: -delta, reason: delta > 0 ? commitReason : restockReason, referenceId: orderId,
        idempotencyKey: `edit:${requestId}:${variantId}` } });
    }
    const desiredIds = new Set(plan.nextLines.map(({ variantId }) => variantId));
    const removed = plan.order.items.filter(item => !desiredIds.has(item.variantId)).map(item => item.id);
    if (removed.length) await tx.orderItem.deleteMany({ where: { orderId, id: { in: removed } } });
    for (const line of plan.nextLines) {
      const existing = plan.before.get(line.variantId);
      const { quantity, taxMinor, taxMinorPerUnit, variantId, sku, name, unitMinor, unitCostSnapshot } = line;
      const attributes = { ...notificationObject(existing?.attributes) as Prisma.InputJsonObject, orderTaxMinorPerUnit: taxMinorPerUnit };
      if (existing) {
        if (quantity !== existing.quantity) await tx.orderItem.update({ where: { id: existing.id }, data: { quantity, tax: taxMinor / 100,
          attributes: { ...attributes, historicalCostLots: reviseOrderCost(existing, quantity, unitCostSnapshot) },
        } });
      } else {
        await tx.orderItem.create({ data: { orderId, variantId, sku, name, attributes, quantity, unitPrice: unitMinor / 100, unitCostSnapshot, tax: taxMinor / 100,
          inventoryTracked: line.inventoryTracked } });
      }
    }
    if (plan.changes.length) await tx.orderPacking.updateMany({ where: { orderId }, data: { checks: {}, checkedAt: null, revision: { increment: 1 } } });
    const changesCoupon = input.discountMinor !== undefined;
    if (changesCoupon && plan.order.couponId) await tx.couponUsage.deleteMany({ where: { orderId } });
    const nextSnapshot: Prisma.InputJsonObject = {
      ...plan.snapshot as Prisma.InputJsonObject,
      contact: input.contact,
      shipping: input.shipping,
      billing: input.billing ?? input.shipping,
      shippingSelection: JSON.parse(JSON.stringify({ ...quote.shipping, quotedAt: new Date().toISOString() })),
      shippingWeightGrams: plan.weightGrams,
      ...(changesCoupon && { discounts: { coupon: 0, onlinePayment: 0, manualOrderDiscount: quote.discount } }),
      ...(plan.snapshot.codConfirmationRequired === true && { codConfirmation: null }),
    };
    const updated = await tx.order.update({ where: { id: orderId }, data: {
      subtotal: quote.subtotal, tax: quote.tax, shipping: quote.shipping.chargedAmount,
      discount: quote.discount, total: quote.total, addressSnapshot: nextSnapshot,
      workspaceRevision: { increment: 1 }, ...(changesCoupon && { couponId: null }),
    }, include: { items: true } });
    const confirmation = orderConfirmationMessage(updated);
    if (confirmation) {
      await tx.notification.updateMany({ where: { id: orderConfirmationId(orderId), status: "QUEUED", firstAttemptAt: null, attempts: 0 },
        data: { destination: confirmation.destination, payload: confirmation.payload },
      });
    }
    await tx.orderHistory.create({ data: { id: requestId, orderId, actorId, source: "ADMIN_ORDER_EDIT", fromStatus: plan.order.status, toStatus: plan.order.status,
      metadata: { operationHash, revision: updated.workspaceRevision } } });
    await tx.auditLog.create({ data: { userId: actorId, action: "order.revised", resource: "order", resourceId: orderId,
      before: { revision: plan.order.workspaceRevision, total: quote.oldTotal, itemCount: plan.order.items.length },
      after: { revision: updated.workspaceRevision, total: quote.total, itemCount: plan.nextLines.length, touchedStockOptions: plan.changes.length, deliveryService: quote.shipping.service,
        discount: quote.discount, reason: input.reason, contactChanged: JSON.stringify(plan.snapshot.contact) !== JSON.stringify(input.contact),
        shippingAddressChanged: JSON.stringify(plan.snapshot.shipping) !== JSON.stringify(input.shipping) },
    } });
    return { orderId, replayed: false };
  }, { isolationLevel: "ReadCommitted" });
}

export async function stageBulkOrder(db: PrismaClient, id: string, expected: number, destination: "PROCESSING" | "PACKED", actorId: string,
  changeStatus: (orderId: string, from: string, to: string, actorId: string, source: string, closedPaymentReference?: string, expectedRevision?: number) => Promise<void>) {
  const order = await db.order.findUnique({ where: { id }, select: { id: true, status: true, archivedAt: true, workspaceRevision: true } });
  if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
  if (order.archivedAt || order.workspaceRevision !== expected) throw stale();
  if (order.status === destination) return;
  if (order.status !== (destination === "PROCESSING" ? "CONFIRMED" : "PROCESSING"))
    throw new AppError(409, "BULK_ORDER_STAGE_UNAVAILABLE", "This order is not ready for the selected status.");
  await changeStatus(id, order.status, destination, actorId, "ADMIN_BULK", undefined, expected);
}
