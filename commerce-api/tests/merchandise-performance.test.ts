import { randomUUID } from "node:crypto";
import type { OrderStatus, PaymentStatus } from "@prisma/client";
import { afterAll, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { merchandisePerformanceQuery, readMerchandisePerformance } from "../src/merchandise-performance.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";

const environment = vi.hoisted(() => {
  const previous = process.env.STORE_ADMIN_EMAIL;
  const admin = `merchandise-report-${Math.random().toString(16).slice(2)}@example.test`;
  process.env.STORE_ADMIN_EMAIL = admin;
  return { previous, admin };
});
afterAll(() => {
  if (environment.previous === undefined) delete process.env.STORE_ADMIN_EMAIL;
  else process.env.STORE_ADMIN_EMAIL = environment.previous;
});

const from = "2017-01-05";
const to = "2017-01-06";

it("accepts bounded India-time report dates and known ranking preferences", () => {
  expect(merchandisePerformanceQuery.parse({ from, to })).toEqual({ from, to, group: "COLLECTION", rank: "GROSS", direction: "TOP", page: 1 });
  expect(merchandisePerformanceQuery.parse({ from, to, group: "PRODUCT", rank: "UNITS", direction: "BOTTOM", page: "3" })).toMatchObject({ group: "PRODUCT", rank: "UNITS", direction: "BOTTOM", page: 3 });
  for (const invalid of [{ to: "2017-01-04" }, { to: "2017-04-08" }, { from: "2017-02-31" }, { group: "OTHER" }, { page: 0 }, { person: "PRIVATE-FIXTURE" }]) {
    expect(merchandisePerformanceQuery.safeParse({ from, to, ...invalid }).success).toBe(false);
  }
});

it("requires analytics access and durable storage for the admin report", async () => {
  const secret = "merchandise-fixture-private-token-secret";
  const { app, store } = await createApp({ persistence: null, config: {
    NODE_ENV: "test", PORT: 0, DATABASE_URL: "mysql://unused", USE_DATABASE: false, JWT_SECRET: secret,
    JWT_REFRESH_SECRET: "merchandise-fixture-refresh-token-secret", INTEGRATION_ENCRYPTION_KEY: "merchandise-fixture-encryption-secret",
    CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "", UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
  } });
  const admin = store.createUser({ name: "Analytics user", email: environment.admin, role: "ADMIN", permissions: ["analytics:read"] });
  const customer = store.createUser({ name: "Customer", email: "merchandise-customer@example.test", role: "CUSTOMER", permissions: [] });
  const token = (actor: typeof admin) => signAccessToken({ sub: actor.id, role: actor.role, permissions: ["*"] }, secret);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  try {
    const port = (server.address() as { port: number }).port;
    const request = (query: string, auth?: string) => fetch(`http://127.0.0.1:${port}/api/v1/admin/analytics/merchandise-performance?${query}`, {
      headers: auth ? { authorization: `Bearer ${auth}` } : {},
    });
    const dates = `from=${from}&to=${to}`;
    expect((await request(dates)).status).toBe(401);
    expect((await request(dates, token(customer))).status).toBe(403);
    expect((await request(`${dates}&direction=OTHER`, token(admin))).status).toBe(400);
    const unavailable = await request(dates, token(admin));
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get("cache-control")).toBe("private, no-store");
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("compares equal India-time periods with historical prices and only verified sales", async () => {
  const backend = new PrismaPersistence();
  const { db } = backend;
  const prefix = `merch-${randomUUID()}`;
  const categoryIds: string[] = [];
  const variantIds: string[] = [];
  try {
    for (const group of ["one", "two", "three"]) {
      const collection = await db.category.create({ data: { name: `${prefix} collection ${group}`, slug: `${prefix}-${group}` } });
      categoryIds.push(collection.id);
      const variant = await db.productVariant.create({ data: { price: 299.95, mrp: 299.95, sku: `${prefix}-${group}`, title: "Current catalog variant", weightGrams: 100, attributes: {},
        product: { create: { name: "Current catalog name", slug: `${prefix}-${group}`, description: "", categoryId: collection.id, status: "ARCHIVED" } },
      } });
      variantIds.push(variant.id);
    }

    const currentStart = new Date("2017-01-04T18:30:00.000Z");
    const verified = new Date("2017-01-08T12:00:00.000Z");
    async function order(key: string, options: { status?: OrderStatus; createdAt?: Date; product?: number; unitPrice?: number; quantity?: number;
      cod?: boolean; history?: "order" | "parcel" | "whole"; payment?: PaymentStatus; unverified?: boolean; amount?: number; currency?: string }) {
      const idempotencyKey = `${prefix}-${key}`;
      const unitPrice = options.unitPrice ?? 10.01;
      const quantity = options.quantity ?? 1;
      const total = Math.round(unitPrice * quantity * 100) / 100;
      await db.order.create({ data: {
        number: idempotencyKey, idempotencyKey, status: options.status ?? "PAID", currency: options.currency ?? "INR", subtotal: total, shipping: 0, tax: 0, total,
        createdAt: options.createdAt ?? currentStart,
        addressSnapshot: { paymentMethod: options.cod ? "cod" : "cashfree", contact: { email: "PRIVATE-FIXTURE@example.test" } },
        items: { create: { variantId: variantIds[options.product ?? 0]!, name: `${prefix} snapshot ${options.product ?? 0}`, sku: "PRIVATE-FIXTURE-SKU", attributes: {}, unitPrice, quantity, tax: 0 } },
        ...(options.payment ? { payments: { create: { idempotencyKey, provider: "cashfree", status: options.payment, currency: "INR", amount: options.amount ?? total,
          gatewayTransactionId: `PRIVATE-TRANSACTION-${idempotencyKey}`, verifiedAt: options.unverified ? null : verified,
        } } } : {}),
        ...(options.history === "order" ? { history: { create: { fromStatus: "SHIPPED", toStatus: "DELIVERED", source: "Fixture", createdAt: verified } } } : {}),
        ...(options.history === "parcel" || options.history === "whole" ? { shipments: { create: { provider: "manual", idempotencyKey: `${options.history}:${idempotencyKey}`, status: "DELIVERED",
          events: { create: { providerEventId: idempotencyKey, status: "DELIVERED", occurredAt: verified } },
        } } } : {}),
      } });
    }

    await order("current-online", { payment: "CAPTURED", quantity: 2 });
    await order("current-cod", { cod: true, history: "order", status: "DELIVERED", product: 1, unitPrice: 3.60, quantity: 4 });
    await order("prior-only", { createdAt: new Date(currentStart.getTime() - 1), status: "REFUNDED", payment: "REFUNDED", product: 2, unitPrice: 1.10, quantity: 3 });
    await order("prior-cod", { createdAt: new Date("2017-01-02T18:30:00.000Z"), status: "DELIVERED", cod: true, history: "whole", unitPrice: 2.00 });
    await order("minimum-online", { payment: "PARTIALLY_REFUNDED", status: "RETURNED", product: 0, unitPrice: 0.09 });
    await order("after-window", { createdAt: new Date("2017-01-06T18:30:00.000Z"), payment: "CAPTURED" });
    await order("before-window", { createdAt: new Date("2017-01-02T18:29:59.999Z"), payment: "CAPTURED" });
    await order("partial-parcel", { status: "DELIVERED", cod: true, history: "parcel" });
    await order("missing-proof-cod", { status: "DELIVERED", cod: true });
    await order("unpaid-cod", { status: "PACKED", cod: true, history: "order" });
    await order("cancelled", { status: "CANCELLED", payment: "CAPTURED" });
    await order("failed", { status: "FAILED", payment: "CAPTURED" });
    await order("foreign", { payment: "CAPTURED", currency: "USD" });
    await order("missing-verification", { payment: "CAPTURED", unverified: true });
    await order("partial-capture", { payment: "CAPTURED", amount: 2.00 });

    const report = await readMerchandisePerformance(db, merchandisePerformanceQuery.parse({ from, to }));
    expect(report).toMatchObject({ current: { from, to, grossMinor: "3451", units: 7, orders: 3, gatewayOrders: 2, codOrders: 1 },
      previous: { from: "2017-01-03", to: "2017-01-04", grossMinor: "530", units: 4, orders: 2, gatewayOrders: 1, codOrders: 1 }, total: 3, page: 1, pages: 1,
    });
    expect(report.rows.map(row => [row.id, row.current.grossMinor, row.previous.grossMinor])).toEqual([[categoryIds[0], "2011", "200"], [categoryIds[1], "1440", "0"], [categoryIds[2], "0", "330"]]);
    expect(JSON.stringify(report)).not.toContain("PRIVATE-");

    const products = await readMerchandisePerformance(db, merchandisePerformanceQuery.parse({ from, to, group: "PRODUCT", rank: "UNITS", direction: "TOP" }));
    expect(products.rows.map(row => [row.name, row.current.units])).toEqual([[`${prefix} snapshot 1`, 4], [`${prefix} snapshot 0`, 3], [`${prefix} snapshot 2`, 0]]);
    const low = await readMerchandisePerformance(db, merchandisePerformanceQuery.parse({ from, to, group: "PRODUCT", rank: "UNITS", direction: "BOTTOM", page: 10 }));
    expect(low).toMatchObject({ page: 1, rows: [{ name: `${prefix} snapshot 2` }, { name: `${prefix} snapshot 0` }, { name: `${prefix} snapshot 1` }] });
    const none = await readMerchandisePerformance(db, merchandisePerformanceQuery.parse({ from: "2004-02-29", to: "2004-02-29" }));
    expect(none).toMatchObject({ rows: [], total: 0, previous: { from: "2004-02-28", to: "2004-02-28", grossMinor: "0" } });
  } finally {
    const orders = { number: { startsWith: prefix } };
    await db.trackingEvent.deleteMany({ where: { shipment: { order: orders } } });
    await db.shipment.deleteMany({ where: { order: orders } });
    await db.payment.deleteMany({ where: { order: orders } });
    await db.order.deleteMany({ where: orders });
    await db.product.deleteMany({ where: { categoryId: { in: categoryIds } } });
    await db.category.deleteMany({ where: { id: { in: categoryIds } } });
    await backend.disconnect();
  }
});
