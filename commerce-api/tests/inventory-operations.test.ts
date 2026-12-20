import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { listAdminInventory, storefrontProductDto } from "../src/admin-products.js";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { deleteUnusedVariant, exportInventoryDiscrepancies, exportInventoryValuation, inventoryCountRequest, inventoryDiscrepancies, inventoryDiscrepancyQuery, inventoryThresholdRequest, inventoryValuation, listInventoryCounts, recordInventoryCount, updateInventoryThreshold } from "../src/inventory-operations.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";

const testAdmin = vi.hoisted(() => {
  const previous = process.env.STORE_ADMIN_EMAIL;
  const email = `inventory-test-${Math.random().toString(36).slice(2)}@example.test`;
  process.env.STORE_ADMIN_EMAIL = email;
  return { email, previous };
});
afterAll(() => {
  if (testAdmin.previous === undefined) delete process.env.STORE_ADMIN_EMAIL;
  else process.env.STORE_ADMIN_EMAIL = testAdmin.previous;
});

it("validates whole physical counts and rejects unsafe thresholds", () => {
  expect(inventoryCountRequest.safeParse({ countedOnHand: 1.5, version: 0, requestKey: randomUUID(), note: "Counted" }).success).toBe(false);
  expect(inventoryThresholdRequest.safeParse({ lowStockAt: -1, version: 0 }).success).toBe(false);
  expect(inventoryThresholdRequest.parse({ lowStockAt: 0, version: 0 })).toEqual({ lowStockAt: 0, version: 0 });
  expect(inventoryDiscrepancyQuery.safeParse({ from: "2026-01-01", to: "2026-12-01" }).success).toBe(false);
  expect(inventoryDiscrepancyQuery.safeParse({ from: "2026-06-01", to: "2026-05-01" }).success).toBe(false);
});

it("requires separate inventory mutation and export permission", async () => {
  const config: AppConfig = { NODE_ENV: "test", PORT: 0, DATABASE_URL: "mysql://unused", USE_DATABASE: false,
    JWT_SECRET: "test-inventory-permissions-secret-at-least-32", JWT_REFRESH_SECRET: "test-inventory-refresh-secret-at-least-32",
    INTEGRATION_ENCRYPTION_KEY: "test-inventory-vault-secret-at-least-32", CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "",
    UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
  };
  const { app, store } = await createApp({ config, persistence: null });
  const reader = store.createUser({ name: "Inventory reader", email: testAdmin.email, role: "ADMIN", permissions: ["inventory:read"] });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  try {
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1/admin/inventory`;
    const authorization = `Bearer ${signAccessToken({ sub: reader.id, role: "ADMIN", permissions: ["*"] }, config.JWT_SECRET)}`;
    const headers = { authorization, "Content-Type": "application/json" };
    expect((await fetch(`${base}/report`)).status).toBe(401);
    expect((await fetch(`${base}/report`, { headers })).status).toBe(503);
    expect((await fetch(`${base}/report/export`, { headers })).status).toBe(403);
    const dates = "from=2026-01-01&to=2026-01-31";
    expect((await fetch(`${base}/discrepancies?${dates}`)).status).toBe(401);
    expect((await fetch(`${base}/discrepancies?${dates}`, { headers })).status).toBe(503);
    expect((await fetch(`${base}/discrepancies/export?${dates}`, { headers })).status).toBe(403);
    const path = `${base}/${randomUUID()}/threshold`;
    expect((await fetch(path, { headers, method: "PATCH", body: JSON.stringify({ lowStockAt: 15, version: 0 }) })).status).toBe(403);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("preserves reservations, records a count once and values only stock with a known cost", async () => {
  const persistence = new PrismaPersistence();
  const { db } = persistence;
  const id = randomUUID();
  const actorId = randomUUID();
  const countedId = randomUUID();
  const removableId = randomUUID();
  const tag = `inventory-fixture-${id}`;
  try {
    await db.user.create({ data: { id: actorId, email: `${tag}@example.test`, name: "Inventory fixture" } });
    await db.product.create({ data: {
      id, name: `=${tag}`, slug: tag, description: "Local inventory fixture", status: "ACTIVE",
      category: { create: { name: tag, slug: tag } },
      variants: { create: [
        { id: countedId, sku: `${tag}-counted`, title: "Fixture counted", price: 100, mrp: 100, weightGrams: 210, attributes: {},
          inventory: { create: { onHand: 11, reserved: 2, version: 0 } },
        },
        { id: removableId, sku: `${tag}-unused`, title: "Fixture unused", price: 100, mrp: 100, weightGrams: 210, active: false, attributes: {}, inventory: { create: {} } },
      ] },
    } });
    const initial = await persistence.readAdminProduct(id);
    await persistence.saveProduct({ ...initial, variants: initial.variants.map(variant => variant.id === countedId ? {
      ...variant, barcode: `${id}-BAR`, unitCost: 24.97, dimensions: { lengthMm: 250, widthMm: 180, heightMm: 20 },
    } : variant) }, initial.updatedAt);
    const detail = await persistence.readAdminProduct(id);
    expect(detail.variants.find(item => item.id === countedId)).toMatchObject({ barcode: `${id}-BAR`, unitCost: 24.97, dimensions: { lengthMm: 250, widthMm: 180, heightMm: 20 } });
    const dto = storefrontProductDto(detail);
    expect(dto.variants[0]).not.toHaveProperty("barcode");
    expect(dto.variants[0]).not.toHaveProperty("unitCost");
    expect(listAdminInventory([detail], { search: `${id}-BAR` }).items).toHaveLength(1);

    expect(await updateInventoryThreshold(db, countedId, { version: 0, lowStockAt: 10 }, actorId)).toMatchObject({ lowStock: true, version: 1 });
    await expect(updateInventoryThreshold(db, countedId, { version: 0, lowStockAt: 4 }, actorId)).rejects.toMatchObject({ code: "INVENTORY_CHANGED" });
    const input = { version: 1, countedOnHand: 7, note: "Shelf count", requestKey: randomUUID() };
    await expect(recordInventoryCount(db, countedId, { ...input, countedOnHand: 1 }, actorId)).rejects.toMatchObject({ code: "INVENTORY_COUNT_BELOW_RESERVED" });
    const result = await Promise.all([recordInventoryCount(db, countedId, input, actorId), recordInventoryCount(db, countedId, input, actorId)]);
    expect(result.map(row => row.replayed).sort()).toEqual([false, true]);
    expect(result[0]?.count).toMatchObject({ previousOnHand: 11, countedOnHand: 7, difference: -4 });
    expect(result[0]?.inventory).toMatchObject({ onHand: 7, reserved: 2, available: 5, lowStockAt: 10, version: 2 });
    expect((await listInventoryCounts(db, countedId, 1)).total).toBe(1);
    expect(await db.inventoryMovement.count({ where: { inventory: { variantId: countedId }, reason: "STOCK_COUNT" } })).toBe(1);
    await expect(recordInventoryCount(db, countedId, { ...input, requestKey: randomUUID() }, actorId)).rejects.toMatchObject({ code: "INVENTORY_CHANGED" });

    const report = await inventoryValuation(db, { search: tag, stock: "low", includeArchived: "false", page: 1 });
    expect(report.totals).toMatchObject({ onHand: 7, reserved: 2, available: 5, low: 2, out: 1, value: "174.79" });
    const csv = await exportInventoryValuation(db, { search: tag, stock: "all", includeArchived: "false" }, actorId);
    expect(csv).toContain(`"'=${tag}"`);
    expect(csv).toContain(",7,2,5,24.97,174.79");

    await expect(deleteUnusedVariant(db, id, countedId, detail.updatedAt, actorId)).rejects.toMatchObject({ code: "VARIANT_DELETE_UNAVAILABLE" });
    await expect(deleteUnusedVariant(db, id, removableId, detail.updatedAt, actorId)).resolves.toMatchObject({ id: removableId });
    expect(await db.productVariant.findUnique({ where: { id: removableId } })).toBeNull();
    expect(await db.auditLog.count({ where: { userId: actorId } })).toBe(4);

    const count = result[0]!.count;
    const original = new Date(count.createdAt);
    const atIndiaMidnight = new Date("2026-01-01T18:30:00.000Z");
    await db.inventoryStockCount.update({ where: { id: count.id }, data: { createdAt: atIndiaMidnight } });
    const inventory = await db.inventory.findUniqueOrThrow({ where: { variantId: countedId } });
    await db.inventoryStockCount.createMany({ data: [
      { inventoryId: inventory.id, requestKey: randomUUID(), expectedVersion: 2, previousOnHand: 7, countedOnHand: 9, reserved: 2, note: "=Unverified note", createdAt: new Date(atIndiaMidnight.getTime() + 1000) },
      { inventoryId: inventory.id, requestKey: randomUUID(), expectedVersion: 3, previousOnHand: 9, countedOnHand: 9, reserved: 2, note: "Identical count", createdAt: new Date(atIndiaMidnight.getTime() + 2000) },
      { inventoryId: inventory.id, requestKey: randomUUID(), expectedVersion: 4, previousOnHand: 9, countedOnHand: 8, reserved: 2, note: "Previous India day", createdAt: new Date(atIndiaMidnight.getTime() - 1) },
    ] });
    const filters = { from: "2026-01-02", to: "2026-01-02", search: tag, direction: "all" as const };
    const discrepancies = await inventoryDiscrepancies(db, { ...filters, page: 1 });
    expect(discrepancies).toMatchObject({ total: 2, totals: { shortageEvents: 1, overageEvents: 1, shortageUnits: 4, overageUnits: 2 } });
    expect(discrepancies.items.map(row => row.difference)).toEqual([2, -4]);
    expect((await inventoryDiscrepancies(db, { ...filters, direction: "shortage", page: 1 })).items.map(row => row.id)).toEqual([count.id]);
    const discrepancyCsv = await exportInventoryDiscrepancies(db, { ...filters, direction: "overage" }, actorId);
    expect(discrepancyCsv).toContain(`"'=${tag}"`);
    expect(discrepancyCsv).toContain(`"'=Unverified note"`);
    expect(discrepancyCsv).not.toContain("Shelf count");
    expect(await db.auditLog.findFirst({ where: { userId: actorId, action: "inventory.discrepancies_exported" } })).toMatchObject({ after: { direction: "overage", records: 1 } });
    await db.inventoryStockCount.update({ where: { id: count.id }, data: { createdAt: original } });
  } finally {
    await db.auditLog.deleteMany({ where: { userId: actorId } });
    await db.inventoryStockCount.deleteMany({ where: { inventory: { variantId: countedId } } });
    await db.inventoryMovement.deleteMany({ where: { inventory: { variantId: countedId } } });
    await db.product.deleteMany({ where: { id } });
    await db.category.deleteMany({ where: { slug: tag } });
    await db.user.deleteMany({ where: { id: actorId } });
    await persistence.disconnect();
  }
});
