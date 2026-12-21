import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { it, expect, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";
import { defaultStorefrontConfig, storefrontSettingKey } from "../src/storefront-config.js";
import { indiaCalendarDate } from "../src/store-performance.js";

const adminFixture = vi.hoisted(() => {
  const previous = process.env.STORE_ADMIN_EMAIL;
  const email = `retail-backorder-${Math.random().toString(16).slice(2)}@example.test`;
  process.env.STORE_ADMIN_EMAIL = email;
  return { previous, email };
});
const config: AppConfig = { NODE_ENV: "test", PORT: 0, DATABASE_URL: process.env.DATABASE_URL ?? "", USE_DATABASE: true,
  JWT_SECRET: "retail-backorder-placement-access-test-0001", JWT_REFRESH_SECRET: "retail-backorder-placement-refresh-test-0001", INTEGRATION_ENCRYPTION_KEY: "retail-backorder-placement-vault-test-0001",
  CORS_ORIGINS: "http://localhost:5194", TRUST_PROXY: "", UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads" };

it.skipIf(process.env.RUN_DB_TESTS !== "1")("accepts capped retail backorder requests, then converts a ready request through tracked checkout exactly once", async () => {
  const persistence = new PrismaPersistence();
  const db = persistence.db;
  const [owner, buyer, other, productId, variantId, categoryId, roleId] = Array.from({ length: 7 }, randomUUID) as [string, string, string, string, string, string, string];
  const users = [owner, buyer, other];
  const prefix = `Backorder-${owner.slice(0, 9)}`;
  const storefrontKey = storefrontSettingKey("localhost");
  const saved = await db.setting.findUnique({ where: { key: storefrontKey } });
  const recognizedOrders: string[] = [];
  const today = indiaCalendarDate(new Date());
  const admin = "/api/v1/admin/retail-backorders", account = "/api/v1/account/retail-backorders", offer = "/api/v1/storefront/retail-backorders";
  const requests = [randomUUID(), randomUUID(), randomUUID()];
  let server: ReturnType<Awaited<ReturnType<typeof createApp>>["app"]["listen"]> | undefined;
  try {
    await db.user.createMany({ data: users.map(id => ({ id, name: "Backorder fixture account", email: id === owner ? adminFixture.email : `${id}@example.test`,
      role: id === owner ? "ADMIN" : "CUSTOMER", verifiedAt: new Date() })) });
    await db.role.create({ data: { id: roleId, name: prefix, assignments: { create: { userId: owner } },
      permissions: { create: { permission: { connectOrCreate: { where: { key: "*" }, create: { key: "*" } } } } } } });
    await db.product.create({ data: { id: productId, name: "Synthetic retail backorder", slug: prefix.toLowerCase(), description: "Local synthetic checkout", status: "ACTIVE", storefrontEnabled: true,
      category: { create: { id: categoryId, name: prefix, slug: `${prefix.toLowerCase()}-collection` } }, variants: { create: { id: variantId, sku: prefix, title: "Selection B", price: 250, mrp: 250,
        weightGrams: 70, attributes: {}, inventory: { create: { onHand: 0 } } } } } });
    await persistence.saveSetting(storefrontKey, { ...defaultStorefrontConfig, manualDeliveryEnabled: true, deliveryCharge: 50, codEnabled: true });
    const simulatorNetwork = vi.fn<typeof fetch>(async () => { throw new Error("Synthetic backorders must not contact a payment provider"); });
    const { app } = await createApp({ config, persistence, providerRequest: simulatorNetwork });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const call = async (path: string, sub?: string, method = "GET", body?: object, key: string = randomUUID()) => {
      const response = await fetch(base + path, { method,
        headers: { origin: config.CORS_ORIGINS, "content-type": "application/json", "idempotency-key": key,
          ...(sub && { authorization: `Bearer ${signAccessToken({ sub, role: sub === owner ? "ADMIN" : "CUSTOMER", permissions: sub === owner ? ["*"] : [] }, config.JWT_SECRET)}` }) },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: response.status, json: await response.json(), cache: response.headers.get("cache-control") };
    };
    const [idA, idB, idC] = requests as [string, string, string];
    const create = (sub: string, quantity: number, requestId: string) => call(account, sub, "POST", { variantId, quantity, requestId });
    const ready = (requestId: string) => call(`${admin}/${requestId}`, owner, "PUT", { state: "READY" });
    const quoteInput = { lines: [{ variantId, quantity: 2 }], postalCode: "500081", paymentProvider: "cod", shippingAddress: { city: "Hyderabad", state: "Telangana", country: "IN" } };
    const checkoutInput = { ...quoteInput, retailBackorderId: idA,
      contact: { name: "Synthetic backorder buyer", email: `${buyer}@example.test`, phone: "9876543210" },
      shippingAddress: { ...quoteInput.shippingAddress, line1: "Synthetic test street" }, acceptedTerms: "2026-12-07" };
    expect((await call(`${offer}/${variantId}`)).json.data).toBeNull();
    expect((await create(buyer, 2, idA)).status).toBe(404);
    const policy = { enabled: true, maximum: 3, expectedOn: today, revision: 0 };
    expect((await call(`${admin}/variants/${variantId}`, buyer, "PUT", policy)).status).toBe(403);
    expect((await call(`${admin}/variants/${variantId}`, owner, "PUT", policy)).json.data).toMatchObject({ enabled: true, revision: 1 });
    expect((await call(`${offer}/products/${productId}`)).json.data).toEqual([variantId]);
    expect((await call(`${offer}/${variantId}`)).cache).toBe("private, no-store");
    expect((await call("/api/v1/checkout/quote", buyer, "POST", quoteInput)).json.error.code).toBe("INSUFFICIENT_STOCK");
    const submitted = await Promise.all([create(buyer, 2, idA), create(buyer, 2, idA)]);
    expect(submitted.map(row => row.status).sort(), JSON.stringify(submitted)).toEqual([200, 201]);
    expect((await create(other, 2, idB)).status).toBe(409);
    expect((await create(other, 1, idC)).status).toBe(201);
    expect((await ready(idA)).status).toBe(409);
    expect((await call(`${account}/${idA}/checkout`, buyer)).status).toBe(404);
    const inventory = () => db.inventory.findUniqueOrThrow({ where: { variantId } });
    expect(await inventory()).toMatchObject({ onHand: 0, reserved: 0 });
    expect(await db.order.count({ where: { userId: { in: users } } })).toBe(0);
    await db.inventory.update({ where: { variantId }, data: { onHand: 2 } });
    const mark = await ready(idA);
    expect(mark.status, JSON.stringify(mark)).toBe(200);
    expect((await ready(idC)).status).toBe(409);
    expect((await call(`${account}/${idA}/checkout`, other)).status).toBe(404);
    expect((await call(`${account}/${idC}/cancel`, other, "POST", { confirmed: true })).json.data.status).toBe("CANCELLED");
    expect((await call(`${account}/${idA}/checkout`, buyer)).json.data).toMatchObject({ id: idA, variantId, quantity: 2, status: "READY" });
    expect((await call("/api/v1/checkout/quote", other, "POST", { ...quoteInput, retailBackorderId: idA })).status).toBe(404);
    expect((await call("/api/v1/checkout/quote", buyer, "POST", { ...quoteInput, lines: [{ variantId, quantity: 1 }], retailBackorderId: idA })).status).toBe(409);
    expect((await call("/api/v1/checkout/quote", buyer, "POST", { ...quoteInput, paymentProvider: "cashfree", retailBackorderId: idA })).status).toBe(422);
    const quote = await call("/api/v1/checkout/quote", buyer, "POST", { ...quoteInput, retailBackorderId: idA });
    expect(quote.status, JSON.stringify(quote)).toBe(200);
    expect(await inventory()).toMatchObject({ onHand: 2, reserved: 0 });
    const key = `fixture-retail-backorder:${idA}`;
    const placed = await Promise.all([call("/api/v1/checkout", buyer, "POST", checkoutInput, key), call("/api/v1/checkout", buyer, "POST", checkoutInput, key)]);
    for (const result of placed) if (result.json.data?.order?.id) recognizedOrders.push(result.json.data.order.id);
    expect(placed.map(row => row.status).sort(), JSON.stringify(placed)).toEqual([200, 201]);
    const orderId = recognizedOrders[0]!;
    expect(await db.retailBackorder.findUnique({ where: { id: idA } })).toMatchObject({ status: "ORDERED", orderId });
    expect(await inventory()).toMatchObject({ onHand: 0, reserved: 0 });
    expect(await db.order.count({ where: { userId: buyer } })).toBe(1);
    expect((await call("/api/v1/checkout", buyer, "POST", checkoutInput)).status).toBe(404);
    expect((await call(`/api/v1/account/orders/${orderId}/cancel`, buyer, "POST", {})).status).toBe(200);
    expect(await inventory()).toMatchObject({ onHand: 2, reserved: 0 });
    expect((await call(account, buyer)).json.data[0]).toMatchObject({ status: "ORDERED", order: { status: "CANCELLED" } });
    expect(simulatorNetwork).not.toHaveBeenCalled();
  } finally {
    if (adminFixture.previous === undefined) delete process.env.STORE_ADMIN_EMAIL;
    else process.env.STORE_ADMIN_EMAIL = adminFixture.previous;
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    const orders = await db.order.findMany({ where: { userId: { in: users } }, select: { id: true } });
    const ids = orders.map(row => row.id);
    await db.notification.deleteMany({ where: { userId: { in: users } } });
    await db.storeNotice.deleteMany({ where: { userId: { in: users } } });
    await db.auditLog.deleteMany({ where: { userId: { in: users } } });
    await db.retailBackorder.deleteMany({ where: { variantId } });
    await db.paymentTransaction.deleteMany({ where: { payment: { orderId: { in: ids } } } });
    await db.payment.deleteMany({ where: { orderId: { in: ids } } });
    await db.order.deleteMany({ where: { id: { in: ids } } });
    await db.inventoryMovement.deleteMany({ where: { inventory: { variantId } } });
    await db.product.deleteMany({ where: { id: productId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.rolePermission.deleteMany({ where: { roleId } });
    await db.userRoleAssignment.deleteMany({ where: { roleId } });
    await db.role.deleteMany({ where: { id: roleId } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.setting.deleteMany({ where: { key: storefrontKey } });
    if (saved) await db.setting.create({ data: { ...saved, value: saved.value as never } });
    await persistence.disconnect();
  }
}, 45_000);
