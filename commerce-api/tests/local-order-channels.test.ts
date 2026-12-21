import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { readCommerceAnalysis } from "../src/commerce-analysis.js";
import { PrismaPersistence } from "../src/persistence.js";

it.skipIf(process.env.RUN_DB_TESTS !== "1")("filters wholesale and POS orders and attributes only verified receipts to the correct sales channel", async () => {
  const persistence = new PrismaPersistence(), { db } = persistence;
  const [tradeId, posId, pendingId, categoryId, productId, variantId] = Array.from({ length: 6 }, randomUUID) as [string, string, string, string, string, string];
  const createdAt = new Date("2020-03-09T10:00:00.000Z");
  const range = { from: "2020-03-09", to: "2020-03-09" };
  try {
    await db.product.create({ data: { id: productId, name: "Channel attribution sample", slug: productId, description: "",
      category: { create: { id: categoryId, name: "Channel fixture", slug: categoryId } },
      variants: { create: { id: variantId, sku: variantId, title: "Fixture", price: 100, mrp: 100, weightGrams: 10, attributes: {} } },
    } });
    const targets = [
      { id: tradeId, source: "B2B_CHECKOUT", provider: "manual_bank", total: 100, state: "CONFIRMED", verified: true },
      { id: posId, source: "LOCAL_POS", provider: "local_pos", total: 200, state: "DELIVERED", verified: true },
      { id: pendingId, source: "B2B_CHECKOUT", provider: "manual_bank", total: 100, state: "PAYMENT_PENDING", verified: false },
    ] as const;
    for (const target of targets) await db.order.create({ data: {
      id: target.id, number: target.id, idempotencyKey: target.id, status: target.state, subtotal: target.total, total: target.total,
      tax: 0, shipping: 0, createdAt, addressSnapshot: {},
      history: { create: { source: target.source, toStatus: target.state, createdAt } },
      items: { create: { variantId, sku: variantId, name: "Channel attribution sample", unitPrice: 100,
        quantity: target.total / 100, tax: 0, attributes: {}, unitCostSnapshot: 40 } },
      payments: { create: { provider: target.provider, status: target.verified ? "CAPTURED" : "CREATED", amount: target.total, currency: "INR",
        idempotencyKey: target.id + "-payment", verifiedAt: target.verified ? createdAt : null, gatewayTransactionId: target.verified ? target.id : null } },
    } });
    expect(await persistence.readAdminOrderView(tradeId)).toMatchObject({ channel: "B2B", payment: "PAID" });
    expect(await persistence.readAdminOrderView(posId)).toMatchObject({ channel: "POS", payment: "PAID", fulfilment: "FULFILLED" });
    const wholesale = await persistence.listAdminOrdersPage({ page: 1, pageSize: 10, channel: "B2B" });
    expect(wholesale.orders.map(row => row.id)).toContain(tradeId);
    expect(wholesale.orders.map(row => row.id)).not.toContain(posId);
    const report = await readCommerceAnalysis(db, { ...range, group: "CHANNEL" });
    expect(report.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: "Point of sale", current: expect.objectContaining({ revenueMinor: "20000", orders: 1 }) }),
      expect.objectContaining({ label: "Wholesale", current: expect.objectContaining({ revenueMinor: "10000", orders: 1 }) }),
    ]));
  } finally {
    await db.payment.deleteMany({ where: { orderId: { in: [tradeId, posId, pendingId] } } });
    await db.order.deleteMany({ where: { id: { in: [tradeId, posId, pendingId] } } });
    await db.product.deleteMany({ where: { id: productId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await persistence.disconnect();
  }
});
