import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { matchingCollectionProducts, readPublishedCollection } from "../src/managed-collections.js";
import type { CollectionDraft, CollectionRecord } from "../src/managed-collection-contract.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";
const catalogFilterModule = "../../src/lib/catalog-filters.ts";

const identity = vi.hoisted(() => {
  const previous = process.env.STORE_ADMIN_EMAIL;
  const email = `collections-${Math.random().toString(16).slice(2)}@example.test`;
  process.env.STORE_ADMIN_EMAIL = email;
  return { previous, email };
});
afterAll(() => {
  if (identity.previous === undefined) delete process.env.STORE_ADMIN_EMAIL;
  else process.env.STORE_ADMIN_EMAIL = identity.previous;
});
const config: AppConfig = {
  NODE_ENV: "test", PORT: 0, DATABASE_URL: process.env.DATABASE_URL || "mysql://unused", USE_DATABASE: false,
  JWT_SECRET: "managed-collection-test-access-secret", JWT_REFRESH_SECRET: "managed-collection-test-refresh-secret",
  INTEGRATION_ENCRYPTION_KEY: "managed-collection-test-vault-secret", CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "",
  UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
};
const adminPath = "/api/v1/admin/collections";
const publicPath = "/api/v1/collections";
const draft = (slug: string, patch: Partial<CollectionDraft> = {}): CollectionDraft => ({ title: slug, slug, description: "Synthetic collection description",
  imageUrl: "/uploads/sample-image.webp", imageAlt: "A local test image", seoTitle: "Synthetic title", seoDescription: "Synthetic SEO description",
  status: "DRAFT", mode: "MANUAL", position: 9, publishAt: null, productIds: [], featured: false, rules: { match: "ALL", items: [] }, ...patch,
});

async function start(app: Awaited<ReturnType<typeof createApp>>["app"]) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return {
    read: (path: string) => fetch(base + path),
    request: (path: string, method: string, body: object | undefined, userId: string) => fetch(base + path, {
      method, body: body ? JSON.stringify(body) : undefined, headers: {
        "content-type": "application/json",
        authorization: `Bearer ${signAccessToken({ sub: userId, role: "ADMIN", permissions: ["*"] }, config.JWT_SECRET)}`,
      },
    }),
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  };
}

it("authorizes admin collections and applies URL, membership and time validation", async () => {
  const { app, store } = await createApp({ config, persistence: null, logDestination: { write() {} } });
  const admin = store.createUser({ name: "Collection staff", email: identity.email, role: "ADMIN", permissions: ["products:read"] });
  const api = await start(app);
  try {
    expect((await api.read(adminPath)).status).toBe(401);
    expect((await api.read(publicPath)).status).toBe(200);
    expect((await api.read(`${publicPath}/unpublished`)).status).toBe(404);
    expect((await api.request(adminPath, "POST", draft("sample"), admin.id)).status).toBe(403);
    admin.permissions.push("products:create");
    for (const patch of [{ imageUrl: "javascript:alert(1)" }, { imageAlt: "" }, { publishAt: "2035-01-01T00:00:00.000Z" }, { mode: "RULE" as const }]) {
      expect((await api.request(adminPath, "POST", draft("sample", patch), admin.id)).status).toBe(400);
    }
    expect((await api.request(adminPath, "POST", draft("sample"), admin.id)).status).toBe(503);
  } finally { await api.close(); }
});

it("applies custom category options and stock to one selectable variant", async () => {
  const { matchingCatalogVariant } = await import(catalogFilterModule);
  const product = { id: "p", category: "Clothing", name: "Fixture", price: 100, mrp: 120, glyph: "", tone: "#eee", variants: [
    { id: "red", sku: "RED", options: { Pattern: "Printed", Size: "S", Colour: "Red" }, price: 100, mrp: 120, stock: 0 },
    { id: "blue", sku: "BLUE", options: { Pattern: "Solid", Size: "S", Colour: "Blue" }, price: 100, mrp: 120, stock: 2 },
  ] };
  expect(matchingCatalogVariant(product, { size: "S", colour: "Blue", inStock: true, attributes: { pattern: "Solid" } })).toBe(true);
  expect(matchingCatalogVariant(product, { size: "S", colour: "Blue", inStock: true, attributes: { pattern: "Printed" } })).toBe(false);
  expect(matchingCatalogVariant(product, { size: "S", colour: "", inStock: true, attributes: { pattern: "Printed" } })).toBe(false);
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("publishes complete collections with ordered active products, time-aware rules, safe conflicts and bulk updates", async () => {
  const persistence = new PrismaPersistence();
  const { db } = persistence;
  const prefix = `collections-${randomUUID()}`;
  const actor = randomUUID(), role = randomUUID(), category = randomUUID(), brand = randomUUID();
  let api: Awaited<ReturnType<typeof start>> | undefined;
  try {
    await db.user.create({ data: { id: actor, role: "ADMIN", name: "Local collections QA", email: identity.email } });
    await db.role.create({ data: { id: role, name: prefix, assignments: { create: { userId: actor } }, permissions: { create: {
      permission: { connectOrCreate: { where: { key: "*" }, create: { key: "*" } } },
    } } } });
    await db.category.create({ data: { id: category, slug: prefix, name: prefix } });
    await db.brand.create({ data: { id: brand, slug: prefix, name: prefix } });
    const product = (tag: string, status: string, onHand: number, reserved: number, active = true) => db.product.create({ data: {
      name: `${prefix} ${tag}`, slug: `${prefix}-${tag}`, description: "Local test fixture", categoryId: category, brandId: brand, status,
      variants: { create: { title: "Test item", sku: `${prefix}-${tag}`, active, price: 100, mrp: 100, weightGrams: 100, attributes: {}, inventory: { create: { onHand, reserved } } } },
    } });
    const [first, second, hidden, inactive] = await Promise.all([
      product("one", "ACTIVE", 6, 2), product("two", "ACTIVE", 2, 2), product("hidden", "DRAFT", 4, 0), product("inactive", "ACTIVE", 9, 0, false),
    ]);
    const { app } = await createApp({ config: { ...config, USE_DATABASE: true }, persistence, logDestination: { write() {} } });
    api = await start(app);
    const save = (path: string, body: object, method = "POST") => api!.request(path, method, body, actor);
    const manualInput = draft(`${prefix}-manual`, { productIds: [second.id, hidden.id, first.id, inactive.id] });
    const manualResult = await save(adminPath, manualInput);
    expect(manualResult.status).toBe(201);
    const manual = ((await manualResult.json()).data) as CollectionRecord;
    expect((await api.read(`${publicPath}/${manual.slug}`)).status).toBe(404);
    expect((await save(adminPath, manualInput)).status).toBe(409);
    const updates = await Promise.all([true, false].map(featured => save(`${adminPath}/${manual.id}`, { ...manualInput, revision: 1, status: "ACTIVE", featured }, "PUT")));
    expect(updates.map(result => result.status).sort()).toEqual([200, 409]);
    expect((await api.read(`${publicPath}/${manual.slug}`).then(result => result.json())).data).toMatchObject({ productIds: [second.id, first.id], seoTitle: "Synthetic title", imageAlt: "A local test image" });
    const actorRead = (await (await api.request(adminPath, "GET", undefined, actor)).json()).data;
    expect(actorRead.items).toContainEqual(expect.objectContaining({ id: manual.id, revision: 2, productIds: manualInput.productIds }));
    await expect(matchingCollectionProducts(db, [manual.id], [first.id, hidden.id])).resolves.toEqual(new Set([first.id]));

    const release = new Date(Date.now() + 86_400_000);
    const automaticInput = draft(`${prefix}-auto`, { status: "ACTIVE", featured: true, mode: "RULE", publishAt: release.toISOString(), rules: { match: "ALL", items: [
      { field: "CATEGORY", value: category }, { field: "BRAND", value: brand }, { field: "NAME", value: prefix }, { field: "IN_STOCK", value: "yes" },
    ] } });
    const result = await save(adminPath, automaticInput);
    expect(result.status).toBe(201);
    const automatic = (await result.json()).data as CollectionRecord;
    expect((await api.read(`${publicPath}/${automatic.slug}`)).status).toBe(404);
    expect(await readPublishedCollection(db, automatic.slug, release)).toMatchObject({ productIds: [first.id], featured: true });
    expect(await matchingCollectionProducts(db, [automatic.id], [first.id])).toEqual(new Set());
    expect((await save(`${adminPath}/${automatic.id}`, { revision: automatic.revision }, "DELETE")).status).toBe(409);
    const changes = [{ id: manual.id, revision: 1, status: "DRAFT" }, { id: automatic.id, revision: automatic.revision, status: "ACTIVE", position: 1 }];
    expect((await save(`${adminPath}/bulk`, { changes }, "PATCH")).status).toBe(409);
    expect((await api.read(`${publicPath}/${automatic.slug}`)).status).toBe(404);
    changes[0]!.revision = 2;
    expect((await save(`${adminPath}/bulk`, { changes }, "PATCH")).status).toBe(200);
    expect((await api.read(`${publicPath}/${manual.slug}`)).status).toBe(404);
    expect(await matchingCollectionProducts(db, [automatic.id], [first.id, second.id, hidden.id, inactive.id])).toEqual(new Set([first.id]));
    expect((await api.read("/sitemap.xml").then(response => response.text()))).toContain(`/collections/${automatic.slug}`);
    expect((await save(`${adminPath}/${manual.id}`, { revision: 3 }, "DELETE")).status).toBe(200);
    expect(await db.auditLog.count({ where: { userId: actor, action: "collection.bulk_updated" } })).toBe(1);
    expect(await db.product.count({ where: { categoryId: category } })).toBe(4);

    const hierarchy = "/api/v1/admin/category-hierarchy";
    const parentResult = await save(hierarchy, { name: `${prefix} parent`, parentId: null });
    expect(parentResult.status).toBe(201);
    const parent = (await parentResult.json()).data as { id: string };
    expect((await save(`${hierarchy}/${category}`, { previousParentId: null, parentId: parent.id }, "PATCH")).status).toBe(200);
    expect((await save(`${hierarchy}/${parent.id}`, { previousParentId: null, parentId: category }, "PATCH")).status).toBe(422);
    expect((await save(`${hierarchy}/${category}`, { previousParentId: null, parentId: null }, "PATCH")).status).toBe(409);
    expect((await api.read("/api/v1/catalog/categories").then(result => result.json())).data).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: category, hasProducts: true, parentId: parent.id }), expect.objectContaining({ id: parent.id, hasProducts: false }),
    ]));
    expect(await db.auditLog.count({ where: { userId: actor, action: "category.reparented" } })).toBe(1);

    const filtersPath = `${hierarchy}/${category}/filters`;
    const filters = { revision: 0, facets: [{ name: "Fabric", source: "PRODUCT" }, { name: "Pattern", source: "VARIANT" }] };
    expect((await api.read(filtersPath)).status).toBe(401);
    expect((await save(filtersPath, filters, "PUT")).status).toBe(200);
    expect((await save(filtersPath, filters, "PUT")).status).toBe(409);
    expect((await api.read("/api/v1/catalog/category-filters").then(result => result.json())).data).toContainEqual({ category: prefix, facets: filters.facets });
  } finally {
    await api?.close();
    await db.managedCollection.deleteMany({ where: { slug: { startsWith: prefix } } });
    await db.auditLog.deleteMany({ where: { userId: actor } });
    await db.setting.deleteMany({ where: { key: `catalog:facets:${category}` } });
    await db.product.deleteMany({ where: { slug: { startsWith: prefix } } });
    await db.category.deleteMany({ where: { id: category } });
    await db.category.deleteMany({ where: { slug: `${prefix}-parent` } });
    await db.brand.deleteMany({ where: { id: brand } });
    await db.role.deleteMany({ where: { id: role } });
    await db.user.deleteMany({ where: { id: actor } });
    await persistence.disconnect();
  }
});
