import crypto from "node:crypto";
import type { Server } from "node:http";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { catalogCsvPreview, exportCatalogCsv, parseCatalogCsv, planCatalogCsv } from "../src/catalog-csv.js";
import type { AppConfig } from "../src/config.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";
import type { StoredProduct } from "../src/store.js";

const fixtureIdentity = vi.hoisted(() => {
  const prior = process.env.STORE_ADMIN_EMAIL;
  const email = `catalog-test-${process.pid}@example.com`;
  process.env.STORE_ADMIN_EMAIL = email;
  return { prior, email };
});
const adminEmail = fixtureIdentity.email;
afterAll(() => {
  if (fixtureIdentity.prior === undefined) delete process.env.STORE_ADMIN_EMAIL;
  else process.env.STORE_ADMIN_EMAIL = fixtureIdentity.prior;
});

const config: AppConfig = {
  NODE_ENV: "test", PORT: 4020, DATABASE_URL: "mysql://unused", USE_DATABASE: false,
  JWT_SECRET: "catalog-csv-test-secret-32-characters-xx", JWT_REFRESH_SECRET: "catalog-csv-test-refresh-secret-32-characters-xx",
  INTEGRATION_ENCRYPTION_KEY: "catalog-csv-test-encryption-key-32-characters", CORS_ORIGINS: "http://localhost:5190",
  TRUST_PROXY: "", UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
};
const importPath = "/api/v1/admin/products/csv/import";
const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))));
});

function fixture(suffix: string = crypto.randomUUID()): StoredProduct {
  return {
    id: crypto.randomUUID(), name: 'Dress, "spruce"', slug: `catalog-csv-${suffix}`, status: "ACTIVE", category: "Dresses",
    description: "=Size guidance\r\nA second line with a comma, and \"quotes\".", taxRate: 5.25,
    specifications: { Fabric: "Cotton" }, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), media: [],
    variants: [{ id: crypto.randomUUID(), sku: `CSV-${suffix}`, title: "One size", active: true, price: 1299.95, mrp: 1499.99, stock: 6, reserved: 2, weightGrams: 200, attributes: { Size: "One size" } }],
  };
}

async function localApi(persistence: PrismaPersistence | null = null, adminId?: string) {
  const { app, store } = await createApp({ config, persistence, logDestination: { write() {} } });
  const admin = adminId ? store.users.get(adminId)! : store.createUser({ email: adminEmail, role: "ADMIN", permissions: ["*"], name: "Catalog test admin" });
  const customer = persistence ? undefined : store.createUser({ email: "customer@example.com", role: "CUSTOMER", permissions: [], name: "Catalog test customer" });
  const server = app.listen(0, "127.0.0.1");
  servers.push(server);
  await new Promise<void>(resolve => server.once("listening", resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const token = (subject: typeof admin) => signAccessToken({ sub: subject.id, permissions: subject.permissions, role: subject.role }, config.JWT_SECRET);
  const request = (path: string, payload?: object, authorization: "admin" | "customer" | "none" = "admin", method = payload ? "POST" : "GET") => fetch(origin + path, {
    method,
    headers: { "content-type": "application/json", ...(authorization !== "none" && { authorization: `Bearer ${token(authorization === "admin" ? admin : customer!)}` }) },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  return { store, admin, request };
}

describe("catalog CSV", () => {
  it("round trips quoted text, UTF-8 and multiline descriptions with spreadsheet escapes", () => {
    const product = fixture("text");
    product.name = "＋कुर्ता, 'Festival'";
    product.variants[0]!.title = "'One size";
    const csv = exportCatalogCsv([product]);
    expect(csv).toContain("\"'=Size guidance");
    expect(csv).toContain("\"'＋कुर्ता");
    expect(parseCatalogCsv(csv)).toMatchObject({ issues: [], rows: 1, groups: [{ product: { name: product.name, description: product.description }, variants: [{ variant: { title: "'One size", price: 1299.95 } }] }] });
    expect(() => parseCatalogCsv(csv.slice(0, -3))).toThrow("quotation marks");
  });

  it("reports row-level validation for invalid numbers and conflicting SKUs before any import", () => {
    const first = fixture("first");
    const second = fixture("second");
    second.variants[0]!.sku = first.variants[0]!.sku;
    const duplicated = parseCatalogCsv(exportCatalogCsv([first, second]));
    expect(duplicated.issues).toEqual([{ row: 3, message: "This SKU is also listed in record 2." }]);
    const wrongPrice = parseCatalogCsv(exportCatalogCsv([first]).replace('"1299.95"', '"100.005"'));
    expect(wrongPrice.issues[0]?.message).toMatch(/price/i);
    expect(planCatalogCsv(parseCatalogCsv(exportCatalogCsv([first])), [second]).issues[0]?.message).toContain("different product handle");
  });

  it("authenticates exports and applies an unchanged preview only with write permission", async () => {
    const { request, store, admin } = await localApi();
    const product = fixture("preview");
    const csv = exportCatalogCsv([product]);
    expect((await request("/api/v1/admin/products/csv", undefined, "none")).status).toBe(401);
    expect((await request(importPath, { csv }, "customer")).status).toBe(403);
    admin.permissions = ["products:read"];
    expect((await request(importPath, { csv })).status).toBe(403);
    expect((await request("/api/v1/admin/products/csv?template=true")).headers.get("content-disposition")).toContain("pikaanghana-catalog-template.csv");
    admin.permissions = ["products:read", "products:create"];
    const preview = await (await request(importPath, { csv })).json();
    expect(preview.data.review[0]).toMatchObject({ action: "CREATE", newVariants: 1 });
    expect(store.listProducts().some(item => item.slug === product.slug)).toBe(false);
    expect((await request(importPath, { csv: csv + "\n", previewToken: preview.data.previewToken })).status).toBe(409);
    const imported = await request(importPath, { csv, previewToken: preview.data.previewToken });
    expect(imported.status).toBe(200);
    const created = store.listProducts().find(item => item.slug === product.slug)!;
    expect(created).toMatchObject({ status: "DRAFT", variants: [{ stock: 0, reserved: 0, sku: product.variants[0]!.sku }] });
    expect((await request(importPath, { csv })).status).toBe(403);
    const response = await request(`/api/v1/admin/products/csv?search=${product.slug}&status=DRAFT`);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(parseCatalogCsv(await response.text()).rows).toBe(1);
  });

  it.skipIf(process.env.RUN_DB_TESTS !== "1")("updates a matching variant in MySQL without replacing inventory, media or sibling variants", async () => {
    const db = new PrismaPersistence();
    const userId = crypto.randomUUID();
    const product = fixture();
    const extraVariant = { ...product.variants[0]!, id: crypto.randomUUID(), sku: `CSV-${crypto.randomUUID()}` };
    const media = { id: crypto.randomUUID(), url: "https://images.example/dress.webp", alt: "Dress", type: "IMAGE" as const, position: 0 };
    const permissions = ["*"];
    const pending = { ...product, name: "Updated title", variants: [{ ...product.variants[0]!, price: 999 }] };
    const csv = exportCatalogCsv([pending]);
    const input = parseCatalogCsv(csv);
    let roleId: string | undefined;
    try {
      await db.db.user.create({ data: { id: userId, email: adminEmail, name: "Catalog fixture", role: "ADMIN" } });
      const permission = await db.db.permission.upsert({ where: { key: "*" }, create: { key: "*" }, update: {} });
      const role = await db.db.role.create({ data: { name: `CATALOG-${userId}`, permissions: { create: { permissionId: permission.id } }, assignments: { create: { userId } } } });
      roleId = role.id;
      const secondWorker = await localApi(db, userId);
      expect(secondWorker.store.products.get(product.id)).toBeUndefined();
      await db.saveProduct({ ...product, media: [media], variants: [...product.variants, extraVariant] });
      const preview = catalogCsvPreview(planCatalogCsv(input, await db.readCatalogCsvCandidates(input)), csv, userId, config.JWT_SECRET);
      await expect(db.applyCatalogCsv(input, csv, preview.previewToken!, { id: userId, permissions: ["products:read"] }, config.JWT_SECRET)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await db.db.product.update({ where: { id: product.id }, data: { name: "Edited after preview", updatedAt: new Date(Date.now() + 5000) } });
      await expect(db.applyCatalogCsv(input, csv, preview.previewToken!, { id: userId, permissions }, config.JWT_SECRET)).rejects.toMatchObject({ code: "CATALOG_CSV_CHANGED" });
      const fresh = catalogCsvPreview(planCatalogCsv(input, await db.readCatalogCsvCandidates(input)), csv, userId, config.JWT_SECRET);
      const updated = await db.applyCatalogCsv(input, csv, fresh.previewToken!, { id: userId, permissions }, config.JWT_SECRET);
      expect(updated.ids).toEqual([product.id]);
      const saved = await db.readAdminProduct(product.id);
      expect(saved).toMatchObject({ status: "ACTIVE", name: "Updated title", media: [media] });
      expect(saved.variants).toEqual(expect.arrayContaining([expect.objectContaining({ id: product.variants[0]!.id, price: 999, stock: 6, reserved: 2 }), expect.objectContaining({ id: extraVariant.id, price: 1299.95 })]));
      expect(await db.db.auditLog.count({ where: { userId, action: "catalog.csv_imported" } })).toBe(1);
      expect((await secondWorker.request(`/api/v1/admin/products/${product.id}/media/${media.id}`, { alt: "Updated garment image" }, "admin", "PATCH")).status).toBe(200);
      expect((await db.readAdminProduct(product.id)).media[0]?.alt).toBe("Updated garment image");
    } finally {
      await db.db.auditLog.deleteMany({ where: { userId } });
      await db.db.product.deleteMany({ where: { id: product.id } });
      if (roleId) await db.db.role.delete({ where: { id: roleId } });
      await db.db.user.deleteMany({ where: { id: userId } });
      await db.disconnect();
    }
  });
});
