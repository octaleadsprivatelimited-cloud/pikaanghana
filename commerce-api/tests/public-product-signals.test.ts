import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { PrismaPersistence } from "../src/persistence.js";
import { readProductSignals } from "../src/public-product-signals.js";

it.skipIf(process.env.RUN_DB_TESTS !== "1")("ranks confirmed sales without publishing hidden products or unapproved reviews", async () => {
  const persistence = new PrismaPersistence();
  const { db } = persistence;
  const prefix = `product-signals-${randomUUID()}`;
  const buyer = randomUUID();
  const categoryId = randomUUID();
  const now = new Date();
  try {
    await db.category.create({ data: { id: categoryId, name: prefix, slug: prefix } });
    await db.user.create({ data: { id: buyer, name: "Synthetic buyer", email: `${prefix}@example.test` } });
    const product = (slug: string, status: string) => db.product.create({ data: { categoryId, name: slug, slug, status, description: "Synthetic product", variants: { create: { sku: slug, title: "Fixture", price: 20, mrp: 20, weightGrams: 100, attributes: {} } } }, include: { variants: true } });
    const [published, draft] = await Promise.all([product(`${prefix}-public`, "ACTIVE"), product(`${prefix}-draft`, "DRAFT")]);
    const sale = (variantId: string, number: string, days: number, confirmed: boolean) => db.order.create({ data: { number, idempotencyKey: number, userId: buyer, status: confirmed ? "PAID" : "PAYMENT_PENDING",
      createdAt: new Date(now.getTime() - days * 86_400_000), subtotal: 40, total: 40, tax: 0, shipping: 0, addressSnapshot: {},
      items: { create: { variantId, name: "Synthetic item", sku: number, unitPrice: 20, quantity: 2, tax: 0, attributes: {} } },
      ...(confirmed ? { payments: { create: { idempotencyKey: number, provider: "cashfree", status: "CAPTURED", verifiedAt: now, gatewayTransactionId: number, currency: "INR", amount: 40 } } } : {}),
    } });
    await sale(published.variants[0]!.id, `${prefix}-old-order`, 20, true);
    await sale(published.variants[0]!.id, `${prefix}-recent-order`, 4, true);
    await sale(published.variants[0]!.id, `${prefix}-pending`, 1, false);
    await sale(draft.variants[0]!.id, `${prefix}-hidden-order`, 5, true);
    await db.review.create({ data: { productId: published.id, userId: buyer, rating: 2, body: "fixture pending review", status: "PENDING" } });
    await db.review.create({ data: { productId: draft.id, userId: buyer, rating: 5, body: "fixture hidden review", status: "APPROVED" } });
    const rows = await readProductSignals(db, now);
    expect(rows.find(row => row.productId === published.id)).toEqual({ productId: published.id, bestSelling: 4, recentSales: 2, rating: null, ratings: 0 });
    expect(rows.find(row => row.productId === draft.id)).toBeUndefined();
    await db.review.update({ where: { productId_userId: { productId: published.id, userId: buyer } }, data: { status: "APPROVED", rating: 4 } });
    expect((await readProductSignals(db, now)).find(row => row.productId === published.id)).toMatchObject({ rating: 4, ratings: 1 });
  } finally {
    await db.payment.deleteMany({ where: { order: { number: { startsWith: prefix } } } });
    await db.order.deleteMany({ where: { number: { startsWith: prefix } } });
    await db.review.deleteMany({ where: { userId: buyer } });
    await db.product.deleteMany({ where: { categoryId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.user.deleteMany({ where: { id: buyer } });
    await persistence.disconnect();
  }
});
