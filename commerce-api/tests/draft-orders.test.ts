import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { afterAll, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { orderConfirmationId } from "../src/order-confirmation.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";
import { defaultStorefrontConfig } from "../src/storefront-config.js";

const fixture = vi.hoisted(() => {
  const previous = process.env.STORE_ADMIN_EMAIL;
  const email = `draft-admin-${Math.random().toString(16).slice(2)}@example.test`;
  process.env.STORE_ADMIN_EMAIL = email;
  return { previous, email };
});

afterAll(() => {
  if (fixture.previous === undefined) delete process.env.STORE_ADMIN_EMAIL;
  else process.env.STORE_ADMIN_EMAIL = fixture.previous;
});

const endpoint = "/api/v1/admin/draft-orders";
const config: AppConfig = {
  NODE_ENV: "test", PORT: 0, DATABASE_URL: process.env.DATABASE_URL || "mysql://unused", USE_DATABASE: false,
  JWT_SECRET: "draft-test-access-key-at-least-32-characters", JWT_REFRESH_SECRET: "draft-test-refresh-key-at-least-32-characters",
  INTEGRATION_ENCRYPTION_KEY: "draft-test-vault-secret-at-least-32-characters", CORS_ORIGINS: "http://localhost:5190",
  TRUST_PROXY: "", UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
};
const settings = { ...defaultStorefrontConfig, manualDeliveryEnabled: true, returnRequestWindowDays: 14, deliveryCharge: 49, freeShippingThreshold: 2_000 };

function payload(variantId?: string) {
  return { lines: variantId ? [{ variantId, quantity: 2 }] : [], postalCode: "500081",
    contact: { name: "Draft buyer", email: `draft-buyer-${randomUUID()}@example.test`, phone: "+919876543210" },
    shippingAddress: { line1: "12 Draft Court", city: "Hyderabad", state: "Telangana", country: "IN" as const },
  };
}

async function serve(app: Awaited<ReturnType<typeof createApp>>["app"], origin?: string) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  async function call(path: string, method = "GET", body?: unknown, token?: string) {
    const response = await fetch(`${base}${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(origin ? { origin } : {}), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, result: await response.json(), cacheControl: response.headers.get("cache-control") };
  }
  return { server, call };
}

const close = (server: Server) => new Promise<void>(resolve => server.close(() => resolve()));
const tokenFor = (id: string, role = "ADMIN") => signAccessToken({ sub: id, role, permissions: ["*"] }, config.JWT_SECRET);

it("saves incomplete drafts, validates access and revisions, reprices, and commits normal COD stock only once", async () => {
  const providerRequest = vi.fn(async () => { throw new Error("Draft orders must not call a provider"); }) as unknown as typeof fetch;
  const { app, store } = await createApp({ config, persistence: null, providerRequest });
  const admin = store.createUser({ name: "Draft admin", email: fixture.email, role: "ADMIN", permissions: ["*"] });
  const customer = store.createUser({ name: "Draft customer", email: "draft-customer@example.test", role: "CUSTOMER", permissions: ["*"] });
  const token = tokenFor(admin.id);
  const { server, call } = await serve(app);
  try {
    const variant = store.listProducts()[0]!.variants[0]!;
    variant.price = 100;
    const before = variant.stock;
    expect((await call(endpoint)).status).toBe(401);
    expect((await call(endpoint, "POST", payload(variant.id), tokenFor(customer.id, "CUSTOMER"))).status).toBe(403);
    expect((await call(`${endpoint}/invalid-id`, "GET", undefined, token)).status).toBe(404);
    expect((await call("/api/v1/admin/storefront-config", "PUT", settings, token)).status).toBe(200);
    const created = await call(endpoint, "POST", payload(), token);
    expect(created.status).toBe(201);
    expect(created.cacheControl).toBe("private, no-store");
    const path = `${endpoint}/${created.result.data.id}`;
    expect((await call(`${path}/quote`, "POST", { revision: 1 }, token)).result.error.code).toBe("DRAFT_ORDER_INCOMPLETE");
    const full = payload(variant.id);
    const updated = await call(path, "PUT", { revision: 1, payload: full }, token);
    expect(updated.result.data.revision).toBe(2);
    expect((await call(path, "PUT", { revision: 1, payload: full }, token)).result.error.code).toBe("DRAFT_ORDER_CHANGED");
    expect(variant.stock).toBe(before);
    const firstQuote = (await call(`${path}/quote`, "POST", { revision: 2 }, token)).result.data;
    expect(firstQuote).toMatchObject({ shipping: 49, returnRequestWindowDays: 14 });
    expect((await call("/api/v1/admin/storefront-config", "PUT", { ...settings, deliveryCharge: 69 }, token)).status).toBe(200);
    expect((await call(`${path}/finalize`, "POST", { revision: 2, fingerprint: firstQuote.fingerprint }, token)).result.error.code).toBe("DRAFT_QUOTE_CHANGED");
    expect(variant.stock).toBe(before);
    const refreshed = (await call(`${path}/quote`, "POST", { revision: 2 }, token)).result.data;
    const place = { revision: 2, fingerprint: refreshed.fingerprint };
    const results = await Promise.all([call(`${path}/finalize`, "POST", place, token), call(`${path}/finalize`, "POST", place, token)]);
    expect(results.map(item => item.status).sort()).toEqual([200, 201]);
    expect(results[0]!.result.data).toEqual(results[1]!.result.data);
    const order = store.orders.get(results[0]!.result.data.id);
    expect(order).toMatchObject({ status: "CONFIRMED", shipping: 69, invoiceSnapshot: { paymentMethod: "cod", returnRequestWindowDays: 14 } });
    expect(variant.stock).toBe(before - 2);
    expect((await call(path, "GET", undefined, token)).result.data).toMatchObject({ status: "CONVERTED", payload: null, placedOrderId: order!.id });
    const copy = await call(`/api/v1/admin/orders/${order!.id}/draft-copy`, "POST", undefined, token);
    expect(copy.status).toBe(201);
    expect(copy.result.data).toMatchObject({ status: "OPEN", payload: {
      lines: [{ variantId: variant.id, quantity: 2 }], postalCode: "", contact: { name: "", email: "", phone: "" },
    } });
    expect(JSON.stringify(copy.result.data)).not.toContain(full.contact.email);
    expect(store.orders.size).toBe(1);
    expect(variant.stock).toBe(before - 2);
    const abandoned = await call(endpoint, "POST", payload(), token);
    const removed = await call(`${endpoint}/${abandoned.result.data.id}/discard`, "PATCH", { revision: 1 }, token);
    expect(removed.result.data).toMatchObject({ status: "DISCARDED", payload: null });
    expect(providerRequest).not.toHaveBeenCalled();
  } finally { await close(server); }
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("converts a saved draft once across workers and records one inventory movement and queued confirmation", async () => {
  const firstDb = new PrismaPersistence(), secondDb = new PrismaPersistence();
  const id = randomUUID(), categoryId = randomUUID(), productId = randomUUID(), variantId = randomUUID();
  const origin = `https://draft-${id}.example.test`;
  const key = `storefront:${new URL(origin).hostname}`;
  const serverList: Server[] = [];
  const drafts: string[] = [];
  const orderKeys: string[] = [];
  const db = firstDb.db;
  try {
    await db.user.create({ data: { id, name: "Durable draft admin", email: fixture.email, role: "ADMIN" } });
    const permission = await db.permission.upsert({ where: { key: "*" }, create: { key: "*" }, update: {} });
    await db.role.create({ data: { id, name: `draft-test-${id}`, permissions: { create: { permissionId: permission.id } }, assignments: { create: { userId: id } } } });
    await db.category.create({ data: { id: categoryId, slug: `draft-test-${id}`, name: "Draft test category" } });
    await db.product.create({ data: { id: productId, category: { connect: { id: categoryId } }, slug: `draft-test-${id}`, name: "Draft test item", description: "draft test", status: "ACTIVE", taxRate: 5,
      variants: { create: { id: variantId, sku: `DRAFT-${id}`, title: "One size", attributes: {}, price: 100, mrp: 100, weightGrams: 450, active: true, inventory: { create: { onHand: 2 } } } },
    } });
    await firstDb.saveSetting(key, settings);
    const workers = await Promise.all([firstDb, secondDb].map(async persistence => {
      const { app } = await createApp({ config: { ...config, USE_DATABASE: true, CORS_ORIGINS: origin }, persistence });
      const server = await serve(app, origin); serverList.push(server.server); return server.call;
    }));
    const [first, second] = workers as [typeof workers[number], typeof workers[number]];
    const token = tokenFor(id);
    const created = await first(endpoint, "POST", payload(variantId), token);
    expect(created.status).toBe(201);
    const draftId = created.result.data.id as string;
    drafts.push(draftId); orderKeys.push(`draft:${draftId}`);
    const path = `${endpoint}/${draftId}`;
    const quote = await first(`${path}/quote`, "POST", { revision: 1 }, token);
    expect(quote.result.data).toMatchObject({ subtotal: 200, tax: 10, shipping: 49, total: 259 });
    const data = { revision: 1, fingerprint: quote.result.data.fingerprint };
    const simultaneous = await Promise.all([first(`${path}/finalize`, "POST", data, token), second(`${path}/finalize`, "POST", data, token)]);
    expect(simultaneous.map(result => result.status).sort()).toEqual([200, 201]);
    const orderId = simultaneous[0]!.result.data.id;
    expect(simultaneous[1]!.result.data.id).toBe(orderId);
    expect(await db.order.count({ where: { idempotencyKey: `draft:${draftId}` } })).toBe(1);
    expect(await db.inventory.findUnique({ where: { variantId }, select: { onHand: true, reserved: true } })).toEqual({ onHand: 0, reserved: 0 });
    expect(await db.inventoryMovement.count({ where: { referenceId: orderId, reason: "ORDER_COMMITTED" } })).toBe(1);
    expect(await db.notification.findUnique({ where: { id: orderConfirmationId(orderId) }, select: { status: true } })).toEqual({ status: "QUEUED" });
    expect(await db.auditLog.count({ where: { userId: id, resourceId: draftId, action: "draft_order.converted" } })).toBe(1);
    expect(await db.draftOrder.findUnique({ where: { id: draftId }, select: { payload: true, placedOrderId: true } })).toEqual({ payload: null, placedOrderId: orderId });
  } finally {
    await Promise.all(serverList.map(close));
    const orders = await db.order.findMany({ where: { idempotencyKey: { in: orderKeys } }, select: { id: true } });
    await db.notification.deleteMany({ where: { id: { in: orders.map(order => orderConfirmationId(order.id)) } } });
    await db.auditLog.deleteMany({ where: { userId: id } });
    await db.draftOrder.deleteMany({ where: { id: { in: drafts } } });
    await db.order.deleteMany({ where: { idempotencyKey: { in: orderKeys } } });
    await db.inventoryMovement.deleteMany({ where: { inventory: { variantId } } });
    await db.product.deleteMany({ where: { id: productId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.setting.deleteMany({ where: { key } });
    await db.userRoleAssignment.deleteMany({ where: { userId: id } });
    await db.rolePermission.deleteMany({ where: { roleId: id } });
    await db.role.deleteMany({ where: { id } });
    await db.user.deleteMany({ where: { id } });
    await Promise.all([firstDb.disconnect(), secondDb.disconnect()]);
  }
});
