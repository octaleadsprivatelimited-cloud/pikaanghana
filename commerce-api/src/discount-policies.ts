import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import type { z } from "zod";
import { assertCouponCustomer, couponBenefit, couponNeedsCustomer, type CouponRule } from "./coupon-policy.js";
import { AppError } from "./errors.js";
import { matchingCollectionProducts } from "./managed-collections.js";
import type { bulkCouponSchema } from "./schemas.js";
import type { StoredCoupon } from "./store.js";

type Database = PrismaClient | Prisma.TransactionClient;
export const couponTargetList = (value: unknown): string[] => Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
type CouponValues = Omit<StoredCoupon, "used">;
type CartLine = { productId: string; unitPrice: number; quantity: number };

export function couponColumns(coupon: Omit<CouponValues, "code">) {
  return {
    type: coupon.type, value: coupon.value, minimumSpend: coupon.minimumSpend, minimumQuantity: coupon.minimumQuantity ?? 0,
    maximumDiscount: coupon.maximumDiscount ?? null, startsAt: new Date(coupon.startsAt), endsAt: new Date(coupon.endsAt),
    enabled: coupon.enabled, usageLimit: coupon.usageLimit ?? null, perUserLimit: coupon.perUserLimit,
    appliesTo: coupon.appliesTo || "ALL_PRODUCTS",
    productIds: coupon.appliesTo === "SELECTED_PRODUCTS" ? coupon.productIds || [] : [],
    collectionIds: coupon.appliesTo === "SELECTED_COLLECTIONS" ? coupon.collectionIds || [] : [],
    customerIds: coupon.customerIds || [], customerTags: coupon.customerTags || [],
    firstOrderOnly: coupon.firstOrderOnly ?? false, combinesWithOnlineOffer: coupon.combinesWithOnlineOffer ?? true,
    buyQuantity: coupon.type === "BUY_X_GET_Y" ? coupon.buyQuantity ?? null : null,
    rewardQuantity: coupon.type === "BUY_X_GET_Y" ? coupon.rewardQuantity ?? null : null,
    rewardCycleLimit: coupon.type === "BUY_X_GET_Y" ? coupon.rewardCycleLimit ?? null : null,
  };
}

export async function evaluateCoupon(db: Database | undefined, coupon: CouponRule | undefined, lines: CartLine[]) {
  const now = Date.now();
  if (coupon?.appliesTo !== "SELECTED_COLLECTIONS") return couponBenefit(coupon, lines, now);
  if (!db) throw new AppError(503, "DATABASE_REQUIRED", "Collection coupons require the catalog database.");
  const matches = await matchingCollectionProducts(db, coupon.collectionIds ?? [], [...new Set(lines.map(line => line.productId))]);
  return couponBenefit(coupon, lines, now, matches);
}

export async function assertPersistedCouponCustomer(db: Database, coupon: CouponRule, userId?: string) {
  if (!couponNeedsCustomer(coupon)) return;
  const user = userId ? await db.user.findFirst({ where: { id: userId, role: "CUSTOMER", disabledAt: null }, select: { id: true, tags: true } }) : null;
  const hasOrder = user && coupon.firstOrderOnly ? Boolean(await db.order.findFirst({
    where: { userId: user.id }, select: { id: true },
  })) : false;
  assertCouponCustomer(coupon, user ? { id: user.id, tags: couponTargetList(user.tags), hasOrder } : undefined);
}

export async function validateCouponTargets(db: Prisma.TransactionClient, input: Pick<CouponValues, "appliesTo" | "productIds" | "collectionIds" | "customerIds">) {
  const products = input.appliesTo === "SELECTED_PRODUCTS" ? input.productIds ?? [] : [];
  const collections = input.appliesTo === "SELECTED_COLLECTIONS" ? input.collectionIds ?? [] : [];
  const customers = input.customerIds ?? [];
  const [productCount, collectionCount, customerCount] = await Promise.all([
    products.length ? db.product.count({ where: { id: { in: products }, deletedAt: null } }) : 0,
    collections.length ? db.$queryRaw<{ id: string }[]>`SELECT id FROM \`ManagedCollection\` WHERE id IN (${Prisma.join(collections)}) LOCK IN SHARE MODE`.then(rows => rows.length) : 0,
    customers.length ? db.user.count({ where: { id: { in: customers }, role: "CUSTOMER", disabledAt: null } }) : 0,
  ]);
  if (productCount !== products.length) throw new AppError(400, "COUPON_PRODUCT_NOT_FOUND", "One or more selected products no longer exist.");
  if (collectionCount !== collections.length) throw new AppError(400, "COUPON_COLLECTION_NOT_FOUND", "One or more selected collections no longer exist.");
  if (customerCount !== customers.length) throw new AppError(400, "COUPON_CUSTOMER_NOT_FOUND", "One or more selected customer accounts are unavailable.");
}

const digest = (value: string) => createHash("sha256").update(value).digest("hex");

export async function issueCouponBatch(db: PrismaClient, batch: z.infer<typeof bulkCouponSchema>, actorId: string) {
  const key = `coupon-batch:${batch.requestId}`;
  const hash = digest(JSON.stringify({ actorId, batch }));
  const codes = Array.from({ length: batch.count }, (_, index) => `${batch.prefix}-${digest(`${batch.requestId}:${actorId}:${index}`).slice(0, 16).toUpperCase()}`);
  try {
    return await db.$transaction(async tx => {
      await tx.$executeRaw`INSERT INTO \`Setting\` (\`key\`, \`value\`, \`encrypted\`, \`updatedAt\`) VALUES (${key}, '{}', false, NOW(3)) ON DUPLICATE KEY UPDATE \`key\` = \`key\``;
      const previous = (await tx.setting.findUniqueOrThrow({ where: { key }, select: { value: true } })).value;
      if (previous && typeof previous === "object" && !Array.isArray(previous) && "hash" in previous) {
        if (previous.hash !== hash) throw new AppError(409, "COUPON_BATCH_CONFLICT", "This request was already used for a different coupon batch.");
        return { codes, replayed: true };
      }
      await validateCouponTargets(tx, batch.rule);
      const data = couponColumns({ ...batch.rule, startsAt: batch.rule.startsAt.getTime(), endsAt: batch.rule.endsAt.getTime() });
      await tx.coupon.createMany({ data: codes.map(code => ({ ...data, code })) });
      await tx.setting.update({ where: { key }, data: { value: { hash } } });
      await tx.auditLog.create({ data: { userId: actorId, action: "coupon.batch_issued", resource: "Coupon", resourceId: batch.requestId,
        after: { prefix: batch.prefix, count: codes.length },
      } });
      return { codes, replayed: false };
    }, { isolationLevel: "ReadCommitted" });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new AppError(409, "COUPON_BATCH_COLLISION", "A generated code is already in use. Start a new batch.");
    throw error;
  }
}
