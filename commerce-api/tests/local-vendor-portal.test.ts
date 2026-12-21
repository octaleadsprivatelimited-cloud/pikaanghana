import { randomUUID } from "node:crypto";
import { once } from "node:events";
import express from "express";
import { PrismaClient } from "@prisma/client";
import { expect, it } from "vitest";
import { errorHandler } from "../src/errors.js";
import { authenticate, signAccessToken, type Principal } from "../src/security.js";
import { registerLocalVendorPortal } from "../src/vendor-portal-routes.js";
import { eraseLocalVendorMembership } from "../src/vendor-portal.js";
import { indiaCalendarDate } from "../src/store-performance.js";
import { warehouseMutation } from "../src/warehouse-operations.js";

it.skipIf(process.env.RUN_DB_TESTS !== "1")("scopes supplier documents, persists one dispatch commitment, and leaves warehouse receiving authoritative", async () => {
  const db = new PrismaClient();
  const [ownerId, first, second, unverified, remote, vendorA, vendorB, site, product, category, variant] = Array.from({ length: 11 }, randomUUID) as [string, string, string, string, string, string, string, string, string, string, string];
  const people = [ownerId, first, second, unverified, remote];
  const suppliers = [vendorA, vendorB];
  const prefix = `VENDOR-${site.slice(0, 10)}`;
  const date = indiaCalendarDate(new Date());
  const later = indiaCalendarDate(new Date(Date.now() + 86_400_000));
  const email = (id: string) => `${id}@example.test`;
  const secret = "synthetic-supplier-portal-fixture-secret-0001";
  const owner: Principal = { sub: ownerId, role: "ADMIN", permissions: ["*"] };
  const customer = (sub: string): Principal => ({ sub, role: "CUSTOMER", permissions: [] });
  const warehouseManager: Principal = { sub: ownerId, role: "STAFF", permissions: ["warehouse:read", "warehouse:update", "warehouse:manage", "*"] };
  const app = express();
  app.use(express.json());
  registerLocalVendorPortal(app, { db, environment: "test", databaseUrl: process.env.DATABASE_URL ?? "", auth: authenticate(secret), limiter: () => (_req, _res, next) => next() });
  const disabled = express();
  registerLocalVendorPortal(disabled, { db, environment: "production", databaseUrl: process.env.DATABASE_URL ?? "", auth: authenticate(secret), limiter: () => (_req, _res, next) => next() });
  app.use("/disabled", disabled);
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const admin = "/api/v1/admin/vendors";
  const account = "/api/v1/account/vendor";
  const call = async (path: string, actor?: Principal, method = "GET", body?: object) => {
    const response = await fetch(base + path, { method,
      headers: { "content-type": "application/json", ...(actor && { authorization: `Bearer ${signAccessToken(actor, secret)}` }) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, json: await response.json(), cache: response.headers.get("cache-control") };
  };
  const assign = (id: string, address: string, active = true) => call(`${admin}/${id}/access`, owner, "PUT", { email: address, active });
  const purchasePath = (supplierId: string) => `${account}/orders?${new URLSearchParams({ supplierId })}`;
  const warehouse = (action: Parameters<typeof warehouseMutation>[2]) => warehouseMutation(db, owner, action);
  const requestKeys: string[] = [];
  const key = () => { const value = randomUUID(); requestKeys.push(value); return value; };
  const create = (supplierId: string, suffix: string) => warehouse({ action: "PURCHASE", requestKey: key(), supplierId, siteId: site,
    reference: `${prefix}-${suffix}`, expectedAt: date, lines: [{ variantId: variant, quantity: 3, unitCostMinor: 2500 }] });
  try {
    await db.user.createMany({ data: people.map(id => ({ id, name: "Synthetic vendor fixture", email: id === remote ? `${id}@example.invalid` : email(id), role: id === ownerId ? "ADMIN" : "CUSTOMER", verifiedAt: id === unverified ? null : new Date() })) });
    await db.warehouseSite.create({ data: { id: site, code: prefix, kind: "WAREHOUSE", label: "Synthetic vendor destination", address: "10 Local Fixture Lane" } });
    await db.warehouseSupplier.createMany({ data: suppliers.map((id, index) => ({ id, code: `${prefix}${index}`, name: `${prefix} Supplier ${index}`, email: email(id), phone: "1234567", address: "Private synthetic supplier address", active: true })) });
    await db.product.create({ data: { id: product, name: "Supplier fixture product", status: "ACTIVE", slug: prefix.toLowerCase(), description: "Fixture",
      category: { create: { id: category, name: prefix, slug: `${prefix.toLowerCase()}-category` } },
      variants: { create: { id: variant, title: "Medium", sku: prefix, price: 100, mrp: 100, attributes: {}, weightGrams: 10 } } } });
    const POa = await create(vendorA, "ONE"), POb = await create(vendorB, "TWO"), POclosed = await create(vendorA, "CLOSED");
    const ack = (id: string, actor: Principal, dispatchedBy = date) => call(`${account}/orders/${id}/acknowledge`, actor, "POST", { dispatchedBy, confirmed: true });
    expect((await call(account)).status).toBe(401);
    expect((await call(`/disabled${account}`, customer(first))).status).toBe(404);
    expect((await call(admin, warehouseManager)).status).toBe(403);
    expect((await call(admin, owner)).cache).toBe("private, no-store");
    expect((await assign(vendorA, `${remote}@example.invalid`)).json.error.code).toBe("VENDOR_SYNTHETIC_ACCOUNT_REQUIRED");
    expect((await assign(vendorA, email(unverified))).json.error.code).toBe("VENDOR_VERIFIED_CUSTOMER_REQUIRED");
    expect((await call(purchasePath(vendorA), customer(first))).status).toBe(404);
    expect((await assign(vendorA, email(first))).status).toBe(200);
    expect((await assign(vendorB, email(second))).status).toBe(200);
    const portal = await call(purchasePath(vendorA), customer(first));
    expect(portal.status, JSON.stringify(portal.json)).toBe(200);
    expect(portal.json.data.orders).toHaveLength(2);
    expect(portal.json.data.orders).toEqual(expect.arrayContaining([expect.objectContaining({ id: POa.id,
      destination: { label: "Synthetic vendor destination", address: "10 Local Fixture Lane" }, lines: [{ sku: prefix, name: "Supplier fixture product", option: "Medium", quantity: 3, received: 0, unitCostMinor: 2500 }] })]));
    expect(JSON.stringify(portal.json)).not.toContain(email(first));
    expect(JSON.stringify(portal.json)).not.toContain("Private synthetic supplier address");
    expect((await call(purchasePath(vendorB), customer(first))).status).toBe(404);
    expect((await ack(POb.id, customer(first))).status).toBe(404);
    await warehouse({ action: "CANCEL_PURCHASE", requestKey: key(), purchaseId: POclosed.id, note: "Fixture cancellation" });
    expect((await ack(POclosed.id, customer(first))).json.error.code).toBe("VENDOR_ORDER_CLOSED");
    const retries = await Promise.all([ack(POa.id, customer(first)), ack(POa.id, customer(first))]);
    expect(retries.map(result => result.status), JSON.stringify(retries)).toEqual([200, 200]);
    expect(retries.map(result => result.json.data.replayed).sort()).toEqual([false, true]);
    expect((await ack(POa.id, customer(first), later)).status).toBe(409);
    expect(await db.warehousePurchase.findUnique({ where: { id: POa.id }, select: { status: true, expectedAt: true } })).toMatchObject({ status: "EXPECTED", expectedAt: new Date(date) });
    expect(await db.warehouseStock.count({ where: { siteId: site } })).toBe(0);
    expect((await call(`${admin}/${vendorA}`, owner)).json.data.recent).toEqual(expect.arrayContaining([expect.objectContaining({ id: POa.id, acknowledgement: expect.objectContaining({ dispatchedBy: date }) })]));
    await warehouse({ action: "RECEIVE", requestKey: key(), purchaseId: POa.id, note: "Synthetic warehouse receipt", lines: [{ variantId: variant, quantity: 3 }] });
    expect(await db.warehouseStock.findUnique({ where: { siteId_variantId: { siteId: site, variantId: variant } } })).toMatchObject({ onHand: 3 });
    expect((await call(purchasePath(vendorA), customer(first))).json.data.orders).toEqual(expect.arrayContaining([expect.objectContaining({ id: POa.id, status: "RECEIVED", acknowledgement: expect.objectContaining({ dispatchedBy: date }) })]));
    expect(await db.auditLog.count({ where: { resourceId: POa.id, action: "vendor.purchase_acknowledged" } })).toBe(1);
    expect((await assign(vendorA, email(first), false)).status).toBe(200);
    expect((await call(purchasePath(vendorA), customer(first))).status).toBe(404);
    await eraseLocalVendorMembership(db, second);
    expect((await call(account, customer(second))).json.data.suppliers).toEqual([]);
    await db.user.update({ where: { id: first }, data: { email: `${first}@example.invalid` } });
    expect((await call(account, customer(first))).status).toBe(403);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    const purchases = await db.warehousePurchase.findMany({ where: { siteId: site }, select: { id: true } });
    for (const userId of people) await eraseLocalVendorMembership(db, userId);
    await db.setting.deleteMany({ where: { key: { in: purchases.map(row => `local-supplier-ack:${row.id}`) } } });
    await db.auditLog.deleteMany({ where: { userId: { in: people } } });
    await db.warehouseAction.deleteMany({ where: { requestKey: { in: requestKeys } } });
    await db.warehousePurchaseLine.deleteMany({ where: { purchase: { siteId: site } } });
    await db.warehousePurchase.deleteMany({ where: { siteId: site } });
    await db.warehouseMovement.deleteMany({ where: { siteId: site } });
    await db.warehouseStock.deleteMany({ where: { siteId: site } });
    await db.warehouseSupplier.deleteMany({ where: { id: { in: suppliers } } });
    await db.warehouseSite.deleteMany({ where: { id: site } });
    await db.product.deleteMany({ where: { id: product } });
    await db.category.deleteMany({ where: { id: category } });
    await db.user.deleteMany({ where: { id: { in: people } } });
    await db.$disconnect();
  }
}, 25_000);
