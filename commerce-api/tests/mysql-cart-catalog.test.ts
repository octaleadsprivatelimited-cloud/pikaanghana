import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { PrismaPersistence } from "../src/persistence.js";
import { CommerceStore } from "../src/store.js";

describe.skipIf(process.env.RUN_DB_TESTS !== "1")("durable cart and catalog concurrency", () => {
  it.each(["guest", "user"])("keeps concurrent first %s cart writes in a single cart", async owner => {
    const persistence = new PrismaPersistence(), id = crypto.randomUUID();
    const key = `${owner}:${id}`;
    const where = owner === "user" ? { userId: id } : { guestToken: id };
    try {
      if (owner === "user") await persistence.db.user.create({ data: { id, email: `cart-${id}@example.com`, name: "Cart concurrency fixture" } });
      const variants = await persistence.db.productVariant.findMany({ where: { active: true, product: { status: "ACTIVE", deletedAt: null } }, take: 2 });
      expect(variants).toHaveLength(2);
      await Promise.all(variants.map((variant, index) => persistence.saveCartItem(key, variant.id, index + 1)));
      expect(await persistence.db.cart.count({ where })).toBe(1);
      expect(await persistence.readCartItems(key)).toEqual(expect.arrayContaining(variants.map((variant, index) => ({ variantId: variant.id, quantity: index + 1 }))));
      await Promise.all(variants.map(variant => persistence.saveCartItem(key, variant.id, 0)));
      expect(await persistence.readCartItems(key)).toEqual([]);
    } finally {
      await persistence.db.cart.deleteMany({ where });
      if (owner === "user") await persistence.db.user.deleteMany({ where: { id } });
      await persistence.disconnect();
    }
  });

  it("preserves sold stock and reservations when a stale editor saves product metadata", async () => {
    const persistence = new PrismaPersistence(), id = crypto.randomUUID(), variantId = crypto.randomUUID();
    try {
      const template = (await persistence.readAdminProducts())[0]!;
      const product = { ...template, id, slug: `catalog-fixture-${id}`, name: "Catalog concurrency fixture", status: "DRAFT" as const, media: [], variants: [{ ...template.variants[0]!, id: variantId, sku: `FIXTURE-${id}`, stock: 10, reserved: 0 }] };
      await persistence.saveProduct(product);
      await persistence.db.inventory.update({ where: { variantId }, data: { onHand: 8, reserved: 2 } });
      product.description = "An edited description submitted using the original inventory snapshot.";
      await persistence.saveProduct(product);
      expect(await persistence.db.inventory.findUniqueOrThrow({ where: { variantId } })).toMatchObject({ onHand: 8, reserved: 2 });
      expect((await persistence.readAdminProduct(id)).variants[0]).toMatchObject({ stock: 8, reserved: 2 });
      expect((await persistence.readAdminProducts()).find(candidate => candidate.id === id)?.status).toBe("DRAFT");
      expect(await persistence.readStorefrontProduct(id)).toBeNull();
    } finally {
      await persistence.db.product.deleteMany({ where: { id } });
      await persistence.disconnect();
    }
  });

  it.each([false, true])("accepts only one simultaneous scoped checkout (different bodies=%s)", async differentBodies => {
    const persistence = new PrismaPersistence(), id = crypto.randomUUID(), variantId = crypto.randomUUID();
    const prefix = crypto.randomBytes(32).toString("hex"), requestHash = crypto.randomBytes(32).toString("hex");
    const orderWhere = { idempotencyKey: { startsWith: `${prefix}.` } };
    try {
      const template = (await persistence.readAdminProducts())[0]!;
      const product = { ...template, id, slug: `checkout-lock-fixture-${id}`, name: "Checkout concurrency fixture", status: "ACTIVE" as const, media: [], variants: [{ ...template.variants[0]!, id: variantId, sku: `LOCK-${id}`, stock: 10, reserved: 0 }] };
      await persistence.saveProduct(product);
      const store = new CommerceStore();
      const create = (quantity: number, hash: string) => {
        const variant = product.variants[0]!, tax = variant.price * quantity * product.taxRate / 100;
        return store.createOrder({ status: "PAYMENT_PENDING", lines: [{ variantId, name: product.name, sku: variant.sku, quantity, unitPrice: variant.price, tax }], subtotal: variant.price * quantity, tax, discount: 0, shipping: 0, total: Math.round((variant.price * quantity + tax) * 100) / 100, idempotencyKey: `${prefix}.${hash}` });
      };
      const attempts = [create(1, requestHash), create(differentBodies ? 2 : 1, differentBodies ? crypto.randomBytes(32).toString("hex") : requestHash)];
      const results = await Promise.allSettled(attempts.map(order => persistence.saveOrderAndReservations(order, {}, "development")));
      expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
      const rejected = results.find(result => result.status === "rejected") as PromiseRejectedResult;
      expect(rejected.reason).toMatchObject({ code: differentBodies ? "IDEMPOTENCY_CONFLICT" : "CHECKOUT_ALREADY_ACCEPTED" });
      const accepted = await persistence.db.order.findMany({ where: orderWhere, include: { items: true } });
      expect(accepted).toHaveLength(1);
      expect(await persistence.db.inventory.findUniqueOrThrow({ where: { variantId } })).toMatchObject({ onHand: 10, reserved: accepted[0]!.items[0]!.quantity });
    } finally {
      await persistence.db.payment.deleteMany({ where: { order: orderWhere } });
      await persistence.db.orderHistory.deleteMany({ where: { order: orderWhere } });
      await persistence.db.orderItem.deleteMany({ where: { order: orderWhere } });
      await persistence.db.order.deleteMany({ where: orderWhere });
      await persistence.db.product.deleteMany({ where: { id } });
      await persistence.db.setting.deleteMany({ where: { key: `checkout-lock:${prefix}` } });
      await persistence.disconnect();
    }
  });
});
