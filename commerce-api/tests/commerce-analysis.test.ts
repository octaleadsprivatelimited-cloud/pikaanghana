import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { readCommerceAnalysis } from "../src/commerce-analysis.js";
import { renderCommerceAnalysis } from "../src/commerce-analysis-export.js";
import { remainingOrderCost, reviseOrderCost } from "../src/historical-order-cost.js";
import { createLocalAnalysisSchedule, deleteLocalAnalysisSchedule, listLocalAnalysisSchedules, readLocalAnalysisArtifact, runLocalAnalysisSchedules } from "../src/local-analysis-schedules.js";
import { PrismaPersistence } from "../src/persistence.js";
import { readStorePerformance } from "../src/store-performance.js";

it("preserves recorded and unknown costs through added units and restocking", () => {
  const original = { quantity: 1, unitCostSnapshot: new Prisma.Decimal("15.50"), attributes: {} };
  const lots = reviseOrderCost(original, 3, new Prisma.Decimal("20.25"));
  expect(lots).toEqual([{ count: 1, unitMinor: "1550" }, { count: 2, unitMinor: "2025" }]);
  expect(remainingOrderCost(3, original.unitCostSnapshot, { historicalCostLots: lots }, 1)).toEqual({ known: 3575n, missingUnits: 0 });
  expect(reviseOrderCost({ ...original, unitCostSnapshot: null }, 2, new Prisma.Decimal(2))).toEqual([{ count: 1, unitMinor: null }, { count: 1, unitMinor: "200" }]);
  expect(remainingOrderCost(1, null, {}, 0)).toEqual({ known: 0n, missingUnits: 1 });
});

describe.skipIf(process.env.RUN_DB_TESTS !== "1")("local commerce report workspaces", () => {
  it("reports recognized receipt and gross-profit evidence using historical costs and renders usable files", async () => {
    const persistence = new PrismaPersistence(), { db } = persistence;
    const [userId, categoryId, productId, variantId, orderId, giftOrderId, oldId, returnRequestId, itemId] = Array.from({ length: 9 }, randomUUID) as [string, string, string, string, string, string, string, string, string];
    const tag = `report-fixture-${orderId}`;
    try {
      await db.user.create({ data: { id: userId, name: "Private Test Name", email: `${tag}@example.test` } });
      await db.category.create({ data: { id: categoryId, name: "Fixture category", slug: tag } });
      await db.product.create({ data: { id: productId, name: "Fixture product", description: "Local reporting fixture", slug: tag, categoryId,
        variants: { create: { id: variantId, sku: tag, title: "Default", price: 100, mrp: 100, weightGrams: 5, unitCost: 99, attributes: {},
          inventory: { create: { onHand: 10, reserved: 2 } } } } } });
      const before = new Date("2004-06-03T18:27:00Z"), inRange = new Date("2004-06-03T18:30:01Z");
      await db.order.create({ data: { id: oldId, idempotencyKey: oldId, number: `${tag}-prior`, createdAt: before, userId,
        status: "DELIVERED", subtotal: 200, discount: 20, tax: 18, shipping: 10, total: 208, currency: "INR", addressSnapshot: { paymentMethod: "cod" },
        history: { create: { fromStatus: "SHIPPED", toStatus: "DELIVERED", source: "SPLIT_FULFILLMENT" } },
        items: { create: { variantId, name: "=2+2", sku: tag, unitPrice: 100, quantity: 2, tax: 18, attributes: {} } },
      } });
      await db.order.create({ data: { id: orderId, number: tag, idempotencyKey: orderId, createdAt: inRange, userId, status: "RETURNED",
        subtotal: 200, discount: 20, tax: 18, shipping: 10, total: 208, currency: "INR",
        addressSnapshot: { paymentMethod: "cashfree", contact: { email: "very-private@example.test" }, shipping: { city: "Hyderabad", state: "Telangana", country: "IN" },
          shippingSelection: { service: "STANDARD", provider: "manual" }, campaign: { source: "catalog", medium: "email", tag: "launch" } },
        history: { create: { toStatus: "PAYMENT_PENDING", source: "CHECKOUT" } },
        items: { create: { id: itemId, variantId, name: "=2+2", sku: tag, unitPrice: 100, quantity: 2, unitCostSnapshot: 35, tax: 18, attributes: {} } },
        payments: { create: { provider: "cashfree", currency: "INR", amount: 208, status: "PARTIALLY_REFUNDED", verifiedAt: inRange,
          gatewayTransactionId: `${tag}-captured`, idempotencyKey: `${tag}-captured`,
          refunds: { create: { amount: 104, status: "SUCCEEDED", idempotencyKey: `${tag}-refund` } },
        } },
      } });
      await db.returnRequest.create({ data: { id: returnRequestId, orderId, status: "REFUNDED", reason: "Unused returned item",
        items: { create: { orderItemId: itemId, quantity: 1, restocked: 1 } },
      } });
      await db.order.create({ data: { id: giftOrderId, idempotencyKey: giftOrderId, number: `${tag}-gift`, createdAt: inRange, userId,
        status: "CONFIRMED", subtotal: 100, discount: 0, tax: 0, shipping: 0, total: 100, currency: "INR", addressSnapshot: { paymentMethod: "gift_card" },
        items: { create: { variantId, name: "=2+2", sku: tag, unitPrice: 100, unitCostSnapshot: 35, quantity: 1, tax: 0, attributes: {} } },
        payments: { create: { provider: "gift_card", currency: "INR", amount: 100, status: "CAPTURED", verifiedAt: inRange, externalId: `gift:${giftOrderId}`, idempotencyKey: giftOrderId } },
      } });
      const range = { from: "2004-06-04", to: "2004-06-04" };
      const product = await readCommerceAnalysis(db, { ...range, group: "PRODUCT" });
      expect(product.current).toMatchObject({ orders: 2, units: 3, grossMinor: "30000", netSalesMinor: "19000", revenueMinor: "20400", costMinor: "7000", grossProfitMinor: "12000", repeatBuyers: 1 });
      expect(product.prior).toMatchObject({ orders: 1, costMinor: null, grossProfitMinor: null, missingCostUnits: 2 });
      expect(product.realizedLifetimeMinor).toBe("41200");
      expect(product.rows).toContainEqual(expect.objectContaining({ key: productId, current: expect.objectContaining({ grossProfitMinor: "12000" }) }));
      const overview = await readStorePerformance(db, { ...range, interval: "DAY" });
      expect(overview.totals).toMatchObject({ orders: 2, revenueMinor: "20400" });
      const acquisition = await readCommerceAnalysis(db, { ...range, group: "ACQUISITION" });
      expect(acquisition.rows).toContainEqual(expect.objectContaining({ key: "catalog · email · launch", current: expect.objectContaining({ revenueMinor: "10400" }) }));
      const stock = await readCommerceAnalysis(db, { ...range, group: "INVENTORY" });
      expect(stock.rows).toContainEqual(expect.objectContaining({ label: tag, current: expect.objectContaining({ stockAvailable: 8 }) }));
      const csv = (await renderCommerceAnalysis(product, "csv")).bytes.toString();
      expect(csv).toContain("'=2+2"); expect(csv).toContain("Unavailable");
      expect(csv).not.toContain("very-private@example.test"); expect(csv).not.toContain("Private Test Name");
      const xlsx = await renderCommerceAnalysis(product, "xlsx");
      expect(xlsx.bytes.readUInt32LE(0)).toBe(0x04034b50);
      expect(xlsx.bytes.toString()).toContain('<c t="inlineStr"><is><t xml:space="preserve">=2+2');
      expect((await renderCommerceAnalysis(product, "pdf")).bytes.subarray(0, 4).toString()).toBe("%PDF");
      await db.order.update({ where: { id: giftOrderId }, data: {
        subtotal: 110, discount: 10, addressSnapshot: { paymentMethod: "gift_card", gst: { pricing: "INCLUSIVE", includedTaxMinor: 909, lines: [{ listedMinor: 11000, rate: 10 }] } },
      } });
      const inclusiveTax = await readCommerceAnalysis(db, { ...range, group: "PRODUCT" });
      expect(inclusiveTax.current).toMatchObject({ grossMinor: "30000", discountMinor: "2909", netSalesMinor: "18091", taxMinor: "2709", revenueMinor: "20400", grossProfitMinor: "11091" });
    } finally {
      const orderIds = [orderId, oldId, giftOrderId];
      await db.returnRequest.deleteMany({ where: { id: returnRequestId } });
      await db.refund.deleteMany({ where: { payment: { orderId: { in: orderIds } } } });
      await db.payment.deleteMany({ where: { orderId: { in: orderIds } } });
      await db.order.deleteMany({ where: { id: { in: orderIds } } });
      await db.product.deleteMany({ where: { id: productId } });
      await db.category.deleteMany({ where: { id: categoryId } });
      await db.user.deleteMany({ where: { id: userId } });
      await persistence.disconnect();
    }
  });

  it("delivers one private report artifact when multiple workers run the same schedule", async () => {
    const persistence = new PrismaPersistence(), { db } = persistence;
    const owner = randomUUID();
    let id: string | undefined;
    try {
      await db.user.create({ data: { id: owner, name: "Schedule fixture" } });
      const created = await createLocalAnalysisSchedule(db, owner, { cadence: "DAILY", active: true, group: "DAY", format: "xlsx", label: "Local daily fixture" }, new Date("2007-06-01T12:00:00Z"));
      id = created.id;
      expect(created.nextRunAt).toBe("2007-06-02T00:30:00.000Z");
      const runs = await Promise.all([runLocalAnalysisSchedules(db, new Date("2007-06-02T01:00:00Z")), runLocalAnalysisSchedules(db, new Date("2007-06-02T01:00:00Z"))]);
      expect(runs.reduce((n, run) => n + run.processed, 0)).toBe(1);
      const saved = await readLocalAnalysisArtifact(db, owner, id);
      expect(saved.report.query.to).toBe("2007-06-01");
      expect(saved.format).toBe("xlsx");
      await expect(readLocalAnalysisArtifact(db, randomUUID(), id)).rejects.toMatchObject({ status: 404 });
      expect((await listLocalAnalysisSchedules(db, owner))[0]?.lastRunAt).toBe("2007-06-02T01:00:00.000Z");
    } finally {
      if (id) await deleteLocalAnalysisSchedule(db, owner, id);
      await db.auditLog.deleteMany({ where: { userId: owner } });
      await db.user.deleteMany({ where: { id: owner } });
      await persistence.disconnect();
    }
  });
});
