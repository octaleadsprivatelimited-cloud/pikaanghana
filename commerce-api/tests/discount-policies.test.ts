import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { assertCouponCustomer, couponBenefit } from "../src/coupon-policy.js";
import { assertPersistedCouponCustomer, evaluateCoupon, issueCouponBatch } from "../src/discount-policies.js";
import { PrismaPersistence } from "../src/persistence.js";
import { bulkCouponSchema } from "../src/schemas.js";
import { CommerceStore } from "../src/store.js";

const rule = {
  type: "FIXED_AMOUNT" as const, value: 20, minimumSpend: 0, startsAt: Date.now() - 60_000,
  endsAt: Date.now() + 86_400_000, enabled: true, perUserLimit: 1,
};

it("matches an account or a normalized tag and checks the first order independently", () => {
  const coupon = { ...rule, code: "NEW-20", used: 0, customerIds: ["selected"], customerTags: [" First   Orders "], firstOrderOnly: true };
  expect(() => assertCouponCustomer(coupon)).toThrow(expect.objectContaining({ code: "COUPON_ACCOUNT_REQUIRED" }));
  expect(() => assertCouponCustomer(coupon, { id: "other", tags: [], hasOrder: false })).toThrow(expect.objectContaining({ code: "COUPON_NOT_APPLICABLE" }));
  expect(() => assertCouponCustomer(coupon, { id: "other", tags: ["First Orders"], hasOrder: false })).not.toThrow();
  expect(() => assertCouponCustomer(coupon, { id: "selected", tags: [], hasOrder: true })).toThrow(expect.objectContaining({ code: "COUPON_FIRST_ORDER_REQUIRED" }));
  const lines = [{ productId: "a", unitPrice: 11, quantity: 1 }, { productId: "b", unitPrice: 100, quantity: 1 }];
  expect(couponBenefit({ ...coupon, appliesTo: "SELECTED_COLLECTIONS" }, lines, Date.now(), new Set(["a"])))
    .toMatchObject({ discount: 11, eligibleSubtotal: 11, appliesTo: "SELECTED_COLLECTIONS" });
});

it("prices a capped Buy X Get Y reward on the cheapest eligible units without reusing paid units", () => {
  const coupon = { ...rule, code: "BUY2", used: 0, type: "BUY_X_GET_Y" as const, value: 50, buyQuantity: 2, rewardQuantity: 1,
    rewardCycleLimit: 2, appliesTo: "SELECTED_PRODUCTS" as const, productIds: ["a", "b"],
  };
  const lines = [{ productId: "a", quantity: 8, unitPrice: 100 }, { productId: "b", quantity: 2, unitPrice: 35.51 }, { productId: "c", quantity: 10, unitPrice: 1 }];
  expect(couponBenefit(coupon, lines).discount).toBe(35.51);
  expect(couponBenefit({ ...coupon, rewardCycleLimit: 1 }, lines).discount).toBe(17.76);
  expect(() => couponBenefit(coupon, [{ productId: "a", quantity: 2, unitPrice: 100 }, lines[2]!]))
    .toThrow(expect.objectContaining({ code: "COUPON_MINIMUM_QUANTITY" }));
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("rechecks published collection and customer evidence, then serializes first-order use across different codes", async () => {
  const p = new PrismaPersistence(), { db } = p;
  const suffix = randomUUID();
  const codes = [`FIRST-${suffix.slice(0, 18)}`, `OTHER-${suffix.slice(0, 18)}`];
  const actorId = randomUUID(), productId = randomUUID(), categoryId = randomUUID(), collectionId = randomUUID(), variantId = randomUUID();
  const orderIds: string[] = [];
  try {
    await db.user.create({ data: { id: actorId, name: "Local first-order shopper", role: "CUSTOMER", tags: ["Launch Group"], email: `${actorId}@example.test` } });
    await db.product.create({ data: { id: productId, name: "Local coupon sample", slug: `coupon-${suffix}`, description: "", status: "ACTIVE",
      taxRate: 0, category: { create: { id: categoryId, slug: `coupon-${suffix}`, name: "Local coupon sample" } },
      variants: { create: { id: variantId, sku: `COUPON-${suffix}`, title: "Default", price: 100, mrp: 100, weightGrams: 100, attributes: {}, inventory: { create: { onHand: 8 } } } },
    } });
    await db.managedCollection.create({ data: { id: collectionId, title: "Local coupon collection", slug: `coupon-${suffix}`, description: "",
      status: "ACTIVE", mode: "MANUAL", rules: { match: "ALL", conditions: [] },
      items: { create: { productId, position: 0 } },
    } });
    for (const code of codes) await p.saveCoupon({ ...rule, code, appliesTo: "SELECTED_COLLECTIONS", collectionIds: [collectionId], customerTags: ["launch group"], firstOrderOnly: true, combinesWithOnlineOffer: false });
    const saved = (await p.readCoupon(codes[0]!))!;
    expect(saved).toMatchObject({ firstOrderOnly: true, combinesWithOnlineOffer: false, customerTags: ["launch group"], collectionIds: [collectionId] });
    await expect(assertPersistedCouponCustomer(db, saved)).rejects.toMatchObject({ code: "COUPON_ACCOUNT_REQUIRED" });
    await expect(assertPersistedCouponCustomer(db, saved, actorId)).resolves.toBeUndefined();
    await expect(evaluateCoupon(db, saved, [{ productId, unitPrice: 100, quantity: 1 }, { productId: randomUUID(), unitPrice: 100, quantity: 1 }]))
      .resolves.toMatchObject({ discount: 20, eligibleSubtotal: 100 });

    const makeOrder = () => {
      const store = new CommerceStore();
      const order = store.createOrder({ userId: actorId, status: "CONFIRMED", lines: [{ variantId, name: "Local coupon sample", sku: `COUPON-${suffix}`, quantity: 1, unitPrice: 100, tax: 0 }],
        subtotal: 100, discount: 20, tax: 0, shipping: 0, total: 80, idempotencyKey: randomUUID(),
        invoiceSnapshot: { paymentMethod: "cod", discounts: { coupon: 20, couponFreeShipping: false, onlinePayment: 0, couponCombinesWithOnlineOffer: false } },
      });
      orderIds.push(order.id);
      return order;
    };
    await db.managedCollection.update({ where: { id: collectionId }, data: { status: "DRAFT" } });
    const unavailable = makeOrder();
    await expect(p.saveOrderAndReservations(unavailable, { paymentMethod: "cod" }, "cod", codes[0])).rejects.toMatchObject({ code: "COUPON_NOT_APPLICABLE" });
    await db.managedCollection.update({ where: { id: collectionId }, data: { status: "ACTIVE" } });
    const attempts = await Promise.allSettled(codes.map(code => p.saveOrderAndReservations(makeOrder(), { paymentMethod: "cod" }, "cod", code)));
    expect(attempts.filter(attempt => attempt.status === "fulfilled")).toHaveLength(1);
    expect(attempts.find(attempt => attempt.status === "rejected")).toMatchObject({ reason: { code: "COUPON_FIRST_ORDER_REQUIRED" } });
    expect(await db.inventory.findUnique({ where: { variantId } })).toMatchObject({ onHand: 7, reserved: 0 });
  } finally {
    await db.inventoryMovement.deleteMany({ where: { inventory: { variantId } } });
    await db.order.deleteMany({ where: { id: { in: orderIds } } });
    await db.coupon.deleteMany({ where: { code: { in: codes } } });
    await db.managedCollection.deleteMany({ where: { id: collectionId } });
    await db.product.deleteMany({ where: { id: productId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.user.deleteMany({ where: { id: actorId } });
    await p.disconnect();
  }
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("issues a whole batch once and rejects a changed idempotent request", async () => {
  const p = new PrismaPersistence(), { db } = p;
  const actorId = randomUUID(), requestId = randomUUID(), prefix = `LOCAL${requestId.slice(0, 10)}`.toUpperCase();
  const batch = bulkCouponSchema.parse({ requestId, prefix, count: 4, rule: {
    ...rule, type: "BUY_X_GET_Y", value: 75, buyQuantity: 1, rewardQuantity: 1, rewardCycleLimit: 2,
  } });
  try {
    await db.user.create({ data: { id: actorId, name: "Local coupon issuer", role: "ADMIN", email: `${actorId}@example.test` } });
    const receipts = await Promise.all([issueCouponBatch(db, batch, actorId), issueCouponBatch(db, batch, actorId)]);
    expect(receipts.filter(receipt => !receipt.replayed)).toHaveLength(1);
    expect(receipts[0]!.codes).toEqual(receipts[1]!.codes);
    expect(await db.coupon.count({ where: { code: { startsWith: prefix } } })).toBe(4);
    expect(await p.readCoupon(receipts[0]!.codes[0]!)).toMatchObject({ type: "BUY_X_GET_Y", value: 75, buyQuantity: 1, rewardQuantity: 1, rewardCycleLimit: 2 });
    expect(await db.auditLog.count({ where: { resourceId: requestId, action: "coupon.batch_issued" } })).toBe(1);
    await expect(issueCouponBatch(db, { ...batch, count: 5 }, actorId)).rejects.toMatchObject({ code: "COUPON_BATCH_CONFLICT" });
  } finally {
    await db.coupon.deleteMany({ where: { code: { startsWith: prefix } } });
    await db.auditLog.deleteMany({ where: { resourceId: requestId } });
    await db.setting.deleteMany({ where: { key: `coupon-batch:${requestId}` } });
    await db.user.deleteMany({ where: { id: actorId } });
    await p.disconnect();
  }
});
