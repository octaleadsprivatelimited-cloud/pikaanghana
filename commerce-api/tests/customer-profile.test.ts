import crypto from "node:crypto";
import type { Server } from "node:http";
import { expect, it } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";

it.skipIf(process.env.RUN_DB_TESTS !== "1")("keeps delivery contact separate from sign-in and exports only the current customer's data", async () => {
  const db = new PrismaPersistence();
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  const [owner, other] = ids as [string, string];
  const phone = "+919123456789";
  let server: Server | undefined;
  const config: AppConfig = {
    NODE_ENV: "test", PORT: 0, DATABASE_URL: process.env.DATABASE_URL!, USE_DATABASE: true,
    JWT_SECRET: "customer-profile-fixture-secret-32-characters", JWT_REFRESH_SECRET: "customer-profile-refresh-32-characters",
    INTEGRATION_ENCRYPTION_KEY: "customer-profile-vault-secret-32-characters", CORS_ORIGINS: "http://localhost:5190",
    TRUST_PROXY: "", UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
  };
  try {
    await db.db.user.createMany({ data: ids.map(id => ({ id, name: "Test account", email: `${id}@example.test` })) });
    await db.db.authIdentity.create({ data: { userId: owner, provider: "google", audience: "local-fixture", subject: owner, email: `${owner}@example.test` } });
    await db.db.supportTicket.create({ data: { userId: owner, number: `OWN-${owner}`, subject: "Owner request", messages: { create: [{ body: "Customer can see this" }, { body: "PRIVATE STAFF NOTE", internal: true }] } } });
    await db.db.supportTicket.create({ data: { userId: other, number: `OTHER-${other}`, subject: "OTHER OWNER TICKET" } });
    const { app } = await createApp({ config, persistence: db });
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server!.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const token = signAccessToken({ sub: owner, role: "CUSTOMER", permissions: [] }, config.JWT_SECRET);
    const request = (path: string, body?: unknown, authenticated = true) => fetch(base + path, {
      method: body ? "PATCH" : "GET", headers: { "content-type": "application/json", ...(authenticated ? { authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    expect((await request("/api/v1/account/profile", undefined, false)).status).toBe(401);
    expect((await request("/api/v1/account/profile", { email: "replacement@example.test" })).status).toBe(400);
    const saved = await request("/api/v1/account/profile", { name: "Updated customer", contactMobile: phone.slice(3), contactEmail: "order-contact@example.test", marketingConsent: true });
    expect(saved.status).toBe(200);
    const { data } = await saved.json();
    expect(data).toMatchObject({ name: "Updated customer", contactMobile: phone, contactEmail: "order-contact@example.test", marketingConsent: true });
    expect(await db.db.user.findUniqueOrThrow({ where: { id: owner } })).toMatchObject({ mobile: null, contactMobile: phone, email: `${owner}@example.test` });
    expect(await db.findAuthUser({ mobile: phone })).toBeNull();
    expect((await (await request("/api/v1/auth/me")).json()).data).toMatchObject({ name: "Updated customer", mobile: phone, contactEmail: "order-contact@example.test" });
    expect((await (await request("/api/v1/account/profile", { marketingConsent: true })).json()).data.marketingConsentUpdatedAt).toBe(data.marketingConsentUpdatedAt);
    expect((await (await request("/api/v1/account/profile", { newsletterSubscribed: true })).json()).data.newsletterSubscribed).toBe(true);
    expect(await db.db.newsletterSubscription.findUniqueOrThrow({ where: { email: `${owner}@example.test` } })).toMatchObject({ source: "account" });
    expect((await (await request("/api/v1/account/profile", { newsletterSubscribed: false })).json()).data.newsletterSubscribed).toBe(false);
    expect(await db.db.newsletterSubscription.count({ where: { email: `${owner}@example.test` } })).toBe(0);
    const exported = await request("/api/v1/account/data-export");
    expect(exported.status).toBe(200);
    expect(exported.headers.get("cache-control")).toBe("private, no-store");
    expect(exported.headers.get("content-disposition")).toContain("pikaanghana-account-data.json");
    const text = await exported.text();
    expect(text).toContain("Customer can see this");
    expect(text).not.toMatch(/PRIVATE STAFF NOTE|OTHER OWNER TICKET|authVersion|totpSecret|idempotencyKey/);
    expect(await db.db.auditLog.count({ where: { resourceId: owner, action: "account.data_exported" } })).toBe(1);
  } finally {
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    await db.db.supportTicket.deleteMany({ where: { userId: { in: ids } } });
    await db.db.newsletterSubscription.deleteMany({ where: { email: `${owner}@example.test` } });
    await db.db.auditLog.deleteMany({ where: { resource: "user", resourceId: { in: ids } } });
    await db.db.user.deleteMany({ where: { id: { in: ids } } });
    await db.disconnect();
  }
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("reorders only owned variants at current availability without adding a second copy on retries", async () => {
  const db = new PrismaPersistence();
  const ownerId = crypto.randomUUID(), otherId = crypto.randomUUID(), orderId = crypto.randomUUID();
  const productId = crypto.randomUUID(), variantId = crypto.randomUUID(), unavailableId = crypto.randomUUID();
  try {
    await db.db.user.createMany({ data: [ownerId, otherId].map(id => ({ id, name: "Reorder fixture", email: `${id}@example.test` })) });
    const template = (await db.readAdminProducts())[0]!;
    const variant = template.variants[0]!;
    await db.saveProduct({ ...template, id: productId, slug: `reorder-${productId}`, status: "ACTIVE", media: [], variants: [
      { ...variant, id: variantId, sku: `RO-${variantId}`, active: true, stock: 2, reserved: 0, price: 200, mrp: 200 },
      { ...variant, id: unavailableId, sku: `RO-${unavailableId}`, active: false, stock: 5, reserved: 0 },
    ] });
    await db.db.order.create({ data: { id: orderId, number: `BR-${orderId}`, userId: ownerId, status: "DELIVERED", addressSnapshot: {}, idempotencyKey: orderId, subtotal: 400, tax: 0, shipping: 0, total: 400,
      items: { create: [variantId, unavailableId].map(id => ({ variantId: id, name: "Reorder fixture", sku: `RO-${id}`, quantity: id === variantId ? 3 : 1, unitPrice: 100, tax: 0, attributes: {} })) },
    } });
    await expect(db.reorderToCart(otherId, orderId, 0)).rejects.toMatchObject({ code: "ORDER_NOT_FOUND" });
    const outcomes = await Promise.all([db.reorderToCart(ownerId, orderId, 0), db.reorderToCart(ownerId, orderId, 0)]);
    expect(outcomes.flatMap(outcome => outcome.items).reduce((sum, item) => sum + item.added, 0)).toBe(2);
    expect(outcomes[0]!.items).toEqual(expect.arrayContaining([expect.objectContaining({ variantId: unavailableId, added: 0, unavailable: 1 })]));
    expect(await db.readCartItems(`user:${ownerId}`)).toEqual([{ variantId, quantity: 2 }]);
    expect(await db.db.inventory.findUniqueOrThrow({ where: { variantId } })).toMatchObject({ onHand: 2, reserved: 0 });
  } finally {
    await db.db.cart.deleteMany({ where: { userId: { in: [ownerId, otherId] } } });
    await db.db.order.deleteMany({ where: { id: orderId } });
    await db.db.product.deleteMany({ where: { id: productId } });
    await db.db.user.deleteMany({ where: { id: { in: [ownerId, otherId] } } });
    await db.disconnect();
  }
});
