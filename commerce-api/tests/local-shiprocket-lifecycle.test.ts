import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { Prisma } from "@prisma/client";
import { expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";
import { isStoreAdminEmail } from "../src/auth-policy.js";
import { defaultStorefrontConfig, storefrontSettingKey } from "../src/storefront-config.js";

const owner = vi.hoisted(() => {
  const email = `local-shiprocket-owner-${Math.random().toString(16).slice(2)}@example.test`;
  process.env.STORE_ADMIN_EMAIL = email;
  return email;
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("quotes, dispatches, and delivers a local Shiprocket order across the normal storefront and admin APIs", async () => {
  const db = new PrismaPersistence();
  const config = loadConfig({ NODE_ENV: "test", USE_DATABASE: "true", DATABASE_URL: process.env.DATABASE_URL, TRUST_PROXY: "",
    JWT_SECRET: "local-shiprocket-synthetic-access-token-secret-0000", JWT_REFRESH_SECRET: "local-shiprocket-synthetic-refresh-secret-0000",
    INTEGRATION_ENCRYPTION_KEY: "local-shiprocket-integration-secret-0000" });
  const ownerEmail = owner;
  expect(isStoreAdminEmail(ownerEmail)).toBe(true);
  const storeKey = storefrontSettingKey("127.0.0.1");
  const orderId = randomUUID(), variantId = randomUUID(), productId = randomUUID(), categoryId = randomUUID(), fixtureOwner = randomUUID();
  const prefix = "shiprocket-test-" + orderId.slice(0, 12), token = prefix + "-token", webhookSecret = prefix + "-webhook", awb = "FIX" + orderId.slice(0, 16);
  const previousSetting = await db.db.setting.findUnique({ where: { key: storeKey } });
  const previousIntegration = await db.db.integrationConfig.findFirst({ where: { kind: "SHIPPING", provider: "shiprocket", environment: "TEST" } });
  const calls: string[] = [];
  const request: typeof fetch = async (input, init) => {
    const url = new URL(String(input)), path = url.pathname.split("/external/")[1]!;
    expect(url.hostname).toBe("apiv2.shiprocket.in");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer " + token);
    calls.push(path);
    if (path === "courier/serviceability/") {
      return Response.json({ data: { available_courier_companies: [{ courier_company_id: 45, courier_name: "Synthetic Shiprocket delivery", rate: 89, cod: 1, estimated_delivery_days: "3" }] } });
    }
    if (path === "orders/create/adhoc") {
      expect(JSON.parse(String(init?.body))).toMatchObject({ order_id: expect.any(String), payment_method: "COD", billing_pincode: "500081" });
      return Response.json({ shipment_id: 41189263 });
    }
    if (path === "courier/assign/awb") {
      expect(JSON.parse(String(init?.body))).toMatchObject({ shipment_id: 41189263, courier_id: 45 });
      return Response.json({ response: { data: { awb_code: awb } } });
    }
    throw new Error("Unexpected synthetic provider request");
  };
  let server: ReturnType<Awaited<ReturnType<typeof createApp>>["app"]["listen"]> | undefined;
  const roleId = randomUUID();
  let placed: string | undefined;
  try {
    await db.db.user.create({ data: { id: fixtureOwner, email: ownerEmail, verifiedAt: new Date(), name: "Local Shiprocket test owner", role: "ADMIN" } });
    await db.db.role.create({ data: { id: roleId, name: prefix, assignments: { create: { userId: fixtureOwner } },
      permissions: { create: { permission: { connectOrCreate: { where: { key: "*" }, create: { key: "*" } } } } } } });
    await db.db.product.create({ data: { id: productId, slug: prefix, name: "Synthetic Shiprocket item", description: "Local delivery fixture", status: "ACTIVE", taxRate: 0,
      category: { create: { id: categoryId, name: prefix, slug: prefix } }, variants: { create: { id: variantId, sku: prefix, title: "One", price: 400, mrp: 400, weightGrams: 250, attributes: {}, inventory: { create: { onHand: 10 } } } } } });
    await db.saveSetting(storeKey, { ...defaultStorefrontConfig, manualDeliveryEnabled: false, codEnabled: true, codFee: 0, freeShippingThreshold: 999 });
    const launched = await createApp({ config, persistence: db, providerRequest: request });
    server = launched.app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    async function call(path: string, method: string, body: object, admin = false, headers: Record<string, string> = {}) {
      const response = await fetch(base + path, { method, body: JSON.stringify(body), headers: { "content-type": "application/json",
        ...(admin && { authorization: "Bearer " + signAccessToken({ sub: fixtureOwner, role: "ADMIN", permissions: ["*"] }, config.JWT_SECRET) }), ...headers } });
      return { status: response.status, data: await response.json() };
    }
    const setup = await call("/api/v1/admin/integrations", "PUT", { kind: "SHIPPING", provider: "shiprocket", environment: "TEST", enabled: true, priority: 1,
      credentials: { token, webhookSecret }, publicConfig: { pickupPostcode: "500001", pickupLocation: "Primary" } }, true);
    expect(setup.status, JSON.stringify(setup.data)).toBe(200);
    const input = { lines: [{ variantId, quantity: 1 }], paymentProvider: "cod", postalCode: "500081" };
    const quote = await call("/api/v1/checkout/quote", "POST", input);
    expect(quote.status, JSON.stringify(quote.data)).toBe(200);
    expect(quote.data.data).toMatchObject({ shipping: 89, selectedShipping: { service: "45" }, total: 489 });
    const purchase = await call("/api/v1/checkout", "POST", { ...input, shippingService: "45",
      contact: { name: "Synthetic test buyer", email: `${prefix}@example.test`, phone: "9876543210" },
      shippingAddress: { line1: "42 Synthetic Street", city: "Hyderabad", state: "Telangana", country: "IN" },
      acceptedTerms: "2026-12-07" }, false, { "idempotency-key": orderId });
    expect(purchase.status, JSON.stringify(purchase.data)).toBe(201);
    placed = purchase.data.data.order.id as string;
    await db.db.order.update({ where: { id: placed }, data: { status: "PACKED" } });
    const dispatch = await call(`/api/v1/admin/orders/${placed}/shipment`, "POST", {}, true);
    expect(dispatch.status, JSON.stringify(dispatch.data)).toBe(201);
    expect(dispatch.data.data.shipment).toMatchObject({ awb });
    const callback = { awb, current_timestamp: new Date().toISOString(), shipment_status_id: 7, current_status_id: 20 };
    expect((await call("/webhooks/delivery", "POST", callback, false, { "x-api-key": webhookSecret })).status).toBe(200);
    expect((await call("/webhooks/delivery", "POST", callback, false, { "x-api-key": webhookSecret })).status).toBe(200);
    expect(await db.db.order.findUnique({ where: { id: placed }, select: { status: true } })).toEqual({ status: "DELIVERED" });
    expect(calls.filter(path => path === "orders/create/adhoc")).toHaveLength(1);
    expect(calls.filter(path => path === "courier/assign/awb")).toHaveLength(1);
  } finally {
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    if (previousIntegration) {
      const { publicConfig, id, ...fields } = previousIntegration;
      const data = { ...fields, publicConfig: publicConfig ?? Prisma.JsonNull };
      await db.db.integrationConfig.upsert({ where: { id }, create: { id, ...data }, update: data });
    } else await db.db.integrationConfig.deleteMany({ where: { kind: "SHIPPING", provider: "shiprocket", environment: "TEST" } });
    if (previousSetting) await db.db.setting.update({ where: { key: storeKey }, data: { value: previousSetting.value ?? Prisma.JsonNull, encrypted: previousSetting.encrypted } });
    else await db.db.setting.deleteMany({ where: { key: storeKey } });
    if (placed) {
      await db.db.notification.deleteMany({ where: { destination: `${prefix}@example.test` } });
      await db.db.trackingEvent.deleteMany({ where: { shipment: { orderId: placed } } });
      await db.db.shipment.deleteMany({ where: { orderId: placed } });
      await db.db.order.deleteMany({ where: { id: placed } });
      await db.db.auditLog.deleteMany({ where: { resourceId: placed } });
    }
    await db.db.inventoryMovement.deleteMany({ where: { inventory: { variant: { productId } } } });
    await db.db.product.deleteMany({ where: { id: productId } });
    await db.db.category.deleteMany({ where: { id: categoryId } });
    await db.db.role.deleteMany({ where: { id: roleId } });
    await db.db.auditLog.deleteMany({ where: { userId: fixtureOwner } });
    await db.db.user.deleteMany({ where: { id: fixtureOwner } });
    await db.disconnect();
  }
});
