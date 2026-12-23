import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { PrismaPersistence } from "../src/persistence.js";
import { inspectReturnStock } from "../src/return-restocking.js";
import { signAccessToken } from "../src/security.js";
import { defaultStorefrontConfig, storefrontSettingKey } from "../src/storefront-config.js";

const fixtureAdmin = vi.hoisted(() => {
  const previous = process.env.STORE_ADMIN_EMAIL;
  const email = `inventory-tracking-${Math.random().toString(16).slice(2)}@example.test`;
  process.env.STORE_ADMIN_EMAIL = email;
  return { previous, email };
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("tracks policy changes and preserves each item's inventory behavior through retail checkout, cancellation, capture and returns", async () => {
  const persistence = new PrismaPersistence();
  const db = persistence.db;
  const [owner, buyer, productId, categoryId, roleId, untrackedId, trackedId] = Array.from({ length: 7 }, randomUUID) as [string, string, string, string, string, string, string];
  const users = [owner, buyer];
  const prefix = `tracking-${owner.slice(0, 10)}`;
  const origin = "http://127.0.0.1:59721";
  const simulator = "fixture-checkout:settings";
  const settings = [storefrontSettingKey("127.0.0.1"), simulator];
  const original = await db.setting.findMany({ where: { key: { in: settings } } });
  const external = vi.fn<typeof fetch>(async () => { throw new Error("Test checkout must not reach providers"); });
  const config: AppConfig = { NODE_ENV: "test", PORT: 0, DATABASE_URL: process.env.DATABASE_URL ?? "", USE_DATABASE: true,
    JWT_SECRET: "inventory-tracking-local-access-secret", JWT_REFRESH_SECRET: "inventory-tracking-local-refresh-secret",
    INTEGRATION_ENCRYPTION_KEY: "inventory-tracking-local-encryption-secret", CORS_ORIGINS: origin, TRUST_PROXY: "",
    UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://127.0.0.1:4020/uploads" };
  let server: ReturnType<Awaited<ReturnType<typeof createApp>>["app"]["listen"]> | undefined;
  try {
    await db.user.createMany({ data: [
      { id: owner, email: fixtureAdmin.email, name: "Fixture store owner", role: "ADMIN", verifiedAt: new Date() },
      { id: buyer, email: `${buyer}@example.test`, name: "Fixture buyer", role: "CUSTOMER", verifiedAt: new Date() },
    ] });
    await db.role.create({ data: { id: roleId, name: prefix, assignments: { create: { userId: owner } },
      permissions: { create: { permission: { connectOrCreate: { where: { key: "*" }, create: { key: "*" } } } } } } });
    await db.product.create({ data: { id: productId, name: "Synthetic inventory options", slug: prefix, status: "ACTIVE", storefrontEnabled: true,
      description: "Synthetic checkout inventory test", category: { create: { id: categoryId, name: prefix, slug: `${prefix}-category` } },
      variants: { create: [untrackedId, trackedId].map((id, index) => ({ id, title: `Option ${index + 1}`, sku: `${prefix}-${index}`,
        price: 200, mrp: 200, weightGrams: 50, attributes: {}, inventory: { create: { onHand: index * 4 } },
      })) } } });
    await persistence.saveSetting(settings[0]!, { ...defaultStorefrontConfig, manualDeliveryEnabled: true, deliveryCharge: 50, codEnabled: true, requireCodConfirmation: false });
    await persistence.saveSetting(simulator, { enabled: true, mode: "AUTO", revision: 1 });
    const { app } = await createApp({ config, persistence, providerRequest: external });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const call = async (path: string, method = "GET", actor?: string, data?: object, key = randomUUID()) => {
      const auth = actor && signAccessToken({ sub: actor, role: actor === owner ? "ADMIN" : "CUSTOMER", permissions: actor === owner ? ["*"] : [] }, config.JWT_SECRET);
      const response = await fetch(base + path, { method, headers: { origin, "content-type": "application/json", "idempotency-key": key,
        ...(auth && { authorization: `Bearer ${auth}` }) }, ...(data && { body: JSON.stringify(data) }) });
      return { status: response.status, payload: await response.json() };
    };
    const policy = (id: string, version: number, inventoryTracked: boolean, actor = owner) => call(`/api/v1/admin/inventory/${id}/tracking`, "PATCH", actor, { inventoryTracked, version });
    const inventory = (variantId = untrackedId) => db.inventory.findUniqueOrThrow({ where: { variantId } });
    const checkout = "/api/v1/checkout";
    const quote = (lines: Array<{ variantId: string; quantity: number }>, paymentProvider = "cod") => call(`${checkout}/quote`, "POST", buyer, { lines, paymentProvider, postalCode: "500081" });
    const place = (lines: Array<{ variantId: string; quantity: number }>, paymentProvider = "cod", key = randomUUID(), guest = false) => call(checkout, "POST", guest ? undefined : buyer, {
      lines, paymentProvider, postalCode: "500081", acceptedTerms: "2026-12-07", contact: { name: "Fixture Buyer", email: `${buyer}@example.test`, phone: "9876543210" },
      shippingAddress: { line1: "Fixture street", city: "Hyderabad", state: "Telangana", country: "IN" },
    }, key);
    const mixed = [{ variantId: untrackedId, quantity: 2 }, { variantId: trackedId, quantity: 1 }];
    expect((await inventory()).tracked).toBe(true);
    expect((await quote(mixed)).payload.error.code).toBe("INSUFFICIENT_STOCK");
    expect((await policy(untrackedId, 0, false, buyer)).status).toBe(403);
    expect((await policy(trackedId, 0, false)).payload.error.code).toBe("INVENTORY_TRACKING_IN_USE");
    expect((await policy(untrackedId, 12, false)).payload.error.code).toBe("INVENTORY_CHANGED");
    expect((await policy(untrackedId, 0, false)).payload.data).toMatchObject({ version: 1, onHand: 0, reserved: 0, available: 0, inventoryTracked: false, lowStock: false });
    expect((await call(`/api/v1/products/${prefix}`)).payload.data.variants.find((row: { id: string }) => row.id === untrackedId)).toMatchObject({ inventoryTracked: false, stock: 0 });
    expect((await call("/api/v1/cart/items", "PUT", buyer, { variantId: untrackedId, quantity: 2 })).status).toBe(200);
    expect((await call("/api/v1/cart/items", "PUT", buyer, { variantId: untrackedId, quantity: 21 })).status).toBe(200);
    expect((await call("/api/v1/cart/items", "PUT", buyer, { variantId: untrackedId, quantity: 100001 })).status).toBe(400);
    await db.product.update({ where: { id: productId }, data: { metadata: { maxPerOrder: 3, maxPerCustomer: 3 } } });
    expect((await call(`/api/v1/products/${prefix}`)).payload.data).toMatchObject({ maxPerOrder: 3, maxPerCustomer: 3 });
    expect((await call(`/api/v1/products?q=${prefix}`)).payload.data).toContainEqual(expect.objectContaining({ id: productId, maxPerOrder: 3, maxPerCustomer: 3 }));
    expect((await call("/api/v1/cart/items", "PUT", buyer, mixed[0])).status).toBe(200);
    expect((await call("/api/v1/cart/items", "PUT", buyer, { variantId: trackedId, quantity: 2 })).payload.error.code).toBe("ORDER_QUANTITY_LIMIT");
    expect((await quote([...mixed, mixed[1]!])).payload.error.code).toBe("ORDER_QUANTITY_LIMIT");
    expect((await call(`/api/v1/admin/inventory/${untrackedId}`, "PATCH", owner, { quantity: 1, reason: "Fixture adjustment" })).payload.error.code).toBe("INVENTORY_NOT_TRACKED");
    expect((await quote(mixed)).status).toBe(200);
    const same = randomUUID();
    const placed = await Promise.all([place(mixed, "cod", same), place(mixed, "cod", same)]);
    expect(placed.map(result => result.status).sort(), JSON.stringify(placed)).toEqual([200, 201]);
    const codId = placed[0]!.payload.data.order.id as string;
    expect(await db.orderItem.findMany({ where: { orderId: codId } })).toEqual(expect.arrayContaining([
      expect.objectContaining({ variantId: untrackedId, inventoryTracked: false, quantity: 2 }),
      expect.objectContaining({ variantId: trackedId, inventoryTracked: true, quantity: 1 }),
    ]));
    expect(await inventory()).toMatchObject({ onHand: 0, reserved: 0, version: 1 });
    expect(await inventory(trackedId)).toMatchObject({ onHand: 3, reserved: 0 });
    expect((await quote([mixed[0]!])).payload.error.code).toBe("CUSTOMER_QUANTITY_LIMIT");
    expect((await place([mixed[0]!], "cod")).payload.error.code).toBe("CUSTOMER_QUANTITY_LIMIT");
    expect((await call(`${checkout}/quote`, "POST", undefined, { lines: [mixed[0]!], contact: { email: `${buyer}@example.test` }, postalCode: "500081", paymentProvider: "cod" })).payload.error.code).toBe("CUSTOMER_QUANTITY_LIMIT");
    expect((await place([mixed[0]!], "cod", randomUUID(), true)).payload.error.code).toBe("CUSTOMER_QUANTITY_LIMIT");
    expect((await call(`/api/v1/account/orders/${codId}/cancel`, "POST", buyer, {})).status).toBe(200);
    expect(await inventory(trackedId)).toMatchObject({ onHand: 4, reserved: 0 });

    expect((await quote(mixed)).status).toBe(200);
    const racing = await Promise.all([place([mixed[0]!], "cod"), place([mixed[0]!], "cod")]);
    expect(racing.map(result => result.status).sort(), JSON.stringify(racing)).toEqual([201, 409]);
    expect(racing.find(result => result.status === 409)?.payload.error.code).toBe("CUSTOMER_QUANTITY_LIMIT");
    await db.product.update({ where: { id: productId }, data: { metadata: {} } });
    const fixture = await place([mixed[0]!], "local_card");
    expect(fixture.status, JSON.stringify(fixture)).toBe(201);
    const orderId = fixture.payload.data.order.id as string;
    expect((await policy(untrackedId, 1, true)).payload.data).toMatchObject({ version: 2, inventoryTracked: true });
    const paid = await call(`/api/v1/account/test-payments/${orderId}/authorize`, "POST", buyer, { instrumentId: "card_debit_fixture" });
    expect(paid.payload.data, JSON.stringify(paid)).toMatchObject({ status: "PAID", paymentStatus: "CAPTURED" });
    const item = await db.orderItem.findFirstOrThrow({ where: { orderId } });
    const payment = await db.payment.findFirstOrThrow({ where: { orderId } });
    const request = await db.returnRequest.create({ data: { orderId, userId: buyer, reason: "Synthetic damaged order fixture", status: "REFUNDED",
      items: { create: { orderItemId: item.id, quantity: 2 } } }, include: { items: true } });
    await db.refund.create({ data: { paymentId: payment.id, returnRequestId: request.id, amount: 200, status: "SUCCEEDED", idempotencyKey: randomUUID() } });
    const inspection = await inspectReturnStock(db, request.id, owner, randomUUID(), { confirmedInspection: true, note: "Fixture returned item check",
      items: [{ itemId: request.items[0]!.id, sellable: 1, damaged: 1 }] });
    expect(inspection.items[0]).toMatchObject({ inventoryTracked: false, restocked: 0, notRestocked: 1, damaged: 1, remaining: 0 });
    expect(await db.inventoryMovement.count({ where: { inventory: { variantId: untrackedId } } })).toBe(0);
    expect(await inventory()).toMatchObject({ onHand: 0, reserved: 0, version: 2 });
    expect(await db.auditLog.count({ where: { userId: owner, resourceId: untrackedId, action: "inventory.tracking_updated" } })).toBe(2);
    expect((await quote(mixed)).payload.error.code).toBe("INSUFFICIENT_STOCK");
    expect(external).not.toHaveBeenCalled();
  } finally {
    if (fixtureAdmin.previous === undefined) delete process.env.STORE_ADMIN_EMAIL;
    else process.env.STORE_ADMIN_EMAIL = fixtureAdmin.previous;
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    const orders = await db.order.findMany({ where: { userId: { in: users } }, select: { id: true } });
    const ids = orders.map(row => row.id);
    await db.notification.deleteMany({ where: { userId: { in: users } } });
    await db.auditLog.deleteMany({ where: { userId: { in: users } } });
    await db.refund.deleteMany({ where: { payment: { orderId: { in: ids } } } });
    await db.returnItem.deleteMany({ where: { returnRequest: { orderId: { in: ids } } } });
    await db.returnRequest.deleteMany({ where: { orderId: { in: ids } } });
    await db.paymentTransaction.deleteMany({ where: { payment: { orderId: { in: ids } } } });
    await db.payment.deleteMany({ where: { orderId: { in: ids } } });
    await db.order.deleteMany({ where: { id: { in: ids } } });
    await db.inventoryMovement.deleteMany({ where: { inventory: { variantId: { in: [trackedId, untrackedId] } } } });
    await db.cart.deleteMany({ where: { userId: buyer } });
    await db.product.deleteMany({ where: { id: productId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.userRoleAssignment.deleteMany({ where: { roleId } });
    await db.rolePermission.deleteMany({ where: { roleId } });
    await db.role.deleteMany({ where: { id: roleId } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.setting.deleteMany({ where: { key: { in: [...settings, ...ids.map(id => `fixture-checkout:order:${id}`)] } } });
    for (const setting of original) await db.setting.create({ data: { ...setting, value: setting.value as never } });
    await persistence.disconnect();
  }
}, 45_000);
