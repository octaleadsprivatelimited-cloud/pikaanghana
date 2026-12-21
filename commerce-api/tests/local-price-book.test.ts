import { once } from "node:events";
import { randomUUID } from "node:crypto";
import express from "express";
import { Prisma, PrismaClient } from "@prisma/client";
import { expect, it } from "vitest";
import { authenticate, signAccessToken } from "../src/security.js";
import { registerLocalPriceBook } from "../src/local-price-book.js";
import { errorHandler } from "../src/errors.js";
import { PrismaPersistence } from "../src/persistence.js";

it.skipIf(process.env.RUN_DB_TESTS !== "1")("publishes only currently sellable variant display prices while preserving INR prices and catalog pagination", async () => {
  const db = new PrismaClient(), persistence = new PrismaPersistence(db);
  const id = randomUUID(), productId = randomUUID(), draftId = randomUUID(), activeVariant = randomUUID(), draftVariant = randomUUID();
  const categoryId = randomUUID(), token = "test-only-local-price-book-authentication-key-0000";
  const key = "local-storefront-price-book-v1", sku = "PRICE-FIXTURE-" + id, draftSku = sku + "-DRAFT";
  const before = await db.setting.findUnique({ where: { key } });
  const app = express();
  app.use(express.json());
  registerLocalPriceBook(app, { db, environment: "test", databaseUrl: process.env.DATABASE_URL || "",
    auth: authenticate(token), limiter: () => (_req, _res, next) => next() });
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const send = (path: string, body?: object, permissions = ["*"], role = "ADMIN") => fetch(origin + "/api/v1/" + path, {
    method: body ? "PUT" : "GET", headers: { "content-type": "application/json", authorization: "Bearer " + signAccessToken({ sub: id, role, permissions }, token) },
    body: body && JSON.stringify(body),
  });
  try {
    await db.setting.deleteMany({ where: { key } });
    await db.user.create({ data: { id, name: "Synthetic price book owner", role: "ADMIN" } });
    await db.category.create({ data: { id: categoryId, name: sku, slug: categoryId } });
    for (const [product, variant, variantSku, status, label] of [
      [productId, activeVariant, sku, "ACTIVE", "Price A"], [draftId, draftVariant, draftSku, "DRAFT", "Price Z"],
    ] as const) {
      await db.product.create({ data: { id: product, slug: product, name: label, description: "Fixture", categoryId, status,
        variants: { create: { id: variant, sku: variantSku, title: "One", price: 85, mrp: 100, weightGrams: 10, attributes: {} } },
      } });
    }
    const page = await persistence.readAdminCatalogPage({ search: sku, page: 1, limit: 1, sortBy: "name", sortOrder: "asc" });
    expect(page.pagination).toMatchObject({ total: 2, totalPages: 2, hasNextPage: true });
    expect(page.items.map(row => row.id)).toEqual([productId]);
    expect(page.facets.statuses).toEqual(expect.arrayContaining([{ value: "ACTIVE", count: 1 }, { value: "DRAFT", count: 1 }]));
    expect((await persistence.readAdminCatalogPage({ search: sku, status: "DRAFT" })).items.map(row => row.id)).toEqual([draftId]);
    expect(await persistence.readAdminCatalogExport({ search: sku, status: "ACTIVE" })).toHaveLength(1);
    const body = { revision: 0, defaultCurrency: "USD", change: { sku, currency: "USD", amountMinor: 725 } };
    expect((await send("admin/local-price-book", body, ["settings:read"], "STAFF")).status).toBe(403);
    expect((await Promise.all([send("admin/local-price-book", body), send("admin/local-price-book", body)])).map(row => row.status).sort()).toEqual([200, 409]);
    expect((await send("admin/local-price-book", { revision: 1, defaultCurrency: "USD", change: { sku: draftSku, currency: "GBP", amountMinor: 835 } })).status).toBe(200);
    expect((await (await send("storefront/local-price-book")).json()).data).toEqual({ defaultCurrency: "USD", currencies: ["USD"],
      quotes: [{ variantId: activeVariant, currency: "USD", amountMinor: 725 }] });
    expect(Number((await db.productVariant.findUniqueOrThrow({ where: { id: activeVariant } })).price)).toBe(85);
    await db.product.update({ where: { id: productId }, data: { storefrontEnabled: false } });
    expect((await (await send("storefront/local-price-book")).json()).data).toEqual({ defaultCurrency: "INR", currencies: [], quotes: [] });
    await db.product.delete({ where: { id: draftId } });
    expect((await send("admin/local-price-book", { revision: 2, defaultCurrency: "INR", change: { variantId: draftVariant, currency: "GBP", amountMinor: null } })).status).toBe(200);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    if (before) await db.setting.upsert({ where: { key }, create: { ...before, value: before.value ?? Prisma.JsonNull }, update: { value: before.value ?? Prisma.JsonNull, encrypted: before.encrypted } });
    else await db.setting.deleteMany({ where: { key } });
    await db.auditLog.deleteMany({ where: { userId: id } });
    await db.product.deleteMany({ where: { id: { in: [productId, draftId] } } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.user.deleteMany({ where: { id } });
    await db.$disconnect();
  }
});
