import express from "express";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { PrismaClient } from "@prisma/client";
import { expect, it } from "vitest";
import { errorHandler } from "../src/errors.js";
import { authenticate, signAccessToken, type Principal } from "../src/security.js";
import { warehouseAction, warehousePath } from "../src/warehouse-contract.js";
import { registerWarehouseRoutes } from "../src/warehouse-routes.js";

const key = "local-warehouse-fixture-signing-secret-00001";

it("rejects duplicate purchase lines, invalid quantities and user-supplied permissions", () => {
  const [id, variantId] = [randomUUID(), randomUUID()];
  const purchase = {
    requestKey: id, action: "PURCHASE", siteId: id, supplierId: id, expectedAt: "2030-01-01", reference: "PO-FIXTURE",
    lines: [{ variantId, quantity: 2, unitCostMinor: 100 }, { variantId, quantity: 1, unitCostMinor: 200 }],
  };
  expect(warehouseAction.safeParse(purchase).success).toBe(false);
  expect(warehouseAction.safeParse({ ...purchase, lines: [{ variantId, quantity: 0, unitCostMinor: 100 }] }).success).toBe(false);
  expect(warehouseAction.safeParse({ action: "ADJUST", requestKey: id, variantId, siteId: id, quantity: 2, kind: "MISSING", note: "Test stock count", permissions: ["*"] }).success).toBe(false);
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("runs durable warehouse, procurement, assignment and transfer flows on local MySQL", async () => {
  const db = new PrismaClient();
  const [owner, sourceStaff, destinationStaff, otherStaff, category, product, variantId, order, line, parcel] = Array.from({ length: 10 }, randomUUID) as [
    string, string, string, string, string, string, string, string, string, string,
  ];
  const userIds = [owner, sourceStaff, destinationStaff, otherStaff];
  const track = `warehouse-test-${owner}`, sku = `WHS-${owner}`, suffix = owner.slice(0, 8);
  const siteIds: string[] = [], supplierIds: string[] = [], requests: string[] = [];
  const storefront = await db.warehouseSite.findUniqueOrThrow({ where: { code: "STOREFRONT" } });
  const app = express();
  app.use(express.json());
  registerWarehouseRoutes(app, { db, environment: "test", databaseUrl: process.env.DATABASE_URL || "", auth: authenticate(key), limiter: () => (_req, _res, next) => next() });
  const production = express();
  production.use(express.json());
  registerWarehouseRoutes(production, { db, environment: "production", databaseUrl: process.env.DATABASE_URL || "", auth: authenticate(key), limiter: () => (_req, _res, next) => next() });
  app.use("/production", production);
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const ownerClaims: Principal = { sub: owner, role: "ADMIN", permissions: ["warehouse:read", "warehouse:update", "warehouse:manage"] };
  const staff = (sub: string): Principal => ({ sub, role: "INVENTORY_MANAGER", permissions: ["warehouse:read", "warehouse:update"] });
  const readOnly = { ...staff(destinationStaff), permissions: ["warehouse:read"] };
  const request = async (route: string, actor?: Principal, value?: object) => {
    const response = await fetch(base + route, { method: value ? "POST" : "GET", headers: {
      "content-type": "application/json", ...(actor && { authorization: `Bearer ${signAccessToken(actor, key)}` }),
    }, body: value ? JSON.stringify(value) : undefined });
    return { status: response.status, json: await response.json() };
  };
  const acting = (value: object, actor: Principal = ownerClaims, requestKey = randomUUID()) => {
    requests.push(requestKey);
    return request(`${warehousePath}/actions`, actor, { ...value, requestKey });
  };
  const workspace = (actor: Principal, siteId?: string) => request(`${warehousePath}?${new URLSearchParams({ search: sku, ...(siteId && { siteId }) })}`, actor);

  try {
    await db.user.createMany({ data: userIds.map((id, index) => ({ id, name: `Warehouse test staff ${index}`, email: `${id}@example.test`, role: index === 0 ? "ADMIN" as const : "INVENTORY_MANAGER" as const })) });
    await db.product.create({ data: {
      id: product, status: "ACTIVE", slug: track, name: "Synthetic warehouse variant", description: "Local warehouse fixture",
      category: { create: { id: category, name: "Warehouse fixture", slug: track } },
      variants: { create: { id: variantId, sku, title: "Large", price: 100, mrp: 100, weightGrams: 50, attributes: {}, inventory: { create: { onHand: 10, reserved: 3 } } } },
    } });
    await db.order.create({ data: {
      id: order, number: order, idempotencyKey: order, status: "PACKED", subtotal: 400, tax: 0, shipping: 0, total: 400, addressSnapshot: {},
      items: { create: { id: line, variantId, quantity: 4, unitPrice: 100, tax: 0, attributes: {}, name: "Synthetic warehouse variant", sku } },
    } });
    await db.shipment.create({ data: { id: parcel, orderId: order, provider: "manual", status: "SHIPPED", idempotencyKey: parcel, allocations: { create: { orderItemId: line, quantity: 1 } } } });

    expect((await request(warehousePath)).status).toBe(401);
    expect((await request(warehousePath, { sub: owner, role: "CUSTOMER", permissions: [] })).status).toBe(403);
    expect((await request(`/production${warehousePath}`, ownerClaims)).status).toBe(404);
    expect((await workspace(ownerClaims, storefront.id)).json.data.stock).toMatchObject([{ available: 7, reserved: 3, committed: 3, onHand: 13, incoming: 0 }]);
    expect((await workspace(staff(otherStaff))).json.data).toMatchObject({ stock: [], sites: [], site: null });
    const createSite = async (name: string, kind: string) => {
      const response = await acting({ action: "SITE", label: name, code: `${name}-${suffix}`, kind, address: "Synthetic warehouse address" });
      expect(response.status, JSON.stringify(response.json)).toBe(201);
      const id = response.json.data.id as string;
      siteIds.push(id);
      return id;
    };
    const depot = await createSite("DEPOT", "WAREHOUSE");
    const shop = await createSite("SHOP", "STORE");
    const assigning = async (siteId: string, userId: string, active = true) => {
      const response = await acting({ action: "ASSIGN", siteId, email: `${userId}@example.test`, active });
      expect(response.status, JSON.stringify(response.json)).toBe(201);
    };
    await assigning(depot, sourceStaff);
    await assigning(shop, destinationStaff);
    expect((await workspace(staff(sourceStaff))).json.data.sites.map((site: { id: string }) => site.id)).toEqual([depot]);
    expect((await workspace(staff(sourceStaff), shop)).status).toBe(404);
    expect((await request(`${warehousePath}/variants?siteId=${depot}&search=${encodeURIComponent(sku)}`, staff(sourceStaff))).json.data).toMatchObject([{ id: variantId, sku }]);
    expect((await request(`${warehousePath}/variants?siteId=${depot}&search=${encodeURIComponent(sku)}`, staff(destinationStaff))).status).toBe(404);

    const supplier = await acting({ action: "SUPPLIER", code: `VENDOR-${suffix}`, name: "Synthetic supplier", email: "vendor@example.test", phone: "", address: "", active: true });
    expect(supplier.status, JSON.stringify(supplier.json)).toBe(201);
    const supplierId = supplier.json.data.id as string;
    supplierIds.push(supplierId);
    const edited = await acting({ action: "SUPPLIER", supplierId, revision: 1, code: `VENDOR-${suffix}`, name: "Updated synthetic supplier", email: "", phone: "", address: "", active: true });
    expect(edited.status).toBe(201);
    const orderCommand = { action: "PURCHASE", siteId: depot, supplierId, reference: `PO-${suffix}`, expectedAt: "2030-01-01",
      lines: [{ variantId, quantity: 8, unitCostMinor: 1200 }] };
    expect((await acting(orderCommand, staff(sourceStaff))).status).toBe(403);
    const bought = await acting(orderCommand);
    expect(bought.status, JSON.stringify(bought.json)).toBe(201);
    const purchaseId = bought.json.data.id as string;
    const scoped = await workspace(staff(sourceStaff), depot);
    expect(scoped.json.data).toMatchObject({ stock: [{ onHand: 0, incoming: 8 }], purchases: [{ id: purchaseId, status: "EXPECTED" }], suppliers: [] });
    expect(scoped.json.data.purchases[0].lines[0]).not.toHaveProperty("unitCostMinor");

    const receipt = { action: "RECEIVE", purchaseId, lines: [{ variantId, quantity: 5 }], note: "Supplier receipt" };
    expect((await acting(receipt, staff(destinationStaff))).status).toBe(404);
    expect((await acting(receipt, readOnly)).status).toBe(403);
    const receiptKey = randomUUID();
    const duplicates = await Promise.all([acting(receipt, staff(sourceStaff), receiptKey), acting(receipt, staff(sourceStaff), receiptKey)]);
    expect(duplicates.map(result => result.status).sort(), JSON.stringify(duplicates)).toEqual([200, 201]);
    expect(duplicates.every(result => result.json.data.id === purchaseId)).toBe(true);
    expect((await acting({ ...receipt, note: "Changed receipt" }, staff(sourceStaff), receiptKey)).status).toBe(409);
    expect((await workspace(ownerClaims, depot)).json.data.stock).toMatchObject([{ available: 5, onHand: 5, incoming: 3 }]);
    expect((await db.inventory.findUniqueOrThrow({ where: { variantId } })).onHand).toBe(10);
    expect((await acting(receipt, staff(sourceStaff))).status).toBe(409);
    expect((await acting({ action: "CANCEL_PURCHASE", purchaseId, note: "Supplier will not deliver remainder" })).status).toBe(201);
    expect((await workspace(ownerClaims, depot)).json.data.stock).toMatchObject([{ available: 5, incoming: 0 }]);

    const send = { action: "SEND", fromId: depot, toId: shop, variantId, quantity: 4, note: "Shipment for test store" };
    expect((await acting(send, staff(sourceStaff))).status).toBe(404);
    const dispatched = await acting(send);
    expect(dispatched.status, JSON.stringify(dispatched.json)).toBe(201);
    const transferId = dispatched.json.data.id;
    expect((await workspace(staff(destinationStaff), shop)).json.data.stock).toMatchObject([{ onHand: 0, incoming: 4 }]);
    expect((await workspace(staff(sourceStaff), depot)).json.data.stock).toMatchObject([{ onHand: 1, incoming: 0 }]);
    expect((await acting({ action: "TRANSFER_RECEIPT", transferId, note: "Attempt from wrong site" }, staff(sourceStaff))).status).toBe(404);
    const settlement = await Promise.all([
      acting({ action: "TRANSFER_RECEIPT", transferId, note: "Counted at destination" }, staff(destinationStaff)),
      acting({ action: "TRANSFER_RETURN", transferId, note: "Returned to sender" }, staff(sourceStaff)),
    ]);
    expect(settlement.map(result => result.status).sort(), JSON.stringify(settlement)).toEqual([201, 409]);
    const landed = settlement[0]?.status === 201 ? shop : depot;
    const receivingActor = staff(landed === shop ? destinationStaff : sourceStaff);
    const beforeDamage = (await workspace(receivingActor, landed)).json.data.stock[0].onHand as number;
    expect((await acting({ action: "ADJUST", kind: "DAMAGED", siteId: landed, variantId, quantity: 1, note: "Detected torn packaging" }, receivingActor)).status).toBe(201);
    expect((await acting({ action: "ADJUST", kind: "MISSING", siteId: landed, variantId, quantity: 1, note: "Not found during recount" }, receivingActor)).status).toBe(201);
    const report = (await workspace(receivingActor, landed)).json.data;
    expect(report.stock).toMatchObject([{ onHand: beforeDamage - 2, incoming: 0 }]);
    expect(report.movements.map((row: { reason: string }) => row.reason)).toEqual(expect.arrayContaining(["DAMAGED", "MISSING"]));
    expect((await acting({ action: "ADJUST", kind: "MISSING", siteId: storefront.id, variantId, quantity: 8, note: "Too few free units" })).status).toBe(409);

    const inward = await acting({ action: "SEND", fromId: landed, toId: storefront.id, variantId, quantity: 2, note: "Stock for online orders" });
    expect(inward.status, JSON.stringify(inward.json)).toBe(201);
    expect((await workspace(ownerClaims, storefront.id)).json.data.stock).toMatchObject([{ onHand: 13, committed: 3, available: 7, incoming: 2 }]);
    expect((await acting({ action: "TRANSFER_RECEIPT", transferId: inward.json.data.id, note: "Received at online fulfilment" })).status).toBe(201);
    expect(await db.inventory.findUniqueOrThrow({ where: { variantId } })).toMatchObject({ onHand: 12, reserved: 3 });
    expect((await db.inventoryMovement.findFirst({ where: { inventory: { variantId }, reason: "WAREHOUSE_TRANSFER_RECEIVED" } }))?.quantity).toBe(2);
    expect(await db.auditLog.count({ where: { userId: { in: userIds }, action: "warehouse.transfer_receipt" } })).toBeGreaterThan(0);
    await assigning(depot, sourceStaff, false);
    expect((await workspace(staff(sourceStaff), depot)).status).toBe(404);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await db.auditLog.deleteMany({ where: { userId: { in: userIds } } });
    await db.warehouseAction.deleteMany({ where: { requestKey: { in: requests } } });
    await db.inventoryMovement.deleteMany({ where: { inventory: { variantId } } });
    await db.warehouseMovement.deleteMany({ where: { variantId } });
    await db.warehouseTransfer.deleteMany({ where: { variantId } });
    await db.warehousePurchaseLine.deleteMany({ where: { variantId } });
    await db.warehousePurchase.deleteMany({ where: { siteId: { in: siteIds } } });
    await db.warehouseSupplier.deleteMany({ where: { id: { in: supplierIds } } });
    await db.warehouseStock.deleteMany({ where: { variantId } });
    await db.warehouseAssignment.deleteMany({ where: { siteId: { in: siteIds } } });
    await db.warehouseSite.deleteMany({ where: { id: { in: siteIds } } });
    await db.shipment.deleteMany({ where: { id: parcel } });
    await db.order.deleteMany({ where: { id: order } });
    await db.product.deleteMany({ where: { id: product } });
    await db.category.deleteMany({ where: { id: category } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  }
}, 30_000);
