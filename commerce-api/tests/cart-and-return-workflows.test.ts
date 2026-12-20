import crypto from "node:crypto";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { PrismaPersistence } from "../src/persistence.js";
import { changeCartLine, moveWishlistToCart, publishWishlistShare, readCartWorkspace, readSharedWishlist, saveCartNote } from "../src/cart-workspace.js";
import { attachReturnPhoto, readReturnLogistics, readReturnPhoto, updateReturnPickup } from "../src/return-logistics.js";
import { estimatedOrderDelivery, publicCourierTrackingLink } from "../src/customer-safe-dto.js";
import type { StoredOrder } from "../src/store.js";

it("uses the India placement date and weekday transit estimates and excludes credential-bearing and unsafe courier URLs", () => {
  const order = { createdAt: "2026-12-04T20:00:00Z", status: "SHIPPED", shippingSelection: { etaDays: 4, etaMinDays: 2 } } as StoredOrder;
  expect(estimatedOrderDelivery(order)).toEqual({ earliest: "2026-12-08", latest: "2026-12-10" });
  expect(estimatedOrderDelivery({ ...order, status: "DELIVERED" })).toBeNull();
  expect(publicCourierTrackingLink("https://courier.example.test/track")).toBe("https://courier.example.test/track");
  expect(publicCourierTrackingLink("https://private:password@courier.example.test/track")).toBeNull();
  expect(publicCourierTrackingLink("javascript:void(0)")).toBeNull();
});

describe.skipIf(process.env.RUN_DB_TESTS !== "1")("local cart and return workflow evidence", () => {
  it("replaces, saves and restores the correct cart line and isolates delivery notes and saved items", async () => {
    const local = new PrismaPersistence(), db = local.db, id = crypto.randomUUID(), other = crypto.randomUUID();
    const variantIds = [crypto.randomUUID(), crypto.randomUUID()];
    try {
      const template = (await local.readAdminProducts())[0]!;
      await local.saveProduct({ ...template, id, slug: `local-bag-${id}`, name: "Synthetic bag set", status: "ACTIVE", media: [],
        variants: variantIds.map((variant, index) => ({ ...template.variants[0]!, id: variant, barcode: null, sku: `BAG-${id}-${index}`, stock: 6, reserved: 0, active: true })) });
      const [from, to] = variantIds as [string, string];
      await local.saveCartItem(`guest:${id}`, from, 2);
      await local.saveCartItem(`guest:${id}`, to, 1);
      await saveCartNote(db, `guest:${id}`, "Leave at the fixture reception desk");
      await expect(changeCartLine(db, `guest:${id}`, { action: "replace", variantId: from, nextVariantId: to, quantity: 3 })).rejects.toMatchObject({ code: "CART_LINE_CHANGED" });
      expect(await local.readCartItems(`guest:${id}`)).toHaveLength(2);
      await changeCartLine(db, `guest:${id}`, { action: "replace", variantId: from, nextVariantId: to, quantity: 2 });
      expect(await local.readCartItems(`guest:${id}`)).toEqual([{ variantId: to, quantity: 3 }]);
      await changeCartLine(db, `guest:${id}`, { action: "save", variantId: to, quantity: 3 });
      expect(await local.readCartItems(`guest:${id}`)).toEqual([]);
      expect(await readCartWorkspace(db, `guest:${id}`)).toMatchObject({ note: "Leave at the fixture reception desk", savedItems: [{ variantId: to, quantity: 3 }] });
      expect(await readCartWorkspace(db, `guest:${other}`)).toEqual({ note: "", savedItems: [] });
      await changeCartLine(db, `guest:${id}`, { action: "restore", variantId: to });
      expect(await local.readCartItems(`guest:${id}`)).toEqual([{ variantId: to, quantity: 3 }]);
      expect((await readCartWorkspace(db, `guest:${id}`)).savedItems).toEqual([]);
    } finally {
      await db.cart.deleteMany({ where: { guestToken: id } });
      await db.product.deleteMany({ where: { id } });
      await local.disconnect();
    }
  });

  it("invalidates an earlier shared wishlist when its owner rotates the link", async () => {
    const local = new PrismaPersistence(), db = local.db, userId = crypto.randomUUID();
    try {
      await db.user.create({ data: { id: userId, name: "Synthetic shopper" } });
      const product = await db.product.findFirstOrThrow({ where: { status: "ACTIVE", deletedAt: null, storefrontEnabled: true, publishAt: null,
        variants: { some: { active: true, inventory: { onHand: { gt: db.inventory.fields.reserved } } } } },
        select: { id: true, variants: { where: { active: true, inventory: { onHand: { gt: db.inventory.fields.reserved } } }, select: { id: true }, take: 1 } },
      });
      await local.saveWishlist(userId, product.id, true);
      const first = await publishWishlistShare(db, userId);
      const stored = await db.wishlistShare.findUniqueOrThrow({ where: { userId } });
      expect(stored.tokenHash).not.toContain(first.token);
      expect(await readSharedWishlist(db, first.token)).toEqual([product.id]);
      const second = await publishWishlistShare(db, userId);
      await expect(readSharedWishlist(db, first.token)).rejects.toMatchObject({ code: "WISHLIST_NOT_FOUND" });
      expect(await readSharedWishlist(db, second.token)).toEqual([product.id]);
      await expect(moveWishlistToCart(db, userId, product.id, crypto.randomUUID())).rejects.toMatchObject({ code: "CART_OPTION_UNAVAILABLE" });
      expect(await readSharedWishlist(db, second.token)).toEqual([product.id]);
      expect(await moveWishlistToCart(db, userId, product.id, product.variants[0]!.id)).toMatchObject({ quantity: 1 });
      expect(await readSharedWishlist(db, second.token)).toEqual([]);
      await expect(moveWishlistToCart(db, userId, product.id, product.variants[0]!.id)).rejects.toMatchObject({ code: "WISHLIST_ITEM_CHANGED" });
    } finally { await db.user.deleteMany({ where: { id: userId } }); await local.disconnect(); }
  });

  it("keeps return images owner-scoped and updates a pickup with replay-safe email queueing", async () => {
    const local = new PrismaPersistence(), db = local.db, id = crypto.randomUUID(), userId = crypto.randomUUID(), returnId = crypto.randomUUID();
    const photo = await sharp({ create: { width: 24, height: 28, channels: 3, background: "#622f2e" } }).png().toBuffer();
    try {
      await db.user.create({ data: { id: userId, name: "Synthetic returns fixture" } });
      await db.order.create({ data: { id, userId, number: `RET-${id}`, status: "RETURN_APPROVED", subtotal: 100, tax: 0, shipping: 0, total: 100,
        addressSnapshot: { contact: { email: "return-fixture@example.test" } }, idempotencyKey: id } });
      await db.returnRequest.create({ data: { id: returnId, userId, orderId: id, reason: "Synthetic return damage fixture", status: "APPROVED" } });
      await expect(attachReturnPhoto(db, returnId, crypto.randomUUID(), photo)).rejects.toMatchObject({ code: "RETURN_NOT_FOUND" });
      await expect(attachReturnPhoto(db, returnId, userId, Buffer.from("not an image"))).rejects.toMatchObject({ code: "RETURN_PHOTO_INVALID" });
      const uploaded = await attachReturnPhoto(db, returnId, userId, photo);
      expect(await attachReturnPhoto(db, returnId, userId, photo)).toEqual(uploaded);
      expect((await readReturnPhoto(db, returnId, uploaded.id, userId)).mimeType).toBe("image/webp");
      await expect(readReturnPhoto(db, returnId, uploaded.id, crypto.randomUUID())).rejects.toMatchObject({ code: "RETURN_PHOTO_NOT_FOUND" });
      const input = { status: "SCHEDULED" as const, courier: "Test courier", trackingNumber: "LOCAL-RETURN-42" };
      await expect(updateReturnPickup(db, returnId, userId, { status: "COLLECTED" })).rejects.toMatchObject({ code: "RETURN_PICKUP_STATE" });
      const scheduled = await updateReturnPickup(db, returnId, userId, input);
      expect(await updateReturnPickup(db, returnId, userId, input)).toEqual(scheduled);
      await updateReturnPickup(db, returnId, userId, { status: "COLLECTED" });
      expect((await readReturnLogistics(db, [returnId])).get(returnId)).toMatchObject({ pickup: { status: "COLLECTED" }, photos: [{ id: uploaded.id }] });
      expect(await db.notification.count({ where: { userId, template: "return.pickup_updated" } })).toBe(2);
    } finally {
      await db.auditLog.deleteMany({ where: { resourceId: returnId } });
      await db.returnRequest.deleteMany({ where: { id: returnId } });
      await db.order.deleteMany({ where: { id } });
      await db.user.deleteMany({ where: { id: userId } });
      await local.disconnect();
    }
  });
});
