import { createHash, randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import type { z } from "zod";
import { AppError } from "./errors.js";
import { storefrontProductWhere } from "./catalog-publication.js";
import { freeDeliveryQualifies } from "./delivery-policy.js";
import { deliveryRateExtras, getManualDeliveryRates } from "./delivery-services.js";
import { applyCheckoutTax, loadGst, loadGstExemption, publicGstQuote, verifyGstRevision } from "./gst.js";
import { gstStates } from "./gst-contract.js";
import { moneyMinor, indiaCalendarDate } from "./store-performance.js";
import type { StorefrontConfig } from "./storefront-config.js";
import { recordManualPayment } from "./manual-bank-payment.js";
import { adminTradeKits, availableTradeKits, expandTradeKits } from "./trade-kits.js";
import {
  adminTradeDeferred, createDeferredRequest, customerTradeDeferred, recordDeferredConversion, requireDeferredConversion, tradeDeferredPolicies,
} from "./trade-deferred.js";
import {
  tradeCheckoutInput, tradeCompanyInput, tradeLocationInput, tradePriceTiers, type TradeDeferredRequest, type TradePriceInput, type TradeQuoteInput,
} from "./trade-contract.js";

type Db = Prisma.TransactionClient;
const pageSize = 20;
const nowDate = () => new Date();
const minorNumber = (value: Prisma.Decimal) => Number(moneyMinor(value));
const missing = () => new AppError(404, "TRADE_RECORD_NOT_FOUND", "The trade record was not found.");
const stale = () => new AppError(409, "TRADE_CHANGED", "This trade record changed. Refresh and try again.");
const customerWhere = { role: "CUSTOMER", disabledAt: null, verifiedAt: { not: null }, email: { not: null } } satisfies Prisma.UserWhereInput;
const representativeWhere = { status: "ACTIVE", user: { role: "STAFF", disabledAt: null } } satisfies Prisma.LocalStaffMemberWhereInput;
const companyViews = { locations: { orderBy: { label: "asc" as const } }, members: { select: { userId: true, active: true, user: { select: { name: true, email: true } } }, take: 100 } } as const;
const orderView = { id: true, number: true, userId: true, status: true, currency: true, total: true, addressSnapshot: true, items: { select: { name: true, sku: true, quantity: true, unitPrice: true } },
  manualPaymentReceipt: { select: { recordedAt: true, bank: { select: { reference: true } } } } } as const;
const purchaseView = { order: { select: orderView } } as const;
type Purchase = Prisma.TradePurchaseGetPayload<{ include: typeof purchaseView }>;

function audit(tx: Db, actor: string, action: string, subject: string, after: Prisma.InputJsonObject) {
  return tx.auditLog.create({ data: { action: `trade.${action}`, userId: actor, resource: "trade", resourceId: subject, after } });
}
function presentPurchase(purchase: Purchase, merchant = false) {
  const { order, companyName, locationLabel, netDays, poNumber } = purchase;
  const snapshot = order.addressSnapshot as { tradeKits?: { kitId: string; name: string; quantity: number }[] } | null;
  const orderState = order.status === "CANCELLED" || order.status === "FAILED" ? "CANCELLED" :
    order.manualPaymentReceipt ? "PAID" : indiaCalendarDate(nowDate()) > purchase.dueDate.toISOString().slice(0, 10) ? "OVERDUE" : "DUE";
  return { companyName, locationLabel, netDays, poNumber, dueDate: purchase.dueDate.toISOString().slice(0, 10), orderNumber: order.number,
    orderId: order.id, totalMinor: minorNumber(order.total), orderStatus: order.status, paymentStatus: orderState,
    items: order.items.map(line => ({ ...line, unitPrice: minorNumber(line.unitPrice) })), kits: snapshot?.tradeKits ?? [],
    ...(merchant && { representative: purchase.representative, commissionMinor: orderState === "PAID" && !["RETURN_REQUESTED", "RETURN_APPROVED", "RETURNED", "REFUND_PENDING", "REFUNDED"].includes(order.status)
      ? Math.round(purchase.commissionBaseMinor * purchase.commissionBps / 10_000) : 0, receipt: order.manualPaymentReceipt }),
  };
}

async function lockCompany(tx: Db, id: string) {
  const [row] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM \`TradeCompany\` WHERE id = ${id} FOR UPDATE`;
  if (!row) throw missing();
}
async function lockVariants(tx: Db, ids: string[]) {
  await tx.$queryRaw`SELECT id FROM \`ProductVariant\` WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
}
async function companyDetails(db: Db, userId: string, companyId: string, locationId: string) {
  const member = await db.tradeMember.findFirst({ where: { userId, companyId, active: true, user: customerWhere, company: { active: true } },
    include: { user: { select: { name: true, email: true, contactMobile: true, mobile: true } }, company: { include: { locations: { where: { id: locationId, active: true } } } } },
  });
  const location = member?.company.locations[0];
  if (!member || !location) throw missing();
  return { company: member.company, customer: member.user, location };
}
export async function browseTradeCompanies(db: Db, userId: string) {
  if (!await db.user.findFirst({ where: { ...customerWhere, id: userId }, select: { id: true } }))
    throw new AppError(403, "TRADE_VERIFIED_CUSTOMER_REQUIRED", "A verified customer account is required.");
  const [members, purchases, deferred] = await Promise.all([
    db.tradeMember.findMany({ where: { userId, user: customerWhere, active: true, company: { active: true } },
      select: { company: { select: { id: true, name: true, customerGroup: true, netDays: true, locations: { where: { active: true }, select: { id: true, label: true, city: true, state: true, postalCode: true }, orderBy: { label: "asc" } } } } }, take: 50,
      orderBy: { company: { name: "asc" } },
    }),
    db.tradePurchase.findMany({ where: { order: { userId } }, include: purchaseView, orderBy: { createdAt: "desc" }, take: 25 }),
    customerTradeDeferred(db, userId),
  ]);
  return { companies: members.map(row => row.company), purchases: purchases.map(purchase => presentPurchase(purchase)), deferred };
}
export async function adminTradeWorkspace(db: Db, page: number, q?: string) {
  const where = q ? { OR: [{ name: { contains: q } }, { customerGroup: { contains: q } }] } : {};
  const [companies, total, rules, purchases] = await Promise.all([
    db.tradeCompany.findMany({ where, include: companyViews, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: pageSize, skip: (page - 1) * pageSize }),
    db.tradeCompany.count({ where }),
    db.tradePriceRule.findMany({ where: q ? { OR: [{ scopeValue: { contains: q } }, { variant: { sku: { contains: q } } }] } : undefined,
      include: { variant: { select: { sku: true, title: true, product: { select: { name: true } } } } }, orderBy: [{ startAt: "desc" }, { id: "asc" }], take: 100 }),
    db.tradePurchase.findMany({ where: q ? { OR: [{ companyName: { contains: q } }, { poNumber: { contains: q } }, { order: { number: { contains: q } } }] } : undefined,
      include: purchaseView, orderBy: [{ createdAt: "desc" }, { orderId: "asc" }], take: 50 }),
  ]);
  const [representatives, audienceCompanies, audienceCustomers, kits, deferred] = await Promise.all([
    db.localStaffMember.findMany({ where: { id: { in: companies.flatMap(company => company.representative ? [company.representative] : []) } }, select: { id: true, displayName: true } }),
    db.tradeCompany.findMany({ where: { id: { in: rules.filter(rule => rule.scopeKind === "COMPANY").map(rule => rule.scopeValue) } }, select: { id: true, name: true } }),
    db.user.findMany({ where: { id: { in: rules.filter(rule => rule.scopeKind === "CUSTOMER").map(rule => rule.scopeValue) } }, select: { id: true, name: true } }),
    adminTradeKits(db),
    adminTradeDeferred(db),
  ]);
  const representativeNames = new Map(representatives.map(person => [person.id, person.displayName]));
  const audienceNames = new Map([...audienceCompanies, ...audienceCustomers].map(row => [row.id, row.name]));
  const kitVariants = await db.productVariant.findMany({ where: { id: { in: [...new Set(kits.flatMap(row => row.kit.components.map(component => component.variantId)))] } }, select: { id: true, sku: true, product: { select: { name: true } } } });
  const optionLabels = new Map(kitVariants.map(row => [row.id, `${row.product.name} · ${row.sku}`]));
  return { companies: companies.map(company => ({ ...company, representativeName: company.representative ? representativeNames.get(company.representative) : undefined })),
    rules: rules.map(rule => ({ ...rule, audienceLabel: rule.scopeKind === "GROUP" ? rule.scopeValue : audienceNames.get(rule.scopeValue) })),
    kits: kits.map(row => ({ ...row, optionLabels: Object.fromEntries(row.kit.components.map(component => [component.variantId, optionLabels.get(component.variantId) ?? "Unavailable product option"])) })), deferred,
    purchases: purchases.map(purchase => presentPurchase(purchase, true)), page, pages: Math.max(1, Math.ceil(total / pageSize)) };
}
export async function lookupTrade(db: Db, type: "CUSTOMER" | "VARIANT" | "REPRESENTATIVE" | "COMPANY", filter: string) {
  if (filter.length < 2) return [];
  if (type === "COMPANY") return db.tradeCompany.findMany({ where: { name: { contains: filter } }, select: { id: true, name: true }, orderBy: { name: "asc" }, take: 12 })
    .then(rows => rows.map(row => ({ id: row.id, label: row.name })));
  if (type === "CUSTOMER") return db.user.findMany({ where: { ...customerWhere, OR: [{ name: { contains: filter } }, { email: { contains: filter } }] },
    select: { id: true, name: true, email: true }, orderBy: { name: "asc" }, take: 12 }).then(rows => rows.map(row => ({ id: row.id, label: `${row.name} · ${row.email}` })));
  if (type === "REPRESENTATIVE") return db.localStaffMember.findMany({ where: { ...representativeWhere, displayName: { contains: filter } },
    select: { id: true, displayName: true }, orderBy: { displayName: "asc" }, take: 12 }).then(rows => rows.map(row => ({ id: row.id, label: row.displayName })));
  return db.productVariant.findMany({ where: { active: true, product: storefrontProductWhere(), OR: [{ sku: { contains: filter } }, { product: { name: { contains: filter } } }] },
    select: { id: true, sku: true, title: true, product: { select: { name: true } } }, orderBy: { sku: "asc" }, take: 12 })
    .then(rows => rows.map(row => ({ id: row.id, label: `${row.product.name} · ${row.title} · ${row.sku}` })));
}

export function saveTradeCompany(db: PrismaClient, actor: string, input: z.infer<typeof tradeCompanyInput>, edit?: { id: string; revision: number }) {
  return db.$transaction(async tx => {
    if (input.representativeId && !await tx.localStaffMember.findFirst({ where: { id: input.representativeId, ...representativeWhere }, select: { id: true } }))
      throw new AppError(422, "TRADE_REPRESENTATIVE_REQUIRED", "Choose an active staff representative.");
    const { representativeId, ...company } = input;
    const data = { ...company, representative: representativeId };
    if (edit) {
      await lockCompany(tx, edit.id);
      if ((await tx.tradeCompany.updateMany({ where: { ...edit }, data: { ...data, revision: { increment: 1 } } })).count !== 1) throw stale();
    }
    const saved = edit ? await tx.tradeCompany.findUniqueOrThrow({ where: { id: edit.id }, include: companyViews }) :
      await tx.tradeCompany.create({ data, include: companyViews });
    await audit(tx, actor, edit ? "company_updated" : "company_created", saved.id, { active: saved.active, netDays: saved.netDays, assignedRepresentative: Boolean(representativeId) });
    return saved;
  });
}

export function saveTradeMember(db: PrismaClient, actor: string, companyId: string, userId: string, active: boolean) {
  return db.$transaction(async tx => {
    await lockCompany(tx, companyId);
    const found = active && await tx.user.findFirst({ where: { ...customerWhere, id: userId }, select: { id: true } });
    if (active && !found) throw new AppError(422, "TRADE_MEMBER_REQUIRED", "Choose a verified customer account.");
    if (!active && !await tx.tradeMember.findUnique({ where: { companyId_userId: { companyId, userId } }, select: { userId: true } })) throw missing();
    const member = await tx.tradeMember.upsert({ where: { companyId_userId: { companyId, userId } }, create: { companyId, userId, active }, update: { active } });
    await audit(tx, actor, "member_updated", companyId, { active });
    return member;
  });
}
export function saveTradeLocation(db: PrismaClient, actor: string, companyId: string, input: z.infer<typeof tradeLocationInput>) {
  return db.$transaction(async tx => {
    await lockCompany(tx, companyId);
    const { id, gstin, ...address } = input;
    if (gstin && gstStates[gstin.slice(0, 2) as keyof typeof gstStates] !== input.state)
      throw new AppError(422, "TRADE_LOCATION_GSTIN", "The GSTIN must use the location's state code.");
    const data = { ...address, gstin: gstin ?? null };
    if (id && (await tx.tradeLocation.updateMany({ where: { id, companyId }, data })).count !== 1) throw missing();
    const location = id ? await tx.tradeLocation.findUniqueOrThrow({ where: { id } }) : await tx.tradeLocation.create({ data: { ...data, companyId } });
    await audit(tx, actor, id ? "location_updated" : "location_created", companyId, { locationId: location.id, active: location.active });
    return location;
  });
}
export function saveTradePrice(db: PrismaClient, actor: string, input: TradePriceInput, edit?: { id: string; revision: number }) {
  return db.$transaction(async tx => {
    if (edit) {
      const existing = await tx.tradePriceRule.findUnique({ where: { id: edit.id }, select: { variantId: true } });
      if (!existing) throw missing();
      if (existing.variantId !== input.variantId) throw new AppError(422, "TRADE_RULE_VARIANT_IMMUTABLE", "Create another price rule for a different variant.");
    }
    await lockVariants(tx, [input.variantId]);
    if (!await tx.productVariant.findFirst({ where: { id: input.variantId, active: true, product: storefrontProductWhere() }, select: { id: true } }))
      throw new AppError(422, "TRADE_VARIANT_REQUIRED", "Choose a published product option.");
    if (input.scopeKind === "COMPANY" && !await tx.tradeCompany.findUnique({ where: { id: input.scopeValue }, select: { id: true } }) ||
      input.scopeKind === "CUSTOMER" && !await tx.user.findFirst({ where: { ...customerWhere, id: input.scopeValue }, select: { id: true } }))
      throw new AppError(422, "TRADE_SCOPE_NOT_FOUND", "Choose a valid company or verified customer.");
    const data = { ...input, startAt: new Date(input.startAt), endAt: input.endAt ? new Date(input.endAt) : null };
    if (edit && (await tx.tradePriceRule.updateMany({ where: { ...edit }, data: { ...data, revision: { increment: 1 } } })).count !== 1) throw stale();
    const rule = edit ? await tx.tradePriceRule.findUniqueOrThrow({ where: { id: edit.id } }) : await tx.tradePriceRule.create({ data });
    await audit(tx, actor, edit ? "rule_updated" : "rule_created", rule.id, { revision: rule.revision, active: rule.active, variantId: rule.variantId });
    return rule;
  }, { isolationLevel: "ReadCommitted" });
}

type PriceContext = { company: { id: string; customerGroup: string }; customerId: string; state: string; now: Date };
function matchingRules(context: PriceContext): Prisma.TradePriceRuleWhereInput {
  return { active: true, startAt: { lte: context.now }, AND: [
    { OR: [{ endAt: null }, { endAt: { gt: context.now } }] }, { state: { in: ["", context.state] } },
    { OR: [{ scopeKind: "TRADE", scopeValue: "" }, { scopeKind: "GROUP", scopeValue: context.company.customerGroup },
      { scopeKind: "COMPANY", scopeValue: context.company.id }, { scopeKind: "CUSTOMER", scopeValue: context.customerId }] },
  ] };
}
const ruleSelection = { id: true, scopeKind: true, scopeValue: true, state: true, tiers: true, startAt: true, minimum: true, revision: true } as const;
type Rule = Prisma.TradePriceRuleGetPayload<{ select: typeof ruleSelection }>;
const scopeRank: Readonly<Record<string, number>> = { TRADE: 0, GROUP: 1, COMPANY: 2, CUSTOMER: 3 };
export function selectTradeRule(rules: Rule[]) {
  return [...rules].sort((a, b) => (scopeRank[b.scopeKind] ?? -1) - (scopeRank[a.scopeKind] ?? -1) ||
    Number(Boolean(b.state)) - Number(Boolean(a.state)) || b.startAt.getTime() - a.startAt.getTime() || b.id.localeCompare(a.id))[0];
}
const variantPublic = { id: true, sku: true, title: true, price: true, weightGrams: true, unitCost: true, packageLengthMm: true, packageWidthMm: true, packageHeightMm: true,
  inventory: { select: { onHand: true, reserved: true, tracked: true } },
  product: { select: { id: true, name: true, taxRate: true, hsnCode: true } },
} as const;
export async function browseTradeCatalog(db: Db, userId: string, query: { companyId: string; locationId: string; q?: string; page: number }) {
  const { company, location } = await companyDetails(db, userId, query.companyId, query.locationId);
  const rulesFilter = matchingRules({ company, customerId: userId, state: location.state, now: nowDate() });
  const where = { active: true, inventory: { is: { tracked: true } }, product: storefrontProductWhere(), tradePrices: { some: rulesFilter },
    ...(query.q && { OR: [{ sku: { contains: query.q } }, { product: { name: { contains: query.q } } }] }),
  } satisfies Prisma.ProductVariantWhereInput;
  const [variants, total] = await Promise.all([
    db.productVariant.findMany({ where, select: { ...variantPublic, tradePrices: { where: rulesFilter, select: ruleSelection } },
      orderBy: [{ sku: "asc" }, { id: "asc" }], take: pageSize, skip: (query.page - 1) * pageSize }),
    db.productVariant.count({ where }),
  ]);
  const policies = await tradeDeferredPolicies(db, variants.map(row => row.id));
  return { items: variants.map(variant => {
    const rule = selectTradeRule(variant.tradePrices)!;
    const policy = policies.get(variant.id);
    const deferred = policy?.active ? { mode: policy.mode, availableOn: policy.availableOn, maximum: policy.maximum } : undefined;
    return { variantId: variant.id, name: variant.product.name, sku: variant.sku, title: variant.title, retailMinor: minorNumber(variant.price),
      stock: Math.max(0, (variant.inventory?.onHand ?? 0) - (variant.inventory?.reserved ?? 0)), minimum: rule.minimum, tiers: tradePriceTiers.parse(rule.tiers), deferred,
      beforeRelease: Boolean(policy?.active && policy.mode === "PREORDER" && policy.availableOn > indiaCalendarDate(nowDate())) };
  }), page: query.page, pages: Math.max(1, Math.ceil(total / pageSize)) };
}

export async function browseTradeKits(db: Db, userId: string, companyId: string, locationId: string) {
  const { company, location } = await companyDetails(db, userId, companyId, locationId);
  const kits = (await adminTradeKits(db)).filter(row => row.kit.active);
  const variantIds = [...new Set(kits.flatMap(row => row.kit.components.map(component => component.variantId)))];
  const rulesFilter = matchingRules({ company, customerId: userId, state: location.state, now: nowDate() });
  const variants = await db.productVariant.findMany({ where: { id: { in: variantIds }, active: true, inventory: { is: { tracked: true } }, product: storefrontProductWhere(), tradePrices: { some: rulesFilter } },
    select: { ...variantPublic, tradePrices: { where: rulesFilter, select: ruleSelection } },
  });
  const policies = await tradeDeferredPolicies(db, variantIds);
  const today = indiaCalendarDate(nowDate());
  return availableTradeKits(kits, variants.filter(variant => {
    const policy = policies.get(variant.id);
    return !(policy?.active && policy.mode === "PREORDER" && policy.availableOn > today);
  }).map(variant => ({ id: variant.id, name: variant.product.name, sku: variant.sku,
    minimum: selectTradeRule(variant.tradePrices)!.minimum, stock: Math.max(0, (variant.inventory?.onHand ?? 0) - (variant.inventory?.reserved ?? 0)) })));
}

export function requestTradeDeferred(db: PrismaClient, userId: string, input: TradeDeferredRequest) {
  return db.$transaction(async tx => {
    await lockCompany(tx, input.companyId);
    await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${userId} FOR UPDATE`;
    const { company, location } = await companyDetails(tx, userId, input.companyId, input.locationId);
    await lockVariants(tx, [input.variantId]);
    await tx.$queryRaw`SELECT id FROM \`Inventory\` WHERE variantId = ${input.variantId} FOR UPDATE`;
    const rulesFilter = matchingRules({ company, customerId: userId, state: location.state, now: nowDate() });
    const variant = await tx.productVariant.findFirst({ where: { id: input.variantId, active: true, inventory: { is: { tracked: true } }, product: storefrontProductWhere(), tradePrices: { some: rulesFilter } },
      select: { ...variantPublic, tradePrices: { where: rulesFilter, select: ruleSelection } } });
    if (!variant) throw missing();
    return createDeferredRequest(tx, userId, input, { companyName: company.name, locationLabel: location.label, productName: variant.product.name, sku: variant.sku,
      stock: Math.max(0, (variant.inventory?.onHand ?? 0) - (variant.inventory?.reserved ?? 0)), minimum: selectTradeRule(variant.tradePrices)!.minimum });
  }, { isolationLevel: "ReadCommitted" });
}

async function quote(db: Db, input: TradeQuoteInput, userId: string, settings: StorefrontConfig, hostname: string, now: Date) {
  const { company, customer, location } = await companyDetails(db, userId, input.companyId, input.locationId);
  const { lines: quantities, kits } = await expandTradeKits(db, input, false);
  const deferred = await requireDeferredConversion(db, input, userId);
  const ruleFilter = matchingRules({ company, customerId: userId, state: location.state, now });
  const variants = await db.productVariant.findMany({ where: { id: { in: quantities.map(line => line.variantId) }, active: true, product: storefrontProductWhere(now) },
    select: { ...variantPublic, tradePrices: { where: ruleFilter, select: ruleSelection } },
  });
  const policies = await tradeDeferredPolicies(db, quantities.map(line => line.variantId));
  const lines = quantities.map(line => {
    const variant = variants.find(entry => entry.id === line.variantId), rule = variant && selectTradeRule(variant.tradePrices);
    if (!variant || !rule) throw new AppError(409, "TRADE_LINE_UNAVAILABLE", "A product is no longer available to this company at the chosen location.");
    const policy = policies.get(line.variantId);
    if (policy?.active && policy.mode === "PREORDER" && policy.availableOn > indiaCalendarDate(now))
      throw new AppError(409, "TRADE_PREORDER_REQUIRED", `${variant.sku} can be requested for preorder until its release date.`);
    if (line.quantity < rule.minimum) throw new AppError(422, "TRADE_MINIMUM_QUANTITY", `${variant.sku} requires at least ${rule.minimum} units.`);
    const tier = tradePriceTiers.parse(rule.tiers).filter(step => line.quantity >= step.from).at(-1);
    if (!tier) throw new AppError(422, "TRADE_MINIMUM_QUANTITY", `${variant.sku} does not have a tier for that quantity.`);
    if (!variant.inventory?.tracked) throw new AppError(409, "TRADE_TRACKING_REQUIRED", "Wholesale purchases require inventory tracking for every option.");
    if (variant.inventory.onHand - variant.inventory.reserved < line.quantity) throw new AppError(409, "TRADE_INSUFFICIENT_STOCK", `Not enough available stock for ${variant.sku}.`);
    return { ...line, priceMinor: tier.priceMinor, name: variant.product.name, sku: variant.sku, unitPrice: tier.priceMinor / 100, product: { hsnCode: variant.product.hsnCode, taxRate: Number(variant.product.taxRate) },
      productId: variant.product.id, weightGrams: variant.weightGrams, packageLengthMm: variant.packageLengthMm, packageWidthMm: variant.packageWidthMm,
      packageHeightMm: variant.packageHeightMm, ruleId: rule.id, ruleRevision: rule.revision, unitCost: variant.unitCost };
  });
  if (!settings.manualDeliveryEnabled) throw new AppError(409, "TRADE_DELIVERY_DISABLED", "Enable manual delivery before placing a local trade order.");
  const subtotalMinor = lines.reduce((sum, line) => sum + line.priceMinor * line.quantity, 0);
  const weightGrams = lines.reduce((sum, line) => sum + line.weightGrams * line.quantity, 0);
  if (subtotalMinor > 1_500_000_000) throw new AppError(422, "TRADE_ORDER_LIMIT", "This order exceeds the local trade value limit. Split the purchase into separate orders.");
  const rates = getManualDeliveryRates(settings, { destination: location.postalCode, weightGrams, subtotal: subtotalMinor / 100,
    cod: false, country: "IN", state: location.state, city: location.city, lines });
  const rate = rates.find(option => option.fulfillment !== "PICKUP");
  if (!rate) throw new AppError(422, "TRADE_ADDRESS_UNSERVICEABLE", "No manual delivery service is available for the company location.");
  const charge = rate.eligibleForFreeDelivery !== false && freeDeliveryQualifies(settings, subtotalMinor / 100) ? 0 : rate.amount.amount;
  const taxPolicy = await loadGst(db, hostname);
  const gst = applyCheckoutTax(taxPolicy, settings, { lines, discount: 0, shipping: charge, codFee: 0, country: "IN", state: location.state,
    gstin: location.gstin || undefined, exemption: taxPolicy.policy.enabled ? await loadGstExemption(db, userId) : undefined });
  const itemTaxes = lines.map((line, index) => gst ? gst.lines[index]!.addedTaxMinor : Math.round(line.priceMinor * line.quantity * line.product.taxRate / 100));
  const taxMinor = gst?.addedTaxMinor ?? itemTaxes.reduce((sum, value) => sum + value, 0);
  const shippingMinor = Math.round(charge * 100);
  const totalMinor = subtotalMinor + taxMinor + shippingMinor;
  const dueDate = new Date(`${indiaCalendarDate(now)}T00:00:00Z`);
  dueDate.setUTCDate(dueDate.getUTCDate() + company.netDays);
  const selection = { provider: "manual", service: rate.service, label: rate.label, etaDays: rate.etaDays, ...deliveryRateExtras(rate),
    ...(rate.etaMinDays !== undefined && { etaMinDays: rate.etaMinDays }), quotedAmount: rate.amount.amount, chargedAmount: charge, currency: "INR" };
  const content = { lines: lines.map(({ name, sku, variantId, quantity, priceMinor }, index) => ({ name, sku, variantId, quantity, priceMinor, taxMinor: itemTaxes[index]! })),
    kits: kits.map(({ kitId, quantity, name }) => ({ kitId, quantity, name })),
    companyName: company.name, locationLabel: location.label, subtotalMinor, shippingMinor, taxMinor, totalMinor, netDays: company.netDays,
    dueDate: dueDate.toISOString().slice(0, 10), currency: "INR", deliveryLabel: rate.label, gst: publicGstQuote(gst) };
  const fingerprint = createHash("sha256").update(JSON.stringify([content, company.id, company.revision, location, taxPolicy.revision, selection,
    lines.map(line => [line.ruleId, line.ruleRevision]), kits, deferred?.id])).digest("hex");
  return { content: { ...content, fingerprint }, lines, company, location, customer, selection, dueDate, gst, itemTaxes, weightGrams, deferred };
}
export async function getTradeQuote(db: Db, input: TradeQuoteInput, userId: string, settings: StorefrontConfig, hostname: string) {
  return (await quote(db, input, userId, settings, hostname, nowDate())).content;
}

export function placeTradeOrder(db: PrismaClient, input: z.infer<typeof tradeCheckoutInput>, userId: string, settings: StorefrontConfig, hostname: string) {
  return db.$transaction(async tx => {
    await lockCompany(tx, input.quote.companyId);
    await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${userId} FOR UPDATE`;
    const existing = await tx.tradePurchase.findUnique({ where: { companyId_poNumber: { companyId: input.quote.companyId, poNumber: input.poNumber } }, include: purchaseView });
    if (existing) {
      if (existing.order.userId !== userId || existing.fingerprint !== input.fingerprint)
        throw new AppError(409, "TRADE_PO_REUSED", "This company already used the purchase order number.");
      return { purchase: presentPurchase(existing), replayed: true };
    }
    await companyDetails(tx, userId, input.quote.companyId, input.quote.locationId);
    const expanded = await expandTradeKits(tx, input.quote, true);
    await lockVariants(tx, expanded.lines.map(line => line.variantId));
    const now = nowDate();
    const review = await quote(tx, input.quote, userId, settings, hostname, now);
    if (review.content.fingerprint !== input.fingerprint) throw new AppError(409, "TRADE_QUOTE_CHANGED", "The trade quote changed. Review the current totals.");
    if (review.gst) await verifyGstRevision(tx, review.gst, userId);
    const { company, customer, location, content, selection } = review;
    const representative = company.representative ? await tx.localStaffMember.findFirst({ where: { id: company.representative, ...representativeWhere }, select: { displayName: true } }) : null;
    const orderId = randomUUID();
    for (const line of review.lines) {
      const changed = await tx.$executeRaw`UPDATE \`Inventory\` SET reserved = reserved + ${line.quantity}, version = version + 1
        WHERE variantId = ${line.variantId} AND tracked = TRUE AND onHand - reserved >= ${line.quantity}`;
      if (changed !== 1) throw new AppError(409, "TRADE_INSUFFICIENT_STOCK", `Not enough available stock for ${line.sku}.`);
      const inventory = await tx.inventory.findUniqueOrThrow({ where: { variantId: line.variantId }, select: { id: true } });
      await tx.inventoryMovement.create({ data: { inventoryId: inventory.id, quantity: 0, reason: "ORDER_RESERVED", referenceId: orderId } });
    }
    const address = { line1: location.line1, city: location.city, state: location.state, postalCode: location.postalCode, country: "IN" };
    const amount = content.totalMinor / 100;
    await tx.order.create({ data: {
      id: orderId, number: `TRADE-${orderId.replaceAll("-", "").slice(0, 20).toUpperCase()}`, userId, status: "PAYMENT_PENDING", subtotal: content.subtotalMinor / 100, tax: content.taxMinor / 100,
      shipping: content.shippingMinor / 100, total: amount, idempotencyKey: `local-trade:${company.id}:${input.poNumber}`,
      addressSnapshot: { contact: { name: customer.name, email: customer.email ?? "", phone: customer.contactMobile ?? customer.mobile ?? "" }, shipping: address, billing: address,
        ...(location.gstin && { gstin: location.gstin }), ...(review.gst && { gst: review.gst }), shippingSelection: { ...selection, quotedAt: now.toISOString() },
        notificationBusiness: { storeName: settings.storeName, legalName: settings.legalName, businessAddress: settings.businessAddress,
          businessGstin: settings.businessGstin, supportEmail: settings.supportEmail, supportPhone: settings.supportPhone },
        paymentMethod: "manual_bank", localTradeOrder: true, tradeKits: content.kits, shippingWeightGrams: review.weightGrams,
        ...(settings.returnRequestWindowDays > 0 && { returnRequestWindowDays: settings.returnRequestWindowDays }) },
      items: { create: review.lines.map((line, index) => ({ variantId: line.variantId, name: line.name, sku: line.sku, attributes: {}, unitPrice: line.unitPrice,
        unitCostSnapshot: line.unitCost, quantity: line.quantity, tax: review.itemTaxes[index]! / 100 })) },
      history: { create: { toStatus: "PAYMENT_PENDING", actorId: userId, source: "B2B_CHECKOUT" } },
      payments: { create: { provider: "manual_bank", amount, currency: "INR", status: "CREATED", idempotencyKey: `local-trade:${orderId}` } },
    } });
    const purchase = await tx.tradePurchase.create({ data: { orderId, companyId: company.id, poNumber: input.poNumber, fingerprint: input.fingerprint,
      companyName: company.name, locationLabel: location.label, netDays: company.netDays, dueDate: review.dueDate,
      representative: representative?.displayName, commissionBps: representative ? company.commissionBps : 0,
      commissionBaseMinor: review.gst ? content.subtotalMinor - review.gst.includedTaxMinor : content.subtotalMinor }, include: purchaseView });
    if (review.deferred) await recordDeferredConversion(tx, review.deferred, orderId);
    await audit(tx, userId, "order_placed", orderId, { companyId: company.id, netDays: company.netDays });
    return { purchase: presentPurchase(purchase), replayed: false };
  }, { isolationLevel: "ReadCommitted" });
}

export async function receiveTradePayment(db: PrismaClient, id: string, bankReference: string, userId: string) {
  if (!await db.tradePurchase.findUnique({ where: { orderId: id }, select: { orderId: true } })) throw missing();
  await recordManualPayment(db, id, { bankReference, confirmed: true }, userId);
  return presentPurchase(await db.tradePurchase.findUniqueOrThrow({ where: { orderId: id }, include: purchaseView }), true);
}
