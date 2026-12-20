import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { PrismaPersistence } from "../src/persistence.js";
import { CommerceStore } from "../src/store.js";
import { couponBenefit } from "../src/coupon-policy.js";

describe.skipIf(process.env.RUN_DB_TESTS !== "1")("persisted product coupons", () => {
  it("aggregates persisted orders and coupon-only discounts without reporting private purchase details", async () => {
    const p = new PrismaPersistence(), code = `REPORT-${crypto.randomUUID().slice(0, 20)}`;
    let couponId: string | undefined;
    try {
      await p.saveCoupon({ code, type: "PERCENTAGE", value: 10, minimumSpend: 0, startsAt: Date.now() - 60000, endsAt: Date.now() + 86400000, enabled: false, perUserLimit: 1 });
      couponId = (await p.db.coupon.findUniqueOrThrow({ where: { code } })).id;
      const snapshots = [
        { status: "CONFIRMED", time: "2025-12-19T18:30:00.000Z", coupon: 10.52, freeShipping: false },
        { status: "DELIVERED", time: "2025-12-20T18:29:59.999Z", coupon: 0, freeShipping: true },
        { status: "REFUNDED", time: "2025-12-20T15:00:00.000Z", coupon: undefined, freeShipping: false },
        { status: "CANCELLED", time: "2025-12-20T04:00:00.000Z", coupon: 19, freeShipping: true },
        { status: "PAYMENT_PENDING", time: "2025-12-20T04:00:00.000Z", coupon: 20, freeShipping: false },
        { status: "CONFIRMED", time: "2025-12-20T18:30:00.000Z", coupon: 99, freeShipping: false },
      ] as const;
      await p.db.order.createMany({ data: snapshots.map(entry => ({
        couponId, status: entry.status, number: `REPORT-${crypto.randomUUID()}`, subtotal: 140, discount: 17, tax: 0, shipping: 0, total: 123.45,
        idempotencyKey: crypto.randomUUID(), createdAt: new Date(entry.time), addressSnapshot: {
          contact: { email: "coupon-private@example.test" },
          ...(entry.coupon === undefined ? {} : { discounts: { coupon: entry.coupon, onlinePayment: 7, couponFreeShipping: entry.freeShipping } }),
        },
      })) });
      const report = await p.readCouponReport({ from: "2025-12-20", to: "2025-12-20" });
      expect(report.rows.find(row => row.code === code)).toEqual({ code, currency: "INR", placed: 5, unpaid: 1, closed: 1, orders: 3, orderValue: 370.35, itemDiscount: 10.52, itemDiscountUnknown: 1, freeShippingOrders: 1 });
      expect(JSON.stringify(report)).not.toContain("coupon-private@example.test");
    } finally {
      if (couponId) await p.db.order.deleteMany({ where: { couponId } });
      await p.db.coupon.deleteMany({ where: { code } });
      await p.disconnect();
    }
  });

  it("retains selected products across reloads and rejects a changed rule before reserving inventory", async () => {
    const p = new PrismaPersistence(), code = `SCOPE-${crypto.randomUUID().slice(0, 20)}`;
    try {
      const store = new CommerceStore(); await p.hydrate(store);
      const product = store.listProducts().find(item => item.variants.some(variant => variant.price > 0))!;
      const variant = product.variants.find(item => item.price > 0)!;
      const coupon = { code, type: "PERCENTAGE" as const, value: 10, minimumSpend: 0, startsAt: Date.now() - 60000, endsAt: Date.now() + 86400000, enabled: true, used: 0, perUserLimit: 1, appliesTo: "SELECTED_PRODUCTS" as const, productIds: [product.id] };
      await p.saveCoupon({ ...coupon, maximumDiscount: 5, usageLimit: 10 });
      await p.saveCoupon(coupon);
      expect(await p.db.coupon.findUnique({ where: { code } })).toMatchObject({ maximumDiscount: null, usageLimit: null });
      const reloaded = new CommerceStore(); await p.hydrate(reloaded);
      expect(reloaded.coupons.get(code)).toMatchObject({ appliesTo: "SELECTED_PRODUCTS", productIds: [product.id], minimumQuantity: 0 });
      const discount = couponBenefit(reloaded.coupons.get(code), [{ productId: product.id, unitPrice: variant.price, quantity: 1 }]).discount;
      const tax = variant.price * product.taxRate / 100;
      const order = store.createOrder({ status: "PAYMENT_PENDING", lines: [{ variantId: variant.id, name: product.name, sku: variant.sku, quantity: 1, unitPrice: variant.price, tax }], subtotal: variant.price, discount, tax, shipping: 0, total: variant.price + tax - discount, idempotencyKey: `coupon-scope:${crypto.randomUUID()}` });
      const inventoryBefore = await p.db.inventory.findUnique({ where: { variantId: variant.id }, select: { onHand: true, reserved: true } });
      await p.saveCoupon({ ...coupon, minimumQuantity: 2 });
      expect(await p.readCoupon(code)).toMatchObject({ minimumQuantity: 2 });
      await expect(p.saveOrderAndReservations(order, "500081", "cod", code)).rejects.toMatchObject({ code: "COUPON_MINIMUM_QUANTITY" });
      expect(await p.db.inventory.findUnique({ where: { variantId: variant.id }, select: { onHand: true, reserved: true } })).toEqual(inventoryBefore);
      await p.saveCoupon({ ...coupon, value: 20 });
      await expect(p.saveOrderAndReservations(order, "500081", "cod", code)).rejects.toMatchObject({ code: "CHECKOUT_PRICE_CHANGED" });
      await p.saveCoupon({ ...coupon, type: "FIXED_AMOUNT", value: 0 });
      const shippingOrder = { ...order, discount: 0, invoiceSnapshot: { discounts: { coupon: 0, couponFreeShipping: true, onlinePayment: 0 } } };
      await expect(p.saveOrderAndReservations(shippingOrder, "500081", "cod", code)).rejects.toMatchObject({ code: "CHECKOUT_PRICE_CHANGED" });
      expect(await p.db.order.findUnique({ where: { id: order.id } })).toBeNull();
      await p.saveCoupon({ ...coupon, appliesTo: "ALL_PRODUCTS" });
      const all = new CommerceStore(); await p.hydrate(all);
      expect(all.coupons.get(code)).toMatchObject({ appliesTo: "ALL_PRODUCTS", productIds: [] });
    } finally {
      await p.db.coupon.deleteMany({ where: { code } }); await p.disconnect();
    }
  });
});
