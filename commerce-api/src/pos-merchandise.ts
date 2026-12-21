import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import type { Principal } from "./security.js";

const limit = 200;
const siteId = z.uuid();
const variantId = z.uuid();
const rule = z.object({ variantId, enabled: z.boolean(), priceMinor: z.number().int().min(1).max(100_000_000).nullable(), stockFloor: z.number().int().min(0).max(100_000) }).strict();
const entry = rule.extend({ revision: z.number().int().positive() });
const record = z.object({ revision: z.number().int().nonnegative(), rules: z.array(entry).max(limit) }).strict();
export const posMerchandiseSite = z.object({ siteId, q: z.string().trim().min(2).max(80).optional() }).strict();
export const posMerchandiseSave = rule.extend({ siteId, revision: z.number().int().nonnegative(), reset: z.boolean().default(false) });
type Db = Prisma.TransactionClient;
type Rule = z.infer<typeof entry>;
const keyFor = (id: string) => `local-pos-merchandise:${id}`;
const unavailable = () => new AppError(404, "POS_MERCHANDISE_SITE", "This POS site is unavailable to your account.");

async function readSitePolicy(db: Db, site: string) {
  const row = await db.setting.findUnique({ where: { key: keyFor(site) }, select: { value: true } });
  if (!row) return { revision: 0, rules: new Map<string, Rule>() };
  const parsed = record.safeParse(row.value);
  if (!parsed.success) throw new AppError(409, "POS_MERCHANDISE_POLICY_INVALID", "This site's merchandise policy needs review.");
  return { revision: parsed.data.revision, rules: new Map(parsed.data.rules.map(value => [value.variantId, value])) };
}
export async function readPosMerchandise(db: Db, site: string) { return (await readSitePolicy(db, site)).rules; }
const has = (actor: Principal, permission: string) => actor.permissions.includes("*") || actor.permissions.includes(permission);
async function siteFor(db: Db, actor: Principal, id: string) {
  const site = await db.warehouseSite.findFirst({ where: { id, kind: { in: ["PRIMARY", "STORE"] }, ...(has(actor, "*") ? {} : { assignments: { some: { userId: actor.sub } } }) }, select: { id: true, label: true, kind: true } });
  if (!site) throw unavailable();
  return site;
}
const sellable = { active: true, product: { status: "ACTIVE", deletedAt: null } } satisfies Prisma.ProductVariantWhereInput;
export async function browsePosMerchandise(db: Db, actor: Principal, query: z.infer<typeof posMerchandiseSite>) {
  const site = await siteFor(db, actor, query.siteId);
  const rules = await readPosMerchandise(db, site.id);
  const where = query.q ? { ...sellable, OR: [{ sku: { contains: query.q } }, { barcode: query.q }, { product: { ...sellable.product, name: { contains: query.q } } }] } : { id: { in: [...rules.keys()] } };
  const variants = await db.productVariant.findMany({ where, select: { id: true, sku: true, title: true, price: true, active: true,
    product: { select: { name: true, status: true, deletedAt: true } }, inventory: { select: { onHand: true, reserved: true } },
    warehouseStock: { where: { siteId: site.id }, select: { onHand: true }, take: 1 } }, orderBy: { sku: "asc" }, take: query.q ? 30 : limit });
  const list = variants.map(variant => ({ variantId: variant.id, sku: variant.sku, name: variant.product.name, title: variant.title, retailMinor: Math.round(Number(variant.price) * 100),
    physical: site.kind === "PRIMARY" ? Math.max(0, (variant.inventory?.onHand ?? 0) - (variant.inventory?.reserved ?? 0)) : variant.warehouseStock[0]?.onHand ?? 0,
    active: variant.active && variant.product.status === "ACTIVE" && !variant.product.deletedAt,
    policy: rules.get(variant.id) ?? null }));
  const known = new Set(list.map(row => row.variantId));
  if (!query.q) for (const rule of rules.values()) if (!known.has(rule.variantId)) list.push({ variantId: rule.variantId, sku: "", name: "Removed product option", title: "", retailMinor: 0, physical: 0, active: false, policy: rule });
  return { site, items: list };
}
export function savePosMerchandise(db: PrismaClient, actor: Principal, input: z.infer<typeof posMerchandiseSave>) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`WarehouseSite\` WHERE id = ${input.siteId} FOR UPDATE`;
    await siteFor(tx, actor, input.siteId);
    const state = await readSitePolicy(tx, input.siteId);
    const current = state.rules;
    const { variantId, enabled, priceMinor, stockFloor, revision, reset } = input;
    const existing = current.get(variantId);
    if ((existing?.revision ?? 0) !== revision) throw new AppError(409, "POS_MERCHANDISE_CHANGED", "Review the current merchandise rule before saving.");
    if (!reset) {
      if (current.size >= limit && !existing) throw new AppError(422, "POS_MERCHANDISE_LIMIT", "Remove an existing POS override before adding another.");
      if (!await tx.productVariant.findFirst({ where: { ...sellable, id: variantId }, select: { id: true } }))
        throw new AppError(404, "POS_MERCHANDISE_VARIANT", "Choose an active product option.");
      current.set(variantId, { variantId, enabled, priceMinor, stockFloor, revision: state.revision + 1 });
    } else current.delete(variantId);
    const value = { revision: state.revision + 1, rules: [...current.values()] };
    const key = keyFor(input.siteId);
    await tx.setting.upsert({ where: { key }, create: { key, value, encrypted: false }, update: { value } });
    await tx.auditLog.create({ data: { userId: actor.sub, resource: "warehouse_site", resourceId: input.siteId,
      action: reset ? "pos.merchandise_reset" : "pos.merchandise_saved", after: { variantId, enabled, priceMinor, stockFloor } } });
    return { rule: current.get(variantId) ?? null };
  }, { isolationLevel: "ReadCommitted" });
}
