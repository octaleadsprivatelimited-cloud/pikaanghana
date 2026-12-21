import { allocateMinor } from "./allocate-minor.js";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { couponBenefit } from "./coupon-policy.js";

type Db = Prisma.TransactionClient;
type Line = { productId: string; unitPrice: number; quantity: number };
const key = "discounts:automatic";
const money = z.number().finite().min(0).max(10_000_000).multipleOf(.01);
const merchantRule = z.object({
  id: z.string().uuid(),
  label: z.string().trim().min(2).max(80),
  enabled: z.boolean(),
  priority: z.number().int().min(0).max(1000),
  type: z.enum(["PERCENTAGE", "FIXED_AMOUNT", "FREE_SHIPPING"]),
  value: money,
  minimumSpend: money,
  products: z.array(z.string().uuid()).max(100),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  combinesWithCode: z.boolean(),
  combinesWithOnline: z.boolean(),
}).strict().superRefine((rule, ctx) => {
  if (rule.endsAt <= rule.startsAt) ctx.addIssue({ code: "custom", path: ["endsAt"], message: "End must follow start." });
  if (rule.type === "PERCENTAGE" && rule.value > 100) ctx.addIssue({ code: "custom", path: ["value"], message: "Use a percentage up to 100." });
  if (rule.type !== "FREE_SHIPPING" && rule.value <= 0) ctx.addIssue({ code: "custom", path: ["value"], message: "Enter a positive discount." });
  if (new Set(rule.products).size !== rule.products.length) ctx.addIssue({ code: "custom", path: ["products"], message: "List each product once." });
});
export const automaticDiscountSettings = z.object({
  revision: z.number().int().min(0), combinations: z.enum(["BEST_ONLY", "ALLOW_CODE_AND_AUTOMATIC"]),
  rules: z.array(merchantRule).max(24),
}).strict().refine(value => new Set(value.rules.map(rule => rule.id)).size === value.rules.length, "Use each offer ID once.");

export async function readAutomaticDiscounts(db?: Db) {
  const row = db && await db.setting.findUnique({ where: { key } });
  const parsed = automaticDiscountSettings.safeParse(row?.value);
  return parsed.success ? parsed.data : { revision: 0, combinations: "BEST_ONLY" as const, rules: [] };
}
export async function publishAutomaticDiscounts(db: PrismaClient, actor: string, update: z.infer<typeof automaticDiscountSettings>) {
  return db.$transaction(async tx => {
    await tx.$executeRaw`INSERT INTO \`Setting\` (\`key\`, value, encrypted, updatedAt) VALUES (${key}, '{}', false, NOW(3)) ON DUPLICATE KEY UPDATE \`key\` = \`key\``;
    await tx.$queryRaw`SELECT \`key\` FROM \`Setting\` WHERE \`key\` = ${key} FOR UPDATE`;
    const previous = await readAutomaticDiscounts(tx);
    if (previous.revision !== update.revision) throw new AppError(409, "AUTOMATIC_DISCOUNTS_CHANGED", "Reload the latest offers before saving.");
    const productIds = [...new Set(update.rules.flatMap(rule => rule.products))];
    if (productIds.length && await tx.product.count({ where: { id: { in: productIds }, deletedAt: null } }) !== productIds.length)
      throw new AppError(422, "AUTOMATIC_DISCOUNT_PRODUCT_MISSING", "Select existing products for each product offer.");
    const value = { ...update, revision: previous.revision + 1 };
    await tx.setting.update({ where: { key }, data: { value } });
    await tx.auditLog.create({ data: { userId: actor, action: "discount.automatic_rules_updated", resource: "setting", resourceId: key,
      after: { revision: value.revision, offers: value.rules.length, combinations: value.combinations } } });
    return value;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}

export type AutomaticDiscount = { id: string; label: string; discount: number; freeShipping: boolean; combinesWithOnline: boolean; lineDiscounts?: number[] };
export async function selectAutomaticDiscount(db: Db | undefined, lines: Line[], coupon: { freeShipping: boolean; discount: number; lineDiscounts?: number[] } | undefined,
  shipping: number, now = Date.now()): Promise<AutomaticDiscount | null> {
  const settings = await readAutomaticDiscounts(db);
  if (coupon && settings.combinations !== "ALLOW_CODE_AND_AUTOMATIC") return null;
  const balances = lines.map((line, index) => Math.max(0, Math.round(line.unitPrice * 100) * line.quantity - (coupon?.lineDiscounts?.[index] ?? 0)));
  const couponUnallocated = coupon && !coupon.lineDiscounts ? Math.round(coupon.discount * 100) : 0;
  const limit = Math.max(0, balances.reduce((sum, value) => sum + value, 0) - couponUnallocated);
  const rows = settings.rules.flatMap(rule => {
    const startsAt = Date.parse(rule.startsAt), endsAt = Date.parse(rule.endsAt);
    if (!rule.enabled || startsAt > now || endsAt < now || coupon && !rule.combinesWithCode) return [];
    const targetLines = rule.products.length ? lines.filter(line => rule.products.includes(line.productId)) : lines;
    if (!targetLines.length || targetLines.reduce((total, item) => total + Math.round(item.unitPrice * 100) * item.quantity, 0) < Math.round(rule.minimumSpend * 100)) return [];
    const benefit = couponBenefit({ code: "AUTOMATIC", type: rule.type, value: rule.value, minimumSpend: rule.minimumSpend, startsAt, endsAt, enabled: true, used: 0 }, targetLines, now);
    const targeted = new Set(targetLines);
    const available = balances.map((value, index) => targeted.has(lines[index]!) ? value : 0);
    const lineDiscounts = allocateMinor(available, Math.min(Math.round(benefit.discount * 100), limit));
    const discount = lineDiscounts.reduce((sum, amount) => sum + amount, 0) / 100;
    const freeShipping = benefit.freeShipping && !coupon?.freeShipping;
    if (!discount && (!freeShipping || shipping <= 0)) return [];
    return [{ id: rule.id, label: rule.label, discount, freeShipping, lineDiscounts, combinesWithOnline: rule.combinesWithOnline, priority: rule.priority }];
  });
  rows.sort((a, b) => (b.discount + (b.freeShipping ? shipping : 0)) - (a.discount + (a.freeShipping ? shipping : 0)) || a.priority - b.priority || a.id.localeCompare(b.id));
  const selected = rows[0];
  return selected ? { id: selected.id, label: selected.label, discount: selected.discount, freeShipping: selected.freeShipping, lineDiscounts: selected.lineDiscounts, combinesWithOnline: selected.combinesWithOnline } : null;
}

export async function verifyAutomaticDiscount(tx: Db, lines: Line[], coupon: { freeShipping: boolean; discount: number; lineDiscounts?: number[] } | undefined, shipping: number, expected: AutomaticDiscount | null) {
  await tx.$queryRaw`SELECT \`key\` FROM \`Setting\` WHERE \`key\` = ${key} LOCK IN SHARE MODE`;
  const current = await selectAutomaticDiscount(tx, lines, coupon, shipping);
  if ((current?.id || "") !== (expected?.id || "") || current?.discount !== expected?.discount || current?.freeShipping !== expected?.freeShipping ||
    current?.combinesWithOnline !== expected?.combinesWithOnline ||
    (expected?.lineDiscounts && current?.lineDiscounts?.some((amount, index) => amount !== expected.lineDiscounts?.[index])))
    throw new AppError(409, "CHECKOUT_PRICE_CHANGED", "The current automatic offer changed. Review the updated total.");
}
