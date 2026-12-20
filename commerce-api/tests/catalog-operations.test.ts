import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { catalogBulkStatusRequest } from "../src/catalog-operations.js";
import type { AppConfig } from "../src/config.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";

const identity = vi.hoisted(() => {
  const previous = process.env.STORE_ADMIN_EMAIL;
  const email = `catalog-operations-${process.pid}@example.test`;
  process.env.STORE_ADMIN_EMAIL = email;
  return { previous, email };
});
afterAll(() => {
  if (identity.previous === undefined) delete process.env.STORE_ADMIN_EMAIL;
  else process.env.STORE_ADMIN_EMAIL = identity.previous;
});

const config: AppConfig = {
  NODE_ENV: "test", PORT: 4020, DATABASE_URL: process.env.DATABASE_URL ?? "mysql://unused", USE_DATABASE: false,
  JWT_SECRET: "catalog-operations-access-test-secret-at-least-32-characters",
  JWT_REFRESH_SECRET: "catalog-operations-refresh-test-secret-at-least-32-characters",
  INTEGRATION_ENCRYPTION_KEY: "catalog-operations-test-vault-key-at-least-32-characters",
  CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "", UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
};
const endpoint = "/api/v1/admin/products";
async function open(app: Awaited<ReturnType<typeof createApp>>["app"]) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return {
    request(suffix: string, userId?: string, method = "GET", payload?: object) {
      const token = userId && signAccessToken({ sub: userId, role: "ADMIN", permissions: ["*"] }, config.JWT_SECRET);
      return fetch(`${origin}${endpoint}${suffix}`, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: payload ? JSON.stringify(payload) : undefined });
    },
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  };
}

it("validates catalog batch revisions and enforces route permissions before writes", async () => {
  const item = { id: randomUUID(), updatedAt: new Date().toISOString() };
  expect(catalogBulkStatusRequest.safeParse({ status: "ACTIVE", products: [item, { ...item, id: item.id.toUpperCase() }] }).success).toBe(false);
  const { app, store } = await createApp({ config, persistence: null, logDestination: { write() {} } });
  const user = store.createUser({ name: "Local catalog fixture", role: "ADMIN", email: identity.email, permissions: ["products:read", "products:update"] });
  const api = await open(app);
  try {
    expect((await api.request("/bulk-status", undefined, "PATCH", { status: "ACTIVE", products: [item] })).status).toBe(401);
    expect((await api.request("/bulk-status", user.id, "PATCH", { status: "ARCHIVED", products: [item] })).status).toBe(403);
    expect((await api.request(`/${item.id}/permanent`, user.id, "DELETE", { updatedAt: item.updatedAt })).status).toBe(403);
    expect((await api.request(`/${item.id}/duplicate`, user.id, "POST", { updatedAt: item.updatedAt, requestId: randomUUID() })).status).toBe(403);
    expect((await api.request("/bulk-status", user.id, "PATCH", { status: "ACTIVE", products: [item] })).status).toBe(503);
  } finally { await api.close(); }
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("duplicates drafts once, applies status changes atomically, and only deletes unused archived products", async () => {
  const persistence = new PrismaPersistence();
  const db = persistence.db;
  const tag = `catalog-operations-${randomUUID()}`;
  const actorId = randomUUID();
  const roleId = randomUUID();
  const requestId = randomUUID();
  let api: Awaited<ReturnType<typeof open>> | undefined;
  try {
    await db.user.create({ data: { id: actorId, name: "Local catalog fixture", email: identity.email, role: "ADMIN" } });
    await db.role.create({ data: { id: roleId, name: tag, assignments: { create: { userId: actorId } },
      permissions: { create: { permission: { connectOrCreate: { where: { key: "*" }, create: { key: "*" } } } } },
    } });
    const category = await db.category.create({ data: { name: tag, slug: tag } });
    const item = (name: string, onHand: number, usable = true) => db.product.create({ data: {
      slug: `${tag}-${name}`, name, description: "Local fixture description", status: "DRAFT", categoryId: category.id,
      specifications: { Material: "Cotton" }, metadata: { staffTags: ["source-only"] },
      variants: { create: { sku: `${tag}-${name}`, title: "Small", price: 100, mrp: 110, weightGrams: 50,
        attributes: { Size: "S" }, active: usable, inventory: { create: { onHand, reserved: onHand ? 2 : 0 } },
      } },
    }, include: { variants: true } });
    const source = await item("source", 5);
    const invalid = await item("invalid", 0, false);
    await db.productMedia.create({ data: {
      productId: source.id, variantId: source.variants[0]!.id, url: "https://example.test/sample-image.webp", alt: "Fixture image",
    } });
    const { app } = await createApp({ config: { ...config, USE_DATABASE: true }, persistence, logDestination: { write() {} } });
    api = await open(app);
    const request = (suffix: string, method: string, payload?: object) => api!.request(suffix, actorId, method, payload);
    const revision = (product: { id: string; updatedAt: Date }) => ({ id: product.id, updatedAt: product.updatedAt.toISOString() });
    const copies = await Promise.all([1, 2].map(() => request(`/${source.id}/duplicate`, "POST", { updatedAt: revision(source).updatedAt, requestId })));
    expect(copies.map(response => response.status).sort()).toEqual([200, 201]);
    const ids = await Promise.all(copies.map(response => response.json().then(body => body.data.id)));
    expect(ids[1]).toBe(ids[0]);
    const copy = await db.product.findUniqueOrThrow({ where: { id: ids[0] }, include: { variants: { include: { inventory: true } }, media: true } });
    expect(copy).toMatchObject({ status: "DRAFT", name: "source (copy)", specifications: { Material: "Cotton" }, metadata: null });
    expect(copy.slug).not.toBe(source.slug);
    expect(copy.variants[0]).toMatchObject({ attributes: { Size: "S" }, inventory: { onHand: 0, reserved: 0 } });
    expect(copy.variants[0]?.sku).not.toBe(source.variants[0]?.sku);
    expect(copy.media[0]).toMatchObject({ variantId: copy.variants[0]!.id, url: "https://example.test/sample-image.webp" });
    expect((await request("/bulk-status", "PATCH", { status: "ACTIVE", products: [revision(copy), revision(invalid)] })).status).toBe(409);
    expect((await db.product.findUniqueOrThrow({ where: { id: copy.id } })).status).toBe("DRAFT");
    const stale = await persistence.readAdminProduct(copy.id);
    expect((await request("/bulk-status", "PATCH", { status: "ACTIVE", products: [revision(copy), revision(source)] })).status).toBe(200);
    const visible = await persistence.readStorefrontProduct(copy.slug);
    expect(visible?.id).toBe(copy.id);
    await expect(persistence.saveProduct(stale, stale.updatedAt)).rejects.toMatchObject({ code: "CATALOG_CHANGED" });
    const updated = await db.product.findMany({ where: { id: { in: [copy.id, source.id] } } });
    expect((await request("/bulk-status", "PATCH", { status: "ARCHIVED", products: updated.map(revision) })).status).toBe(200);
    const archived = await db.product.findUniqueOrThrow({ where: { id: copy.id } });
    const archivedSource = await db.product.findUniqueOrThrow({ where: { id: source.id } });
    expect((await request(`/${source.id}/permanent`, "DELETE", { updatedAt: revision(archivedSource).updatedAt })).status).toBe(409);
    expect((await request(`/${copy.id}/permanent`, "DELETE", { updatedAt: revision(copy).updatedAt })).status).toBe(409);
    await db.coupon.create({ data: { code: `${tag}-code`, type: "FIXED_AMOUNT", value: 10, startsAt: new Date(), endsAt: new Date(Date.now() + 60_000),
      appliesTo: "SELECTED_PRODUCTS", productIds: [copy.id],
    } });
    expect((await request(`/${copy.id}/permanent`, "DELETE", { updatedAt: revision(archived).updatedAt })).status).toBe(409);
    await db.coupon.delete({ where: { code: `${tag}-code` } });
    const draft = await db.draftOrder.create({ data: { payload: { lines: [{ variantId: copy.variants[0]!.id, quantity: 1 }] } } });
    try { expect((await request(`/${copy.id}/permanent`, "DELETE", { updatedAt: revision(archived).updatedAt })).status).toBe(409); }
    finally { await db.draftOrder.delete({ where: { id: draft.id } }); }

    expect((await request(`/${copy.id}/permanent`, "DELETE", { updatedAt: revision(archived).updatedAt })).status).toBe(200);
    expect(await db.product.findUnique({ where: { id: copy.id } })).toBeNull();
    expect(await db.productMedia.count({ where: { productId: source.id } })).toBe(1);
    expect(await db.auditLog.count({ where: { userId: actorId, action: "catalog.product_duplicated" } })).toBe(1);
    expect(await db.auditLog.count({ where: { userId: actorId, action: "catalog.product_status_bulk" } })).toBe(2);
    expect(await db.auditLog.count({ where: { userId: actorId, action: "catalog.product_deleted" } })).toBe(1);
  } finally {
    await api?.close();
    await db.auditLog.deleteMany({ where: { userId: actorId } });
    await db.setting.deleteMany({ where: { key: `catalog:duplicate:${requestId}` } });
    await db.coupon.deleteMany({ where: { code: `${tag}-code` } });
    await db.product.deleteMany({ where: { category: { slug: tag } } });
    await db.category.deleteMany({ where: { slug: tag } });
    await db.role.deleteMany({ where: { id: roleId } });
    await db.user.deleteMany({ where: { id: actorId } });
    await persistence.disconnect();
  }
});
