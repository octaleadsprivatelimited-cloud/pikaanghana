import { createHash, randomUUID } from "node:crypto";
import { Prisma, type OrderStatus, type PrismaClient } from "@prisma/client";
import { allocateMinor } from "./allocate-minor.js";
import { AppError } from "./errors.js";
import { getManualDeliveryRates } from "./delivery-services.js";
import { freeDeliveryQualifies } from "./delivery-policy.js";
import { applyCheckoutTax, ensureGstInvoice, loadGst, loadGstExemption } from "./gst.js";
import type { PosAction, PosBasket, PosDashboard, PosProduct, PosQuote, PosReport, PosReportQuery, PosSaleDto, PosShift } from "./local-pos-contract.js";
import type { Principal } from "./security.js";
import { commerceDocument } from "./return-documents.js";
import type { StorefrontConfig } from "./storefront-config.js";
import { readPosMerchandise } from "./pos-merchandise.js";

type Db = Prisma.TransactionClient;
type Shop = { hostname: string; storefront: StorefrontConfig };
const registerError = () => new AppError(404, "POS_REGISTER_NOT_FOUND", "This register is unavailable to your account.");
const bad = (message: string) => new AppError(422, "POS_VALIDATION", message);
const conflict = (message: string) => new AppError(409, "POS_CHANGED", message);
const has = (actor: Principal, permission: string) => actor.permissions.includes("*") || actor.permissions.includes(permission);
const requirePermission = (actor: Principal, permission: string) => {
  if (!has(actor, permission)) throw new AppError(403, "POS_PERMISSION_REQUIRED", "Your POS role cannot perform this operation.");
};
const amount = (value: Prisma.Decimal | number) => Math.round(Number(value) * 100);
const scope = (actor: Principal): Prisma.WarehouseSiteWhereInput => actor.permissions.includes("*") ? {} : { assignments: { some: { userId: actor.sub } } };
const scopeSale = (actor: Principal): Prisma.LocalPosSaleWhereInput => ({
  shift: { register: { site: scope(actor) } },
  ...(has(actor, "pos:manage") || has(actor, "pos:review") ? {} : { cashierId: actor.sub }),
});
const registerFields = { id: true, code: true, name: true, siteId: true, active: true, site: { select: { kind: true, label: true, address: true } } } as const;
type Register = Prisma.LocalPosRegisterGetPayload<{ select: typeof registerFields }>;
const lookupFields = {
  id: true, sku: true, barcode: true, title: true, price: true, unitCost: true, weightGrams: true,
  packageLengthMm: true, packageWidthMm: true, packageHeightMm: true, attributes: true, productId: true,
  product: { select: { name: true, taxRate: true, hsnCode: true } },
  inventory: { select: { id: true, onHand: true, reserved: true } },
} as const;
type Variant = Prisma.ProductVariantGetPayload<{ select: typeof lookupFields }>;
const sellable = { active: true, OR: [{ inventory: { is: { tracked: true } } }, { inventory: { is: null } }], product: { deletedAt: null, status: "ACTIVE" } } satisfies Prisma.ProductVariantWhereInput;
const saleInclude = {
  shift: { select: { register: { select: { siteId: true, site: { select: { label: true, address: true } } } } } },
  order: { include: { items: true, returns: { where: { status: { not: "REJECTED" } }, include: { items: true } } } },
  returns: { orderBy: [{ createdAt: "desc" }, { id: "desc" }] },
} satisfies Prisma.LocalPosSaleInclude;
type Sale = Prisma.LocalPosSaleGetPayload<{ include: typeof saleInclude }>;

async function lockRegister(db: Db, actor: Principal, id: string, lock: boolean) {
  if (lock) {
    const location = await db.localPosRegister.findUnique({ where: { id }, select: { siteId: true } });
    if (location) {
      await db.$queryRaw`SELECT id FROM WarehouseSite WHERE id = ${location.siteId} FOR UPDATE`;
      await db.$queryRaw`SELECT id FROM LocalPosRegister WHERE id = ${id} FOR UPDATE`;
    }
  }
  const row = await db.localPosRegister.findFirst({ where: { id, site: scope(actor) }, select: registerFields });
  if (!row) throw registerError();
  return row;
}
async function openShift(db: Db, actor: Principal, id: string, lock = false) {
  const shift = await db.localPosShift.findFirst({ where: { id, register: { site: scope(actor) } } });
  if (!shift) throw registerError();
  const register = await lockRegister(db, actor, shift.registerId, lock);
  const row = lock ? await db.localPosShift.findUniqueOrThrow({ where: { id } }) : shift;
  if (!register.active || row.closedAt || row.activeRegisterId !== register.id) throw conflict("Open the register before continuing.");
  if (row.openedBy !== actor.sub && !has(actor, "pos:manage") && !has(actor, "pos:review"))
    throw new AppError(403, "POS_SHIFT_OWNER", "Only the cashier assigned to this shift may use the register.");
  return { register, shift: row };
}

async function stockAt(db: Db, register: Register, variants: Variant[]) {
  if (register.site.kind === "PRIMARY") return new Map(variants.map(row => [row.id, Math.max(0, (row.inventory?.onHand ?? 0) - (row.inventory?.reserved ?? 0))]));
  const location = await db.warehouseStock.findMany({ where: { siteId: register.siteId, variantId: { in: variants.map(row => row.id) } } });
  return new Map(location.map(row => [row.variantId, row.onHand]));
}

export async function posProducts(db: Db, actor: Principal, shiftId: string, q: string): Promise<PosProduct[]> {
  const { register } = await openShift(db, actor, shiftId);
  const rules = await readPosMerchandise(db, register.siteId);
  const hidden = [...rules.values()].filter(rule => !rule.enabled).map(rule => rule.variantId);
  const variants = await db.productVariant.findMany({ where: { ...sellable, id: { notIn: hidden }, AND: [{ OR: [{ barcode: q }, { sku: q }, { product: { ...sellable.product, name: { contains: q } } }] }] },
    take: 25, orderBy: { sku: "asc" }, select: lookupFields });
  const stock = await stockAt(db, register, variants);
  return variants.sort((a,b) => Number(b.barcode === q || b.sku === q) - Number(a.barcode === q || a.sku === q))
    .map(row => { const rule = rules.get(row.id); return { id: row.id, sku: row.sku, barcode: row.barcode, name: row.product.name, title: row.title,
      unitMinor: rule?.priceMinor ?? amount(row.price), available: Math.max(0, (stock.get(row.id) ?? 0) - (rule?.stockFloor ?? 0)) }; });
}

const customerSelect = { id: true, name: true, email: true, contactEmail: true, contactMobile: true, mobile: true } as const;
export async function posCustomer(db: Db, actor: Principal, email: string) {
  requirePermission(actor, "pos:customer");
  const user = await db.user.findFirst({ where: { email, role: "CUSTOMER", disabledAt: null }, select: { id: true, name: true, email: true } });
  if (!user) throw new AppError(404, "POS_CUSTOMER_NOT_FOUND", "No active customer has this email.");
  return user;
}

async function basketPrice(db: Db, actor: Principal, basket: PosBasket, shop: Shop, register: Register) {
  if (basket.discountMinor > 0) requirePermission(actor, "pos:discount");
  const ids = basket.lines.map(line => line.variantId);
  const rules = await readPosMerchandise(db, register.siteId);
  const catalog = await db.productVariant.findMany({ where: { ...sellable, id: { in: ids } }, select: lookupFields });
  const stock = await stockAt(db, register, catalog);
  const customer = basket.customerId ? await db.user.findFirst({ where: { id: basket.customerId, role: "CUSTOMER", disabledAt: null }, select: customerSelect }) : null;
  if (basket.customerId) {
    requirePermission(actor, "pos:customer");
    if (!customer) throw bad("Choose an active customer.");
  }
  const cart = basket.lines.map(line => {
    const row = catalog.find(variant => variant.id === line.variantId);
    const rule = rules.get(line.variantId);
    const minimumRemaining = rule?.stockFloor ?? 0;
    if (!row || rule?.enabled === false) throw conflict("An item is unavailable on this register's merchandise policy.");
    if ((stock.get(row.id) ?? 0) - minimumRemaining < line.quantity) throw conflict("One or more items no longer have enough unreserved stock at this site.");
    return { row, quantity: line.quantity, unitMinor: rule?.priceMinor ?? amount(row.price), variantId: row.id, minimumRemaining };
  });
  const subtotalMinor = cart.reduce((sum, line) => sum + line.unitMinor * line.quantity, 0);
  if (basket.discountMinor > Math.floor(subtotalMinor / 2)) throw bad("Choose a fixture discount of up to half the item subtotal.");
  if (basket.fulfilment !== "TAKEAWAY" && !basket.contact) throw bad("A contact name and Indian mobile number are required for pickup or delivery.");
  if ((basket.fulfilment === "LOCAL_DELIVERY") !== Boolean(basket.address)) throw bad("A delivery address is required only for local delivery.");
  let deliveryMinor = 0, rate: ReturnType<typeof getManualDeliveryRates>[number] | undefined;
  if (basket.address) {
    if (!shop.storefront.manualDeliveryEnabled) throw bad("Enable manual delivery and a matching Indian PIN zone first.");
    const lines = cart.map(({ row, quantity }) => ({ productId: row.productId, variantId: row.id, quantity, weightGrams: row.weightGrams,
      packageLengthMm: row.packageLengthMm, packageWidthMm: row.packageWidthMm, packageHeightMm: row.packageHeightMm }));
    rate = getManualDeliveryRates(shop.storefront, { destination: basket.address.postalCode, cod: false, country: "IN",
      state: basket.address.state, city: basket.address.city, subtotal: subtotalMinor / 100,
      weightGrams: lines.reduce((sum, line) => sum + line.quantity * line.weightGrams, 0), lines })
      .find(candidate => candidate.fulfillment === "LOCAL" || candidate.service === "MANUAL");
    if (!rate) throw bad("The delivery policy has no matching local service.");
    deliveryMinor = rate.eligibleForFreeDelivery !== false && freeDeliveryQualifies(shop.storefront, subtotalMinor / 100) ? 0 : amount(rate.amount.amount);
  }
  const gstPolicy = await loadGst(db, shop.hostname);
  const exempt = await loadGstExemption(db, customer?.id);
  const gst = applyCheckoutTax(gstPolicy, shop.storefront, {
    lines: cart.map(line => ({ variantId: line.variantId, unitPrice: line.unitMinor / 100, quantity: line.quantity,
      product: { taxRate: Number(line.row.product.taxRate), hsnCode: line.row.product.hsnCode } })),
    discount: basket.discountMinor / 100, shipping: deliveryMinor / 100, codFee: 0, country: "IN",
    state: basket.address?.state, pickup: !basket.address, exemption: exempt,
  });
  const discountByLine = allocateMinor(cart.map(line => line.unitMinor * line.quantity), basket.discountMinor);
  const items = cart.map(({ row, quantity, unitMinor }, index) => ({
    variantId: row.id, sku: row.sku, name: row.product.name, size: row.title, quantity, unitMinor,
    taxMinor: gst?.lines[index]?.addedTaxMinor ?? Math.round((unitMinor * quantity - discountByLine[index]!) * Number(row.product.taxRate) / 100),
  }));
  const taxMinor = gst?.addedTaxMinor ?? items.reduce((sum, line) => sum + line.taxMinor, 0);
  const totalMinor = subtotalMinor - basket.discountMinor + taxMinor + deliveryMinor;
  if (totalMinor < 1 || totalMinor > 100_000_000) throw bad("POS checkout total is outside the supported test range.");
  const quote: PosQuote = { subtotalMinor, discountMinor: basket.discountMinor, taxMinor, deliveryMinor, totalMinor, items };
  return { quote, customer, gst, rate, cart, discountByLine };
}

export async function quotePosSale(db: Db, actor: Principal, basket: PosBasket, shop: Shop) {
  const { register } = await openShift(db, actor, basket.shiftId);
  return (await basketPrice(db, actor, basket, shop, register)).quote;
}

async function moveStock(db: Db, register: Register, variantId: string, quantity: number, reference: string, key: string, reason: string, minimumRemaining = 0) {
  const [tracking] = await db.$queryRaw<Array<{ tracked: boolean }>>`SELECT tracked FROM \`Inventory\` WHERE variantId = ${variantId} FOR UPDATE`;
  if (tracking && !tracking.tracked) throw conflict("Enable inventory tracking before selling or restocking this option on a register.");
  if (register.site.kind === "PRIMARY") {
    const changed = await db.$executeRaw`UPDATE Inventory SET onHand = onHand + ${quantity}, version = version + 1
      WHERE variantId = ${variantId} AND onHand + ${quantity} >= reserved + ${minimumRemaining}`;
    if (!changed) throw conflict("Primary checkout reservations leave insufficient available stock.");
    const inventory = await db.inventory.findUniqueOrThrow({ where: { variantId }, select: { id: true } });
    await db.inventoryMovement.create({ data: { inventoryId: inventory.id, quantity, reason, referenceId: reference, idempotencyKey: `pos:${key}:${variantId}:${reason}` } });
  } else if (quantity < 0) {
    const changed = await db.warehouseStock.updateMany({ where: { siteId: register.siteId, variantId, onHand: { gte: minimumRemaining - quantity } }, data: { onHand: { increment: quantity } } });
    if (!changed.count) throw conflict("This location no longer has enough stock.");
  } else {
    await db.warehouseStock.upsert({ where: { siteId_variantId: { siteId: register.siteId, variantId } },
      create: { siteId: register.siteId, variantId, onHand: quantity }, update: { onHand: { increment: quantity } } });
  }
  await db.warehouseMovement.create({ data: { siteId: register.siteId, variantId, quantity, reason, referenceId: reference, requestKey: key, note: "Local point of sale" } });
}

async function createSale(db: Db, actor: Principal, input: Extract<PosAction, { action: "SALE" }>, shop: Shop) {
  const data = input.sale;
  const { register, shift } = await openShift(db, actor, data.shiftId, true);
  const ids = [...data.lines.map(line => line.variantId)].sort();
  await db.$queryRaw`SELECT id FROM ProductVariant WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
  const { quote, customer, gst, rate, cart, discountByLine } = await basketPrice(db, actor, data, shop, register);
  if (quote.totalMinor !== data.expectedMinor) throw conflict("Price or stock changed. Review a fresh quote before payment.");
  const orderId = randomUUID(), now = new Date();
  const number = `POS-${orderId.replaceAll("-", "").slice(0, 24).toUpperCase()}`;
  for (const line of [...cart].sort((a,b) => a.variantId.localeCompare(b.variantId)))
    await moveStock(db, register, line.variantId, -line.quantity, orderId, input.key, "POS_SALE", line.minimumRemaining);
  const handedOver = data.fulfilment === "TAKEAWAY";
  const status = handedOver ? "DELIVERED" : "CONFIRMED";
  const shipping = data.address ? { ...data.address, country: "IN" } : undefined;
  const realContact = data.contact ? { ...data.contact } : null;
  const addressSnapshot = {
    orderChannel: "POS", paymentMethod: "local_pos", pos: { tender: data.tender, fulfilment: data.fulfilment, siteId: register.siteId },
    ...(realContact || customer ? { contact: { name: realContact?.name ?? customer?.name, email: customer?.contactEmail ?? customer?.email ?? undefined,
      phone: realContact?.phone ?? customer?.contactMobile ?? customer?.mobile ?? undefined } } : {}),
    ...(shipping ? { shipping, billing: shipping } : {}), ...(gst ? { gst } : {}),
    ...(rate && { shippingSelection: { provider: "manual", service: rate.service, label: rate.label ?? "Local delivery", etaDays: rate.etaDays,
      chargedAmount: quote.deliveryMinor / 100, quotedAmount: rate.amount.amount, currency: "INR", quotedAt: now.toISOString() } }),
  };
  await db.order.create({ data: {
    id: orderId, number, status, userId: customer?.id, subtotal: quote.subtotalMinor / 100, discount: quote.discountMinor / 100,
    tax: quote.taxMinor / 100, shipping: quote.deliveryMinor / 100, total: quote.totalMinor / 100, currency: "INR",
    idempotencyKey: `pos:${input.key}`, addressSnapshot: addressSnapshot as Prisma.InputJsonValue,
    history: { create: [
      { toStatus: "CONFIRMED", source: "LOCAL_POS", actorId: actor.sub },
      ...(handedOver ? [{ fromStatus: "SHIPPED" as const, toStatus: "DELIVERED" as const, actorId: actor.sub, source: "POS_HANDOVER" }] : []),
    ] },
    items: { create: quote.items.map((line, index) => ({ variantId: line.variantId, sku: line.sku, name: line.name, quantity: line.quantity, unitPrice: line.unitMinor / 100,
      tax: line.taxMinor / 100, unitCostSnapshot: cart[index]!.row.unitCost, attributes: { ...(cart[index]!.row.attributes as Prisma.InputJsonObject),
        posNetMinor: line.unitMinor * line.quantity - discountByLine[index]! + line.taxMinor } })) },
    payments: { create: { provider: "local_pos", status: "CAPTURED", amount: quote.totalMinor / 100, currency: "INR", verifiedAt: now,
      externalId: `pos:${orderId}`, gatewayTransactionId: `pos:${orderId}`, idempotencyKey: `pos-payment:${input.key}` } },
  } });
  await ensureGstInvoice(db, orderId);
  await db.localPosSale.create({ data: { orderId, shiftId: shift.id, cashierId: actor.sub, tender: data.tender, fulfilment: data.fulfilment, status: handedOver ? "COMPLETE" : "PENDING" } });
  if (data.tender === "CASH") await db.localPosCashMovement.create({ data: { shiftId: shift.id, userId: actor.sub, kind: "SALE", amountMinor: BigInt(quote.totalMinor), note: number } });
  return { id: orderId, orderNumber: number };
}

async function expectedCash(db: Db, shiftId: string, openingMinor: bigint) {
  const result = await db.localPosCashMovement.aggregate({ where: { shiftId }, _sum: { amountMinor: true } });
  return openingMinor + (result._sum.amountMinor ?? 0n);
}

async function readSale(db: Db, actor: Principal, orderId: string, lock = false) {
  if (lock) {
    await db.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${orderId} FOR UPDATE`;
    const current = await db.localPosSale.findUnique({ where: { orderId }, select: { shift: { select: { register: { select: { siteId: true } } } } } });
    if (current) await db.$queryRaw`SELECT id FROM WarehouseSite WHERE id = ${current.shift.register.siteId} FOR UPDATE`;
  }
  const sale = await db.localPosSale.findFirst({ where: { orderId, ...scopeSale(actor) }, include: saleInclude });
  if (!sale) throw new AppError(404, "POS_SALE_NOT_FOUND", "This sale is unavailable to your account.");
  return sale;
}

function safeSale(value: Sale): PosSaleDto {
  const address = value.order.addressSnapshot as { redacted?: boolean; contact?: { name?: string; phone?: string }; shipping?: { line1?: string; city?: string; state?: string; postalCode?: string } };
  const site = value.shift.register.site;
  const customer = !address.redacted && address.contact && value.fulfilment !== "TAKEAWAY"
    ? { name: address.contact.name ?? "", phone: address.contact.phone ?? "", address: value.fulfilment === "PICKUP" ? site.address
      : [address.shipping?.line1, address.shipping?.city, address.shipping?.state, address.shipping?.postalCode].filter(Boolean).join(", ") } : null;
  return {
    shiftId: value.shiftId, siteId: value.shift.register.siteId, location: site.label, customer,
    orderId: value.orderId, orderNumber: value.order.number, createdAt: value.createdAt.toISOString(), tender: value.tender,
    fulfilment: value.fulfilment, status: value.status, revision: value.revision, totalMinor: String(amount(value.order.total)),
    items: value.order.items.map(item => {
      const returned = value.returns.filter(row => row.itemId === item.id && row.status === "APPLIED").reduce((sum, row) => sum + row.quantity, 0);
      const pending = value.returns.filter(row => row.itemId === item.id && row.status === "PENDING").reduce((sum, row) => sum + row.quantity, 0);
      return { id: item.id, sku: item.sku, name: item.name, quantity: item.quantity, returned, available: Math.max(0, item.quantity - returned - pending) };
    }),
    returns: value.returns.map(row => ({ id: row.id, itemId: row.itemId, kind: row.kind, status: row.status, amountMinor: String(row.amountMinor),
      reason: row.reason, replacementSku: row.replacementSku, quantity: row.quantity })),
  };
}

const pathProgress: Record<string, Record<string, { previous: string; status: OrderStatus }>> = {
  PICKUP: { READY: { previous: "PENDING", status: "PACKED" }, COLLECTED: { previous: "READY", status: "DELIVERED" } },
  LOCAL_DELIVERY: { DISPATCHED: { previous: "PENDING", status: "SHIPPED" }, DELIVERED: { previous: "DISPATCHED", status: "DELIVERED" } },
};
async function handover(db: Db, actor: Principal, input: Extract<PosAction, { action: "HANDOVER" }>) {
  const sale = await readSale(db, actor, input.orderId, true);
  const next = pathProgress[sale.fulfilment]?.[input.step];
  if (!next || next.previous !== sale.status || input.revision !== sale.revision) throw conflict("Refresh the order before its next handoff.");
  const completed = next.status === "DELIVERED";
  const orderStatus = next.previous === "PENDING" ? "CONFIRMED" : next.previous === "READY" ? "PACKED" : "SHIPPED";
  if (sale.order.status !== orderStatus) throw conflict("The linked order was changed outside this register.");
  await db.order.update({ where: { id: sale.orderId }, data: { status: next.status, history: { create: {
    fromStatus: sale.order.status, toStatus: next.status, actorId: actor.sub, source: "POS_HANDOVER", metadata: { step: input.step },
  } } } });
  await db.localPosSale.update({ where: { orderId: sale.orderId }, data: { status: completed ? "COMPLETE" : input.step, revision: { increment: 1 } } });
  return { id: sale.orderId };
}

function netItemMinor(item: Sale["order"]["items"][number]) {
  const value = (item.attributes as { posNetMinor?: unknown } | null)?.posNetMinor;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw conflict("This POS item has no supported financial snapshot.");
  return BigInt(value);
}

function refundForQuantity(item: Sale["order"]["items"][number], alreadyRefunded: number, qty: number) {
  // Cumulative allocation makes consecutive partial refunds sum exactly to the saved total.
  const net = netItemMinor(item), quantity = BigInt(item.quantity);
  const first = BigInt(alreadyRefunded), next = BigInt(alreadyRefunded + qty);
  return net * next / quantity - net * first / quantity;
}

async function requestReturn(db: Db, actor: Principal, input: Extract<PosAction, { action: "REQUEST_RETURN" }>) {
  const sale = await readSale(db, actor, input.orderId, true);
  if (sale.status !== "COMPLETE" || sale.order.status !== "DELIVERED" || sale.order.returns.length) throw conflict("Use an eligible delivered POS sale without another return workflow.");
  const item = sale.order.items.find(row => row.id === input.itemId);
  if (!item) throw bad("Choose an item on this sale.");
  const requests = sale.returns.filter(row => row.itemId === item.id && row.status !== "REJECTED");
  if (requests.some(row => row.status === "PENDING")) throw conflict("Resolve the pending request for this item first.");
  const alreadyReturned = requests.reduce((sum, row) => sum + row.quantity, 0);
  if (alreadyReturned + input.quantity > item.quantity) throw conflict("This return exceeds the remaining purchased quantity.");
  const ids = [input.restock && item.variantId, input.replacementId].filter((id): id is string => Boolean(id)).sort();
  if (ids.length) {
    const modes = await db.$queryRaw<Array<{ tracked: boolean }>>`
      SELECT tracked FROM \`Inventory\` WHERE variantId IN (${Prisma.join(ids)}) ORDER BY variantId FOR UPDATE`;
    if (modes.some(mode => !mode.tracked)) throw conflict("Enable inventory tracking before restocking or exchanging this option on a register.");
  }
  let replacementSku: string | undefined;
  if (input.replacementId) {
    if (input.replacementId === item.variantId) throw bad("Choose a different size or item for this exchange.");
    const policy = (await readPosMerchandise(db, sale.shift.register.siteId)).get(input.replacementId);
    const replacement = await db.productVariant.findFirst({ where: { id: input.replacementId, ...sellable }, select: { sku: true, price: true, productId: true, product: { select: { taxRate: true, hsnCode: true } } } });
    const original = await db.productVariant.findUnique({ where: { id: item.variantId }, select: { productId: true, product: { select: { taxRate: true, hsnCode: true } } } });
    if (!original || !replacement || policy?.enabled === false || replacement.productId !== original.productId || (policy?.priceMinor ?? amount(replacement.price)) !== amount(item.unitPrice)
      || !replacement.product.taxRate.eq(original.product.taxRate) || replacement.product.hsnCode !== original.product.hsnCode)
      throw bad("POS exchanges support another active option of the same product at the original unit price.");
    replacementSku = replacement.sku;
  }
  const amountMinor = input.kind === "REFUND" ? refundForQuantity(item, alreadyReturned, input.quantity) : 0n;
  if (input.kind === "REFUND" && amountMinor <= 0n) throw bad("This item has no positive refundable value.");
  const row = await db.localPosReturn.create({ data: { orderId: sale.orderId, itemId: item.id,
    openedBy: actor.sub, kind: input.kind, status: "PENDING", quantity: input.quantity, amountMinor, restock: input.restock,
    replacementId: input.replacementId, replacementSku, reason: input.reason } });
  return { id: row.id };
}

async function decideReturn(db: Db, actor: Principal, input: Extract<PosAction, { action: "DECIDE_RETURN" }>) {
  requirePermission(actor, "pos:review");
  const request = await db.localPosReturn.findUnique({ where: { id: input.returnId }, select: { orderId: true } });
  if (!request) throw new AppError(404, "POS_RETURN_NOT_FOUND", "The return request was not found.");
  const sale = await readSale(db, actor, request.orderId, true);
  const decision = sale.returns.find(row => row.id === input.returnId);
  if (!decision || decision.status !== "PENDING") throw conflict("This request is no longer pending.");
  if (decision.openedBy === actor.sub) throw new AppError(403, "POS_INDEPENDENT_REVIEW", "A different authorized manager must review this request.");
  const now = new Date();
  if (input.decision === "REJECT") {
    await db.localPosReturn.update({ where: { id: decision.id }, data: { status: "REJECTED", reviewedBy: actor.sub, decidedAt: now } });
    return { id: decision.id };
  }
  if (sale.order.returns.length || sale.status !== "COMPLETE" || sale.order.status !== "DELIVERED") throw conflict("The original POS order is no longer eligible.");
  const { register, shift } = await openShift(db, actor, input.shiftId, true);
  const original = await db.localPosShift.findUniqueOrThrow({ where: { id: sale.shiftId }, select: { register: { select: { siteId: true } } } });
  if (register.siteId !== original.register.siteId) throw bad("Use an open register at the original sale location.");
  const item = sale.order.items.find(row => row.id === decision.itemId);
  if (!item) throw conflict("The original item is unavailable.");
  if (decision.replacementId) {
    await db.$queryRaw`SELECT id FROM ProductVariant WHERE id = ${decision.replacementId} FOR UPDATE`;
    const policy = (await readPosMerchandise(db, register.siteId)).get(decision.replacementId);
    const replacement = await db.productVariant.findFirst({ where: { id: decision.replacementId, ...sellable }, select: { price: true, sku: true } });
    if (!replacement || policy?.enabled === false || replacement.sku !== decision.replacementSku || (policy?.priceMinor ?? amount(replacement.price)) !== amount(item.unitPrice))
      throw conflict("The replacement changed after this request was submitted. Reject it and request a current option.");
    await moveStock(db, register, decision.replacementId, -decision.quantity, decision.id, input.key, "POS_EXCHANGE_OUT", policy?.stockFloor ?? 0);
  }
  if (decision.restock) await moveStock(db, register, item.variantId, decision.quantity, decision.id, input.key, "POS_RETURN_IN");
  if (decision.kind === "REFUND") {
    const payment = await db.payment.findFirst({ where: { orderId: sale.orderId, provider: "local_pos", status: { in: ["CAPTURED", "PARTIALLY_REFUNDED"] } },
      include: { refunds: { where: { status: "SUCCEEDED" } } } });
    if (!payment) throw conflict("This sale no longer has a refundable test payment.");
    const prior = payment.refunds.reduce((sum, row) => sum + amount(row.amount), 0);
    const total = prior + Number(decision.amountMinor);
    if (total > amount(payment.amount)) throw conflict("The refund exceeds the available payment.");
    if (sale.tender === "CASH") {
      if (await expectedCash(db, shift.id, shift.openingMinor) < decision.amountMinor) throw conflict("The register contains insufficient cash. Record a cash-in first.");
      await db.localPosCashMovement.create({ data: { shiftId: shift.id, userId: actor.sub, kind: "REFUND", amountMinor: -decision.amountMinor, note: sale.order.number } });
    }
    await db.refund.create({ data: { paymentId: payment.id, amount: Number(decision.amountMinor) / 100, status: "SUCCEEDED", completedAt: now,
      reason: decision.reason, idempotencyKey: `pos-refund:${decision.id}`, externalId: `pos-refund:${decision.id}` } });
    const fullyRefunded = total === amount(payment.amount);
    await db.payment.update({ where: { id: payment.id }, data: { status: fullyRefunded ? "REFUNDED" : "PARTIALLY_REFUNDED" } });
    if (fullyRefunded) {
      await db.order.update({ where: { id: sale.orderId }, data: { status: "REFUNDED", history: { create: {
        fromStatus: "DELIVERED", toStatus: "REFUNDED", source: "POS_REFUND", actorId: actor.sub, metadata: { returnId: decision.id },
      } } } });
      await db.localPosSale.update({ where: { orderId: sale.orderId }, data: { status: "REFUNDED", revision: { increment: 1 } } });
    }
  }
  await db.localPosReturn.update({ where: { id: decision.id }, data: { status: "APPLIED", executionShiftId: shift.id, reviewedBy: actor.sub, decidedAt: now } });
  return { id: decision.id };
}

async function applyOperation(db: Db, actor: Principal, input: PosAction, shop: Shop): Promise<{ id: string; orderNumber?: string }> {
  switch (input.action) {
    case "REGISTER": {
      requirePermission(actor, "pos:manage");
      await db.$queryRaw`SELECT id FROM WarehouseSite WHERE id = ${input.siteId} FOR UPDATE`;
      const site = await db.warehouseSite.findFirst({ where: { id: input.siteId, ...scope(actor) }, select: { id: true, kind: true } });
      if (!site || !["PRIMARY", "STORE"].includes(site.kind)) throw bad("Choose a primary or retail store location within your access.");
      if (await db.localPosRegister.findFirst({ where: { siteId: site.id, code: input.code }, select: { id: true } })) throw conflict("This register code already exists.");
      return db.localPosRegister.create({ data: { siteId: site.id, name: input.name, code: input.code }, select: { id: true } });
    }
    case "REGISTER_STATUS": {
      requirePermission(actor, "pos:manage");
      const register = await lockRegister(db, actor, input.registerId, true);
      if (!input.active && await db.localPosShift.findUnique({ where: { activeRegisterId: register.id } })) throw conflict("Close the active shift first.");
      await db.localPosRegister.update({ where: { id: register.id }, data: { active: input.active } });
      return { id: register.id };
    }
    case "OPEN": {
      const register = await lockRegister(db, actor, input.registerId, true);
      if (!register.active || await db.localPosShift.findUnique({ where: { activeRegisterId: register.id } })) throw conflict("Choose an active register without an open shift.");
      return db.localPosShift.create({ data: { registerId: register.id, activeRegisterId: register.id, openedBy: actor.sub, openingMinor: BigInt(input.openingMinor) }, select: { id: true } });
    }
    case "CLOSE": {
      const { shift } = await openShift(db, actor, input.shiftId, true);
      const expectedMinor = await expectedCash(db, shift.id, shift.openingMinor);
      await db.localPosShift.update({ where: { id: shift.id }, data: { activeRegisterId: null, expectedMinor, closingMinor: BigInt(input.closingMinor), closedAt: new Date(), closedBy: actor.sub } });
      return { id: shift.id };
    }
    case "CASH_MOVE": {
      const { shift } = await openShift(db, actor, input.shiftId, true);
      const value = BigInt(input.amountMinor) * (input.kind === "OUT" ? -1n : 1n);
      if (value < 0n && await expectedCash(db, shift.id, shift.openingMinor) + value < 0n) throw conflict("The cash-out exceeds the register balance.");
      return db.localPosCashMovement.create({ data: { shiftId: shift.id, userId: actor.sub, kind: input.kind, amountMinor: value, note: input.note }, select: { id: true } });
    }
    case "SALE": return createSale(db, actor, input, shop);
    case "HANDOVER": return handover(db, actor, input);
    case "REQUEST_RETURN": return requestReturn(db, actor, input);
    case "DECIDE_RETURN": return decideReturn(db, actor, input);
  }
}

export async function posOperation(db: PrismaClient, actor: Principal, input: PosAction, shop: Shop) {
  requirePermission(actor, "pos:sell");
  const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  try {
    return await db.$transaction(async tx => {
      const inserted = await tx.localPosOperation.createMany({ data: { key: input.key, userId: actor.sub, fingerprint }, skipDuplicates: true });
      if (!inserted.count) {
        const other = await tx.localPosOperation.findUniqueOrThrow({ where: { key: input.key } });
        if (other.userId !== actor.sub || other.fingerprint !== fingerprint || !other.result) throw conflict("The request reference was already used.");
        return { ...(other.result as { id: string; orderNumber?: string }), replay: true };
      }
      const result = await applyOperation(tx, actor, input, shop);
      await tx.localPosOperation.update({ where: { key: input.key }, data: { result } });
      await tx.auditLog.create({ data: { userId: actor.sub, action: "pos." + input.action.toLowerCase(), resource: "local_pos", resourceId: result.id } });
      return { ...result, replay: false };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 15_000 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
      throw conflict("Another operation already saved this register or transaction.");
    throw error;
  }
}

const shiftWithCash = { cashMovements: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 20 } } satisfies Prisma.LocalPosShiftInclude;
type ShiftWithCash = Prisma.LocalPosShiftGetPayload<{ include: typeof shiftWithCash }>;

async function safeShift(db: Db, shift: ShiftWithCash): Promise<PosShift> {
  const expected = shift.expectedMinor ?? await expectedCash(db, shift.id, shift.openingMinor);
  return {
    id: shift.id, registerId: shift.registerId, openedAt: shift.openedAt.toISOString(), closedAt: shift.closedAt?.toISOString() ?? null,
    openingMinor: String(shift.openingMinor), expectedMinor: String(expected), closingMinor: shift.closingMinor?.toString() ?? null,
    differenceMinor: shift.closingMinor === null ? null : String(shift.closingMinor - expected),
    cashMoves: shift.cashMovements.map(row => ({ kind: row.kind, amountMinor: String(row.amountMinor), note: row.note, createdAt: row.createdAt.toISOString() })),
  };
}

export async function readPosDashboard(db: Db, actor: Principal, { includeRegisterActivity = true } = {}): Promise<PosDashboard> {
  requirePermission(actor, "pos:read");
  const site = scope(actor);
  const canManage = has(actor, "pos:manage"), canReview = has(actor, "pos:review"), canSell = has(actor, "pos:sell");
  const seeAllShifts = canManage || canReview;
  const [sites, registers, recent, sales] = await Promise.all([
    db.warehouseSite.findMany({ where: { ...site, kind: { in: ["PRIMARY", "STORE"] } }, select: { id: true, label: true, code: true }, orderBy: { label: "asc" }, take: 100 }),
    db.localPosRegister.findMany({ where: { site }, select: registerFields, orderBy: [{ name: "asc" }, { id: "asc" }], take: 100 }),
    canSell && includeRegisterActivity ? db.localPosShift.findMany({ where: { register: { site }, closedAt: { not: null }, ...(seeAllShifts ? {} : { openedBy: actor.sub }) },
      include: shiftWithCash, orderBy: [{ closedAt: "desc" }, { id: "desc" }], take: 10 }) : [],
    canSell && includeRegisterActivity ? db.localPosSale.findMany({ where: scopeSale(actor), include: saleInclude, orderBy: [{ createdAt: "desc" }, { orderId: "desc" }], take: 25 }) : [],
  ]);
  const active = await db.localPosShift.findMany({ where: { activeRegisterId: { in: registers.map(row => row.id) } }, include: shiftWithCash });
  const activeByRegister = new Map(active.map(row => [row.activeRegisterId, row]));
  return {
    sites, canManage, canReview, canSell, canDiscount: has(actor, "pos:discount"), canReport: has(actor, "pos:report"), canLinkCustomer: has(actor, "pos:customer"),
    canReadMerchandise: canManage && has(actor, "products:read"), canEditMerchandise: canManage && has(actor, "products:read") && has(actor, "products:update"),
    registers: await Promise.all(registers.map(async ({ id, siteId, code, name, active }) => {
      const activeShift = activeByRegister.get(id);
      return { id, siteId, code, name, active, occupied: !!activeShift,
        shift: canSell && includeRegisterActivity && activeShift && (seeAllShifts || activeShift.openedBy === actor.sub) ? await safeShift(db, activeShift) : null };
    })),
    recentShifts: await Promise.all(recent.map(shift => safeShift(db, shift))),
    sales: sales.map(safeSale),
  };
}

export async function findPosSale(db: Db, actor: Principal, number: string) {
  const sale = await db.localPosSale.findFirst({ where: { order: { number }, ...scopeSale(actor) }, include: saleInclude });
  if (!sale) throw new AppError(404, "POS_SALE_NOT_FOUND", "This sale is unavailable to your account.");
  return safeSale(sale);
}

export async function posReceipt(db: Db, actor: Principal, orderId: string, storeName: string) {
  const sale = await readSale(db, actor, orderId);
  const money = (value: Prisma.Decimal) => `INR ${value.toFixed(2)}`;
  const title = `POS test receipt · ${sale.order.number}`;
  const lines: Array<[string, string]> = [
    ["Sold", indiaDate.format(sale.createdAt)], ["Location", sale.shift.register.site.label],
    ...sale.order.items.map(item => [`${item.sku} · ${item.name}`, `${item.quantity} × ${money(item.unitPrice)}`] as [string, string]),
    ["Subtotal", money(sale.order.subtotal)], ["Discount", money(sale.order.discount)], ["Tax added", money(sale.order.tax)],
    ["Delivery", money(sale.order.shipping)], ["Total", money(sale.order.total)],
    ["Fixture tender", sale.tender], ["Fulfilment", sale.fulfilment.replaceAll("_", " ")],
    ...sale.returns.filter(row => row.status === "APPLIED").map(row => [
      row.kind === "REFUND" ? "Recorded test refund" : "Exchange completed",
      row.kind === "REFUND" ? `INR ${(Number(row.amountMinor) / 100).toFixed(2)}` : `${row.quantity} × ${row.replacementSku ?? ""}`,
    ] as [string, string]),
    ["Local test record", "No live funds were processed."],
  ];
  return { filename: `${sale.order.number}.pdf`, pdf: await commerceDocument(title, storeName, lines) };
}

const indiaDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" });
const capturedFixture = { provider: "local_pos", verifiedAt: { not: null }, status: { in: ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"] } } satisfies Prisma.PaymentWhereInput;
const reportRegister = { register: { select: { code: true, site: { select: { code: true } } } } } as const;
type ReportRegister = { register: { code: string; site: { code: string } } };

export async function readPosReport(db: Db, actor: Principal, query: PosReportQuery): Promise<PosReport> {
  requirePermission(actor, "pos:report");
  const dateWindow = { gte: new Date(`${query.from}T00:00:00+05:30`), lt: new Date(Date.parse(`${query.through}T00:00:00+05:30`) + 86_400_000) };
  const site = scope(actor);
  const sample = 5001;
  const [sales, adjustments] = await Promise.all([
    db.localPosSale.findMany({ where: { createdAt: dateWindow, shift: { register: { site } }, order: { payments: { some: capturedFixture } } },
      select: { createdAt: true, tender: true, shift: { select: reportRegister }, order: { select: { payments: { where: capturedFixture, select: { amount: true } } } } }, take: sample }),
    db.localPosReturn.findMany({ where: { status: "APPLIED", decidedAt: dateWindow, sale: { shift: { register: { site } }, order: { payments: { some: capturedFixture } } } },
      select: { decidedAt: true, kind: true, amountMinor: true, executionShiftId: true, sale: { select: { tender: true, shift: { select: reportRegister } } } }, take: sample }),
  ]);
  if (sales.length === sample || adjustments.length === sample) throw bad("Choose a shorter range to report up to 5,000 sales or adjustments at a time.");
  const adjustmentRegisters = await db.localPosShift.findMany({ where: { id: { in: [...new Set(adjustments.flatMap(row => row.executionShiftId ?? []))] } }, select: { id: true, ...reportRegister } });
  const shifts = new Map(adjustmentRegisters.map(row => [row.id, row]));
  const rows = new Map<string, { day: string; site: string; register: string; tender: string; sales: number; salesMinor: bigint; refunds: number; refundMinor: bigint; exchanges: number }>();
  const rowFor = (date: Date, location: ReportRegister, tender: string) => {
    const day = indiaDate.format(date), site = location.register.site.code, register = location.register.code;
    const key = JSON.stringify([day, site, register, tender]);
    const row = rows.get(key) ?? { day, site, register, tender, sales: 0, salesMinor: 0n, refunds: 0, refundMinor: 0n, exchanges: 0 };
    rows.set(key, row);
    return row;
  };
  for (const sale of sales) {
    const row = rowFor(sale.createdAt, sale.shift, sale.tender);
    row.sales++;
    row.salesMinor += sale.order.payments.reduce((sum, payment) => sum + BigInt(amount(payment.amount)), 0n);
  }
  for (const adjustment of adjustments) {
    if (!adjustment.decidedAt) continue;
    const location = shifts.get(adjustment.executionShiftId ?? "") ?? adjustment.sale.shift;
    const row = rowFor(adjustment.decidedAt, location, adjustment.sale.tender);
    if (adjustment.kind === "REFUND") { row.refunds++; row.refundMinor += adjustment.amountMinor; }
    else row.exchanges++;
  }
  return { ...query, rows: [...rows].sort(([left], [right]) => left.localeCompare(right)).map(([, row]) => ({
    ...row, salesMinor: String(row.salesMinor), refundMinor: String(row.refundMinor), netMinor: String(row.salesMinor - row.refundMinor),
  })) };
}

export function posReportCsv(report: PosReport) {
  const header = "IST day,Site code,Register code,Fixture tender,Sales,Sales paise,Refunds,Refund paise,Exchanges,Net paise";
  const cell = (value: string | number) => {
    if (typeof value === "number" || /^-?\d+$/.test(value)) return String(value);
    return `"${/^[=+@-]/.test(value) ? "'" : ""}${value.replaceAll('"', '""')}"`;
  };
  return [header, ...report.rows.map(row => [row.day, row.site, row.register, row.tender, row.sales, row.salesMinor, row.refunds, row.refundMinor, row.exchanges, row.netMinor].map(cell).join(","))].join("\r\n") + "\r\n";
}
