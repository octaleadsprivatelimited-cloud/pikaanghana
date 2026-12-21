import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { storefrontProductWhere } from "./catalog-publication.js";
import { indiaCalendarDate } from "./store-performance.js";
import { simulatedPaymentMethod } from "./local-checkout-payment-contract.js";

type Db = Prisma.TransactionClient;
const size = 20;
const day = 86_400_000;
const id = z.uuid();
const orderStatuses = ["QUEUED", "READY", "ORDERED", "CANCELLED"] as const;
const verified = { role: "CUSTOMER", verifiedAt: { not: null }, disabledAt: null, email: { endsWith: "@example.test" } } as const;
const stock = (stock: { onHand: number; reserved: number } | null) => Math.max(0, (stock?.onHand ?? 0) - (stock?.reserved ?? 0));
const variantSelect = { id: true, price: true, sku: true, title: true, product: { select: { name: true, slug: true } }, inventory: { select: { onHand: true, reserved: true } } } as const;
const viewSelect = { id: true, userId: true, quantity: true, status: true, readyUntil: true, createdAt: true, variant: { select: variantSelect }, order: { select: { number: true, status: true } } } as const;
type Row = Prisma.RetailBackorderGetPayload<{ select: typeof viewSelect }>;
const toDate = (date: Date) => date.toISOString().slice(0, 10);
const missing = () => new AppError(404, "RETAIL_BACKORDER_NOT_FOUND", "This retail stock request is unavailable.");
const conflict = (message = "This retail stock request changed. Refresh and try again.") => new AppError(409, "RETAIL_BACKORDER_CHANGED", message);
export const backorderVariantParam = z.object({ variantId: id });
export const backorderProductParam = z.object({ productId: id });
export const backorderIdParam = z.object({ id });
export const backorderPolicyInput = z.object({ enabled: z.boolean(), maximum: z.number().int().min(1).max(1000), expectedOn: z.iso.date(), revision: z.number().int().nonnegative() }).strict();
export const backorderCreate = z.object({ variantId: id, quantity: z.number().int().min(1).max(20), requestId: id }).strict();
export const backorderBrowse = z.object({ page: z.coerce.number().int().min(1).max(1000).default(1), status: z.enum(orderStatuses).optional(), q: z.string().trim().max(80).optional() }).strict();
export const backorderAction = z.object({ state: z.enum(["READY", "CANCELLED"]) }).strict();
export const backorderConfirmed = z.object({ confirmed: z.literal(true) }).strict();

async function localCustomer(db: Db, userId: string, lock = false) {
  if (lock) await db.$queryRaw`SELECT id FROM \`User\` WHERE id = ${userId} FOR UPDATE`;
  const user = await db.user.findFirst({ where: { id: userId, ...verified }, select: { id: true, email: true } });
  if (!user?.email?.toLowerCase().endsWith("@example.test")) throw new AppError(403, "BACKORDER_TEST_CUSTOMER_REQUIRED", "Sign in with a verified local test account.");
  return user;
}
async function lockVariant(db: Db, variantId: string) {
  const [lock] = await db.$queryRaw<{ id: string }[]>`SELECT id FROM \`ProductVariant\` WHERE id = ${variantId} FOR UPDATE`;
  if (!lock) throw missing();
}
const trackedInventory = { is: { tracked: true } } as const;
const policyView = (policy: { enabled: boolean; maximum: number; revision: number; expectedOn: Date } | null) => policy ? { ...policy, expectedOn: toDate(policy.expectedOn) } : null;
export function backorderMethodAllowed(provider: string) { return ["cod", "manual_bank"].includes(provider.toLowerCase()) || Boolean(simulatedPaymentMethod(provider)); }

function present(row: Row, now = new Date()) {
  return { id: row.id, quantity: row.quantity, status: row.status, createdAt: row.createdAt.toISOString(), readyUntil: row.readyUntil?.toISOString() ?? null,
    name: row.variant.product.name, slug: row.variant.product.slug, title: row.variant.title, sku: row.variant.sku, variantId: row.variant.id, price: Number(row.variant.price),
    available: stock(row.variant.inventory), expired: Boolean(row.status === "READY" && row.readyUntil && row.readyUntil <= now), order: row.order };
}
async function audit(db: Db, action: string, resourceId: string, userId: string, after: Prisma.InputJsonObject) {
  await db.auditLog.create({ data: { userId, resource: "retail_backorder", resourceId, action: `retail_backorder.${action}`, after } });
}
export async function retailBackorderOffer(db: Db, variantId: string) {
  const variant = await db.productVariant.findFirst({ where: { id: variantId, active: true, inventory: trackedInventory, product: storefrontProductWhere(), retailBackorderPolicy: { enabled: true } },
    select: { inventory: { select: { onHand: true, reserved: true } }, retailBackorderPolicy: { select: { expectedOn: true, maximum: true } } } });
  if (!variant?.retailBackorderPolicy || stock(variant.inventory) > 0) return null;
  return { expectedOn: toDate(variant.retailBackorderPolicy.expectedOn), maximum: Math.min(variant.retailBackorderPolicy.maximum, 20) };
}
export async function retailBackorderOptions(db: Db, productId: string) {
  const variants = await db.productVariant.findMany({ where: { productId, active: true, inventory: trackedInventory, product: storefrontProductWhere(), retailBackorderPolicy: { enabled: true } },
    select: { id: true, inventory: { select: { onHand: true, reserved: true } } }, take: 100 });
  return variants.filter(row => stock(row.inventory) < 1).map(row => row.id);
}
export function saveRetailBackorderPolicy(db: PrismaClient, actor: string, variantId: string, input: z.infer<typeof backorderPolicyInput>) {
  return db.$transaction(async tx => {
    await lockVariant(tx, variantId);
    const existing = await tx.retailBackorderPolicy.findUnique({ where: { variantId } });
    if ((existing?.revision ?? 0) !== input.revision) throw conflict("Reload the current or recently changed backorder policy.");
    const now = new Date(), today = indiaCalendarDate(now);
    if (input.enabled && (input.expectedOn < today || input.expectedOn > indiaCalendarDate(new Date(now.getTime() + 366 * day))))
      throw new AppError(422, "BACKORDER_DATE_RANGE", "Choose an expected date from today through the next year.");
    if (input.enabled) {
      await tx.$queryRaw`SELECT id FROM \`Inventory\` WHERE variantId = ${variantId} FOR UPDATE`;
      if (!await tx.productVariant.findFirst({ where: { id: variantId, active: true, inventory: trackedInventory, product: storefrontProductWhere() }, select: { id: true } })) throw missing();
    }
    const dayLimit = new Date(`${input.expectedOn}T00:00:00Z`);
    const data = { enabled: input.enabled, maximum: input.maximum, expectedOn: dayLimit, revision: input.revision + 1 };
    const updated = await tx.retailBackorderPolicy.upsert({ where: { variantId }, create: { variantId, ...data }, update: data });
    await audit(tx, "policy_saved", variantId, actor, { enabled: input.enabled, maximum: input.maximum, expectedOn: input.expectedOn });
    return policyView(updated);
  }, { isolationLevel: "ReadCommitted" });
}
export async function getRetailBackorderAdmin(db: Db, input: z.infer<typeof backorderBrowse>) {
  const nameMatch = input.q ? { OR: [{ sku: { contains: input.q } }, { product: { name: { contains: input.q } } }] } : undefined;
  const where = { status: input.status || { in: [...orderStatuses] }, ...(nameMatch && { variant: nameMatch }) };
  const [records, total, variants] = await Promise.all([
    db.retailBackorder.findMany({ where, select: viewSelect, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: size, skip: (input.page - 1) * size }),
    db.retailBackorder.count({ where }),
    db.productVariant.findMany({ where: nameMatch ? { active: true, product: storefrontProductWhere(), ...nameMatch } : { retailBackorderPolicy: { isNot: null } },
      select: { ...variantSelect, retailBackorderPolicy: true }, orderBy: { sku: "asc" }, take: 50 }),
  ]);
  return { records: records.map(row => present(row)), page: input.page, pages: Math.max(1, Math.ceil(total / size)),
    variants: variants.map(row => ({ id: row.id, name: row.product.name, title: row.title, sku: row.sku, available: stock(row.inventory), policy: policyView(row.retailBackorderPolicy) })) };
}
export function openRetailBackorder(db: PrismaClient, userId: string, input: z.infer<typeof backorderCreate>) {
  return db.$transaction(async tx => {
    await localCustomer(tx, userId, true);
    await lockVariant(tx, input.variantId);
    const prior = await tx.retailBackorder.findUnique({ where: { id: input.requestId }, select: viewSelect });
    if (prior) {
      if (prior.userId !== userId || prior.variant.id !== input.variantId || prior.quantity !== input.quantity) throw conflict();
      return { entry: present(prior), replayed: true };
    }
    const variant = await tx.productVariant.findFirst({ where: { id: input.variantId, active: true, inventory: trackedInventory, product: storefrontProductWhere(), retailBackorderPolicy: { enabled: true } },
      select: { inventory: { select: { onHand: true, reserved: true } }, retailBackorderPolicy: { select: { maximum: true } } } });
    if (!variant?.retailBackorderPolicy) throw missing();
    if (stock(variant.inventory) > 0) throw new AppError(409, "RETAIL_ITEM_NOW_IN_STOCK", "This option is available. Add it to your bag.");
    const live = { OR: [{ status: "QUEUED" }, { status: "READY", readyUntil: { gt: new Date() } }] };
    if (await tx.retailBackorder.findFirst({ where: { userId, variantId: input.variantId, ...live }, select: { id: true } }))
      throw conflict("You already have a stock request for this option.");
    if (await tx.retailBackorder.count({ where: { userId, ...live } }) >= 10) throw conflict("Close an existing request before creating another one.");
    const queued = await tx.retailBackorder.aggregate({ where: { variantId: input.variantId, ...live }, _sum: { quantity: true } });
    if ((queued._sum.quantity ?? 0) + input.quantity > variant.retailBackorderPolicy.maximum) throw conflict("The local backorder allocation is full.");
    const entry = await tx.retailBackorder.create({ data: { id: input.requestId, variantId: input.variantId, userId, status: "QUEUED", quantity: input.quantity }, select: viewSelect });
    await audit(tx, "requested", entry.id, userId, { variantId: input.variantId, quantity: input.quantity });
    return { entry: present(entry), replayed: false };
  }, { isolationLevel: "ReadCommitted" }).catch((error: unknown) => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw conflict();
    throw error;
  });
}
export async function buyerRetailBackorders(db: Db, userId: string) {
  await localCustomer(db, userId);
  return (await db.retailBackorder.findMany({ where: { userId }, select: viewSelect, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 30 })).map(row => present(row));
}
export function changeRetailBackorder(db: PrismaClient, requestId: string, actor: string, state: "READY" | "CANCELLED", buyer: boolean) {
  return db.$transaction(async tx => {
    if (buyer) await localCustomer(tx, actor, true);
    const initial = await tx.retailBackorder.findUnique({ where: { id: requestId }, select: { variantId: true, userId: true } });
    if (!initial || (buyer && initial.userId !== actor)) throw missing();
    await lockVariant(tx, initial.variantId);
    await tx.$queryRaw`SELECT id FROM \`RetailBackorder\` WHERE id = ${requestId} FOR UPDATE`;
    const row = await tx.retailBackorder.findUnique({ where: { id: requestId }, select: viewSelect });
    if (!row || (buyer && row.userId !== actor)) throw missing();
    const now = new Date();
    if (row.status === state && (state === "CANCELLED" || (row.readyUntil && row.readyUntil > now))) return present(row);
    if (!["QUEUED", "READY"].includes(row.status)) throw conflict();
    if (state === "READY") {
      const active = await tx.productVariant.findFirst({ where: { id: initial.variantId, active: true, product: storefrontProductWhere() }, select: { id: true } });
      const ready = await tx.retailBackorder.aggregate({ where: { variantId: initial.variantId, id: { not: requestId }, status: "READY", readyUntil: { gt: now } }, _sum: { quantity: true } });
      if (!active || stock(row.variant.inventory) - (ready._sum.quantity ?? 0) < row.quantity) throw conflict("Receive enough unreserved stock before marking this request ready.");
    }
    const saved = await tx.retailBackorder.update({ where: { id: requestId }, data: { status: state, readyUntil: state === "READY" ? new Date(now.getTime() + 2 * day) : null }, select: viewSelect });
    await audit(tx, state === "READY" ? "ready" : "cancelled", requestId, actor, { state });
    return present(saved);
  }, { isolationLevel: "ReadCommitted" });
}
export async function readyRetailBackorder(db: Db, requestId: string, userId: string, lines?: { variantId: string; quantity: number }[]) {
  await localCustomer(db, userId);
  const row = await db.retailBackorder.findFirst({ where: { id: requestId, userId, status: "READY", readyUntil: { gt: new Date() }, variant: { active: true, product: storefrontProductWhere() } }, select: viewSelect });
  if (!row) throw missing();
  if (lines && (lines.length !== 1 || lines[0]?.variantId !== row.variant.id || lines[0]?.quantity !== row.quantity))
    throw conflict("Check out this backorder on its own using its approved product and quantity.");
  return present(row);
}
export async function lockRetailBackorderConversion(tx: Db, requestId: string, order: { userId?: string; lines: { variantId: string; quantity: number }[] }) {
  if (!order.userId || order.lines.length !== 1 || !order.lines[0]) throw missing();
  await lockVariant(tx, order.lines[0].variantId);
  await tx.$queryRaw`SELECT id FROM \`RetailBackorder\` WHERE id = ${requestId} FOR UPDATE`;
  await readyRetailBackorder(tx, requestId, order.userId, order.lines);
}
export async function finishRetailBackorder(tx: Db, requestId: string, orderId: string, userId: string) {
  await tx.retailBackorder.update({ where: { id: requestId }, data: { status: "ORDERED", orderId, readyUntil: null } });
  await audit(tx, "ordered", requestId, userId, { orderId });
}
