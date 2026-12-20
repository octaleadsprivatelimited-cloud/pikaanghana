import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { emptyDeliveryConfig, type DeliveryService } from "../src/delivery-service-contract.js";
import { orderConfirmationId } from "../src/order-confirmation.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";
import { indiaCalendarDate } from "../src/store-performance.js";
import { defaultStorefrontConfig } from "../src/storefront-config.js";

const fixture = vi.hoisted(() => {
  const previous = process.env.STORE_ADMIN_EMAIL;
  const admin = `order-edit-${Math.random().toString(16).slice(2)}@example.test`;
  process.env.STORE_ADMIN_EMAIL = admin;
  return { previous, admin };
});
afterAll(() => {
  if (fixture.previous === undefined) delete process.env.STORE_ADMIN_EMAIL;
  else process.env.STORE_ADMIN_EMAIL = fixture.previous;
});
const config: AppConfig = {
  NODE_ENV: "test", PORT: 0, DATABASE_URL: process.env.DATABASE_URL || "mysql://unused", USE_DATABASE: true,
  JWT_SECRET: "local-order-edit-test-access-key-0001", JWT_REFRESH_SECRET: "local-order-edit-test-refresh-key-0001",
  INTEGRATION_ENCRYPTION_KEY: "local-order-edit-test-vault-key-0001", CORS_ORIGINS: "", TRUST_PROXY: "",
  UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
};

it.skipIf(process.env.RUN_DB_TESTS !== "1")("revises placed COD items, address, discounts and delivery transactionally and reports mixed bulk outcomes", async () => {
  const persistence = new PrismaPersistence(), db = persistence.db;
  const [actorId, buyerId, roleId, categoryId, productId, initialVariant, extraVariant, closedOrderId] = [
    randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(),
  ] as const;
  const host = `fixture-${actorId}.example.test`;
  const setting = `storefront:${host}`;
  const settingsOrigin = `https://${host}`;
  const prefix = `order-edit-${actorId}`;
  const contact = { name: "Fixture customer", email: `${prefix}@example.test`, phone: "+919876543210" };
  const ship = { line1: "Initial fixture address", city: "Hyderabad", state: "Telangana", country: "IN", postalCode: "500081" };
  const expressRate: DeliveryService = {
    id: "TEST_EXPRESS", label: "Fixture express", courier: "Fixture courier", kind: "EXPRESS", zoneId: "",
    profileIds: [], chargeType: "FLAT", baseAmount: 39, stepGrams: 0, stepAmount: 0, minimumSubtotal: 0,
    maximumSubtotal: 0, maximumWeightGrams: 0, etaMinDays: 1, etaDays: 2, acceptsCod: true, eligibleForFreeDelivery: false,
    packageId: "", volumetricDivisor: 0, priority: 10, pickup: { label: "", address: "", hours: "" },
  };
  let server: ReturnType<Awaited<ReturnType<typeof createApp>>["app"]["listen"]> | undefined;
  let orderId = "";
  try {
    const permissionKeys = ["orders:read", "orders:update", "orders:notify", "orders:discount", "analytics:read", "audit:read", "audit:export"];
    const permissions = await Promise.all(permissionKeys.map(key => db.permission.upsert({ where: { key }, create: { key }, update: {} })));
    await db.user.createMany({ data: [{ id: actorId, email: fixture.admin, role: "ADMIN", name: "Order editor fixture" }, { id: buyerId, email: contact.email, name: contact.name }] });
    await db.role.create({ data: { id: roleId, name: prefix, assignments: { create: { userId: actorId } },
      permissions: { create: permissions.filter(permission => permission.key !== "orders:discount").map(permission => ({ permissionId: permission.id })) } } });
    await db.product.create({ data: { id: productId, slug: prefix, status: "ACTIVE", name: "Synthetic kurta", description: "", taxRate: 5,
      category: { create: { id: categoryId, slug: prefix, name: prefix } }, variants: { create: [
        { id: initialVariant, sku: `ONE-${prefix}`, title: "Size S", price: 100, mrp: 100, unitCost: 35.25, weightGrams: 100, attributes: {}, inventory: { create: { onHand: 20 } } },
        { id: extraVariant, sku: `TWO-${prefix}`, title: "Size M", price: 200, mrp: 200, unitCost: 71, weightGrams: 100, attributes: {}, inventory: { create: { onHand: 30 } } },
      ] } } });
    await persistence.saveSetting(setting, { ...defaultStorefrontConfig, primaryDomain: host, manualDeliveryEnabled: true, deliveryCharge: 59,
      codFee: 12, freeShippingThreshold: 5000, configuredDelivery: { ...emptyDeliveryConfig, services: [expressRate] } });
    const request = vi.fn<typeof fetch>(async () => { throw new Error("Local edits should never call a provider."); });
    const { app } = await createApp({ config: { ...config, CORS_ORIGINS: settingsOrigin }, persistence, providerRequest: request });
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server!.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;
    const token = (role: "ADMIN" | "CUSTOMER") => signAccessToken({ sub: role === "ADMIN" ? actorId : buyerId, role, permissions: ["*"] }, config.JWT_SECRET);
    const call = async (path: string, method: string, body?: unknown, role: "ADMIN" | "CUSTOMER" = "ADMIN") => {
      const result = await fetch(`${base}${path}`, { method, headers: { origin: settingsOrigin, authorization: `Bearer ${token(role)}`, "content-type": "application/json", "idempotency-key": randomUUID() },
        ...(body !== undefined && { body: JSON.stringify(body) }) });
      return { status: result.status, body: await result.json() };
    };
    const order = await call("/checkout", "POST", { acceptedTerms: "2026-12-07", lines: [{ variantId: initialVariant, quantity: 2 }],
      paymentProvider: "cod", contact, shippingService: "MANUAL", shippingAddress: { ...ship, postalCode: undefined }, postalCode: ship.postalCode }, "CUSTOMER");
    expect(order.status, JSON.stringify(order.body)).toBe(201);
    orderId = order.body.data.order.id;
    expect((await db.orderItem.findFirstOrThrow({ where: { orderId } })).unitCostSnapshot?.toString()).toBe("35.25");
    await db.productVariant.update({ where: { id: initialVariant }, data: { unitCost: 81 } });
    const edit = `/admin/orders/${orderId}/revision`;
    const stock = async (variantId: string) => (await db.inventory.findUniqueOrThrow({ where: { variantId } })).onHand;
    expect(await stock(initialVariant)).toBe(18);
    const changed = { revision: 0, contact: { ...contact, email: `revised-${contact.email}` }, shipping: { ...ship, line1: "Updated fixture address" },
      billing: { ...ship, line1: "Separate billing" }, service: "TEST_EXPRESS", discountMinor: 2500, reason: "CUSTOMER_REQUEST",
      lines: [{ variantId: extraVariant, quantity: 2 }, { variantId: initialVariant, quantity: 1 }] };
    expect((await call(`${edit}/preview`, "POST", changed, "CUSTOMER")).status).toBe(403);
    expect((await call(`${edit}/preview`, "POST", changed)).body.error.code).toBe("ORDER_DISCOUNT_FORBIDDEN");
    await db.rolePermission.create({ data: { roleId, permissionId: permissions.find(permission => permission.key === "orders:discount")!.id } });
    const found = await call(`/admin/order-edit/items?${new URLSearchParams({ q: `TWO-${prefix}` })}`, "GET");
    expect(found.body.data).toHaveLength(1);
    expect(found.body.data[0]).toMatchObject({ id: extraVariant, available: 30 });

    const preview = await call(`${edit}/preview`, "POST", changed);
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    const quote = preview.body.data;
    expect(quote).toMatchObject({ tax: 25, discount: 25, subtotal: 500, total: 551, codFee: 12, shipping: { service: "TEST_EXPRESS", chargedAmount: 39 } });
    const requestId = randomUUID();
    await db.inventory.update({ where: { variantId: extraVariant }, data: { onHand: 1 } });
    expect((await call(edit, "POST", { ...changed, fingerprint: quote.fingerprint, requestId })).status).toBe(409);
    expect(await stock(initialVariant)).toBe(18);
    expect(await db.orderItem.count({ where: { orderId } })).toBe(1);
    await db.inventory.update({ where: { variantId: extraVariant }, data: { onHand: 30 } });
    const saved = await call(edit, "POST", { ...changed, fingerprint: quote.fingerprint, requestId });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.data.order).toMatchObject({ customer: { email: changed.contact.email }, address: { line1: changed.shipping.line1 }, billingAddress: { line1: changed.billing.line1 },
      workspace: { revision: 1 }, lineItems: expect.arrayContaining([{ ...saved.body.data.order.lineItems.find((line: { variantId: string }) => line.variantId === extraVariant), quantity: 2 }]),
    });
    expect(await stock(initialVariant)).toBe(19);
    expect(await stock(extraVariant)).toBe(28);
    const costLines = await db.orderItem.findMany({ where: { orderId }, select: { variantId: true, quantity: true, unitCostSnapshot: true } });
    expect(costLines.map(line => [line.variantId, line.quantity, line.unitCostSnapshot?.toString()])).toEqual(expect.arrayContaining([[initialVariant, 1, "35.25"], [extraVariant, 2, "71"]]));
    expect((await call(edit, "POST", { ...changed, fingerprint: quote.fingerprint, requestId })).body.data.replayed).toBe(true);
    expect((await call(edit, "POST", { ...changed, fingerprint: quote.fingerprint, requestId, reason: "CORRECT_ORDER" })).body.error.code).toBe("IDEMPOTENCY_CONFLICT");
    expect((await call(`${edit}/preview`, "POST", changed)).body.error.code).toBe("ORDER_REVISION_CHANGED");
    expect(await db.notification.findUnique({ where: { id: orderConfirmationId(orderId) } })).toMatchObject({ destination: changed.contact.email });
    expect(JSON.stringify(await db.auditLog.findFirst({ where: { action: "order.revised", resourceId: orderId } }))).not.toContain(changed.shipping.line1);

    await db.order.create({ data: { id: closedOrderId, number: `closed-${prefix}`, status: "CANCELLED", subtotal: 0, total: 0, tax: 0, shipping: 0,
      addressSnapshot: {}, idempotencyKey: closedOrderId } });
    const bulk = "/admin/orders/bulk/actions";
    const archived = await call(bulk, "PATCH", { action: "ARCHIVE", orders: [{ id: closedOrderId, revision: 0 }, { id: orderId, revision: 1 }] });
    expect(archived.body.data.results).toEqual([expect.objectContaining({ id: closedOrderId, success: true }), expect.objectContaining({ id: orderId, success: false, code: "ORDER_ARCHIVE_UNAVAILABLE" })]);
    expect((await call(bulk, "PATCH", { action: "RESTORE", orders: [{ id: closedOrderId, revision: 1 }] })).body.data.results[0].success).toBe(true);
    expect((await call(bulk, "PATCH", { action: "PROCESSING", orders: [{ id: orderId, revision: 0 }] })).body.data.results[0].success).toBe(false);
    expect((await call(bulk, "PATCH", { action: "PROCESSING", orders: [{ id: orderId, revision: 1 }] })).body.data.results[0].success).toBe(true);
    expect(await db.order.findUnique({ where: { id: orderId } })).toMatchObject({ status: "PROCESSING" });
    await db.orderPacking.create({ data: { orderId, checks: {} } });
    expect((await call(bulk, "PATCH", { action: "PACKED", orders: [{ id: orderId, revision: 1 }] })).body.data.results[0].code).toBe("PACKING_INCOMPLETE");
    const lines = await db.orderItem.findMany({ where: { orderId } });
    await db.orderPacking.update({ where: { orderId }, data: { checks: Object.fromEntries(lines.map(line => [line.id, line.quantity])) } });
    expect((await call(bulk, "PATCH", { action: "PACKED", orders: [{ id: orderId, revision: 1 }] })).body.data.results[0].success).toBe(true);
    expect(await db.orderPacking.findUnique({ where: { orderId } })).toMatchObject({ packedAt: expect.any(Date) });
    const today = indiaCalendarDate(new Date());
    const reportQuery = new URLSearchParams({ from: today, to: today });
    const reportUrl = `/admin/analytics/commerce-report?${reportQuery}`;
    const evidenceUrl = `/admin/audit-logs/report/evidence?${reportQuery}&resource=order`;
    expect((await call(reportUrl, "GET", undefined, "CUSTOMER")).status).toBe(403);
    expect((await call(reportUrl, "GET")).body.data.query).toMatchObject({ from: today, to: today, group: "DAY" });
    expect((await call(`${reportUrl}&group=CUSTOMER`, "GET")).status).toBe(403);
    expect((await call(evidenceUrl, "GET", undefined, "CUSTOMER")).status).toBe(403);
    expect((await call(evidenceUrl, "GET")).body.evidence.events).toEqual(expect.arrayContaining([expect.objectContaining({ action: "order.revised" })]));
    expect(request).not.toHaveBeenCalled();
  } finally {
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    await db.notification.deleteMany({ where: { destination: { contains: prefix } } });
    await db.auditLog.deleteMany({ where: { userId: actorId } });
    await db.inventoryMovement.deleteMany({ where: { referenceId: orderId } });
    await db.order.deleteMany({ where: { id: { in: [orderId, closedOrderId] } } });
    await db.product.deleteMany({ where: { id: productId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.role.deleteMany({ where: { id: roleId } });
    await db.user.deleteMany({ where: { id: { in: [actorId, buyerId] } } });
    await db.setting.deleteMany({ where: { key: setting } });
    await persistence.disconnect();
  }
});
