import crypto from "node:crypto";
import type { Server } from "node:http";
import { expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";
import { defaultStorefrontConfig } from "../src/storefront-config.js";
import { configuredDeliverySchema, getManualDeliveryRates } from "../src/delivery-services.js";
import { emptyDeliveryConfig, type ConfiguredDelivery, type DeliveryService } from "../src/delivery-service-contract.js";
import { renderTransactionalEmail } from "../src/email-templates.js";
import { estimatedOrderDelivery } from "../src/customer-safe-dto.js";
import type { StoredOrder } from "../src/store.js";
import { generateShippingLabel } from "../src/shipping-label.js";
import { listDeliveryCases, recordStorePickup, updateDeliveryCase, updateDeliveryEstimate } from "../src/delivery-operations.js";

const courier = (patch: Partial<DeliveryService>): DeliveryService => ({
  id: "STANDARD", label: "Fixture carrier", courier: "Configured courier", kind: "STANDARD", zoneId: "",
  profileIds: [], chargeType: "FLAT", baseAmount: 100, stepGrams: 500, stepAmount: 10, minimumSubtotal: 0, maximumSubtotal: 0,
  maximumWeightGrams: 0, etaMinDays: 3, etaDays: 5, acceptsCod: true, eligibleForFreeDelivery: false, packageId: "", volumetricDivisor: 0,
  priority: 100, pickup: { label: "", address: "", hours: "" }, ...patch,
});
const pickup = { label: "Fixture shop", address: "12 Test Lane, Hyderabad", hours: "Mon–Fri, 10 am–5 pm" };
const zone = { id: "HYD", label: "Hyderabad area", country: "IN" as const, state: "Telangana", city: "Hyderabad", pinPrefixes: ["50008"] };
const packageBox = { id: "BOX_A", label: "Small parcel box", type: "BOX" as const, weightGrams: 100, lengthMm: 300, widthMm: 200, heightMm: 100 };

it("prints a compact shipping label only for a dispatched parcel with a retained delivery address", async () => {
  const shipment = { id: "fixture", provider: "manual", status: "SHIPPED", awb: "LOCAL-LABEL1", createdAt: "2026-12-20T00:00:00Z", events: [] };
  const order = { number: "ORDER-LABEL", parcels: [shipment], invoiceSnapshot: { contact: { name: "Synthetic Buyer" }, shipping: { line1: "Fixture Address", city: "Hyderabad", state: "Telangana", postalCode: "500081", country: "IN" } } } satisfies Pick<StoredOrder, "number" | "parcels" | "invoiceSnapshot">;
  const label = await generateShippingLabel("Fixture store", order, shipment);
  expect(label.subarray(0, 8).toString()).toMatch(/^%PDF-/);
  expect(label.toString()).toContain("/MediaBox [0 0 288 432]");
  expect(() => generateShippingLabel("Fixture", { ...order, invoiceSnapshot: { redacted: true } }, shipment)).toThrow("complete current delivery address");
  expect(() => generateShippingLabel("Fixture", order, { ...shipment, provider: "pickup" })).toThrow("do not use shipping labels");
});

it("combines regional service, cart profile, volumetric weight, subtotal, COD and ranked courier selection", () => {
  const variantId = crypto.randomUUID(), productId = crypto.randomUUID();
  const configuredDelivery: ConfiguredDelivery = {
    ...emptyDeliveryConfig, assignment: "LOWEST_COST", legacyFallback: false, zones: [zone], packages: [packageBox],
    profiles: [{ id: "BOXED", label: "Boxed items", productIds: [], variantIds: [variantId], packageId: packageBox.id, perUnitAmount: 25 }],
    services: [
      courier({ id: "LOCAL_FREE", kind: "LOCAL", zoneId: zone.id, chargeType: "FREE", minimumSubtotal: 800, acceptsCod: false, priority: 1 }),
      courier({ id: "EXPRESS", kind: "EXPRESS", zoneId: zone.id, chargeType: "PRODUCT", baseAmount: 25, profileIds: ["BOXED"], etaDays: 3 }),
      courier({ id: "NEXT", kind: "NEXT_DAY", zoneId: zone.id, chargeType: "WEIGHT", baseAmount: 70, stepAmount: 15, profileIds: ["BOXED"], etaDays: 1, etaMinDays: 1, volumetricDivisor: 5000 }),
      courier({ id: "SAME", kind: "SAME_DAY", zoneId: zone.id, chargeType: "PRICE", baseAmount: 105, minimumSubtotal: 800, maximumSubtotal: 1000, etaDays: 0, etaMinDays: 0 }),
      courier({ id: "NATIONAL", zoneId: "", baseAmount: 160 }),
    ],
  };
  expect(configuredDeliverySchema.safeParse(configuredDelivery).success).toBe(true);
  const policy = { ...defaultStorefrontConfig, configuredDelivery };
  const input = { destination: "500081", country: "IN", city: " hyderabad ", state: "TELANGANA", cod: true, subtotal: 900, weightGrams: 360,
    lines: [{ productId, variantId, quantity: 2, weightGrams: 180, packageLengthMm: 300, packageWidthMm: 200, packageHeightMm: 100 }],
  };
  expect(getManualDeliveryRates(policy, input).map(rate => [rate.service, rate.amount.amount])).toEqual([["EXPRESS", 75], ["SAME", 105], ["NEXT", 145], ["NATIONAL", 160]]);
  expect(getManualDeliveryRates(policy, { ...input, cod: false })[0]?.service).toBe("LOCAL_FREE");
  expect(getManualDeliveryRates(policy, { ...input, city: "Karimnagar" }).map(rate => rate.service)).toEqual(["NATIONAL"]);
  expect(getManualDeliveryRates(policy, { ...input, subtotal: 1100 }).some(rate => rate.service === "SAME")).toBe(false);
  expect(getManualDeliveryRates({ ...policy, configuredDelivery: { ...configuredDelivery, assignment: "FASTEST" } }, input)[0]?.service).toBe("SAME");
  expect(getManualDeliveryRates(policy, input).find(rate => rate.service === "NEXT")).toMatchObject({ package: packageBox, chargeableWeightGrams: 2400 });
});

it("quotes and places a configured store pickup, keeps profile assignments private, and rejects delivery outside the configured PIN", async () => {
  const config = loadConfig({ NODE_ENV: "test", USE_DATABASE: "false", DATABASE_URL: "mysql://unused:unused@localhost/test", JWT_SECRET: "test-shipping-access-secret-32-characters", JWT_REFRESH_SECRET: "test-shipping-refresh-secret-32-characters", INTEGRATION_ENCRYPTION_KEY: "test-shipping-encryption-key-32-characters" });
  const { app, store } = await createApp({ config, persistence: null });
  const user = store.createUser({ name: "Demo admin", email: "pikaanghana.admin.fixture@gmail.com", role: "ADMIN", permissions: ["*"] });
  const token = signAccessToken({ sub: user.id, role: "ADMIN", permissions: ["*"], authVersion: user.authVersion || 0 }, config.JWT_SECRET);
  let server: Server | undefined;
  try {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server!.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const call = async (path: string, method = "GET", body?: object, authenticated = false) => {
      const response = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(authenticated && { authorization: `Bearer ${token}` }), "idempotency-key": crypto.randomUUID() }, body: body && JSON.stringify(body) });
      return { status: response.status, data: (await response.json()).data };
    };
    const variant = store.listProducts()[0]!.variants[0]!;
    const configuredDelivery: ConfiguredDelivery = { ...emptyDeliveryConfig, legacyFallback: false, zones: [zone],
      services: [courier({ id: "STORE", label: "Collect at the store", kind: "PICKUP", zoneId: zone.id, courier: "", chargeType: "FREE", pickup,
        etaMinDays: 0, etaDays: 0 }), courier({ id: "PRIORITY", label: "Express courier", kind: "EXPRESS", zoneId: zone.id, baseAmount: 199 })],
    };
    expect((await call("/api/v1/admin/storefront-config", "PUT", { ...defaultStorefrontConfig, manualDeliveryEnabled: true, configuredDelivery, freeShippingThreshold: 0 }, true)).status).toBe(200);
    const publicConfig = await call("/api/v1/storefront/config");
    expect(publicConfig.data).not.toHaveProperty("configuredDelivery");
    expect(publicConfig.data.configuredDeliveryEnabled).toBe(true);
    const input = { lines: [{ variantId: variant.id, quantity: 1 }], postalCode: "500081", paymentProvider: "cod", shippingService: "STORE",
      shippingAddress: { city: "Hyderabad", state: "Telangana", country: "IN" } };
    const quote = await call("/api/v1/checkout/quote", "POST", input);
    expect(quote.data).toMatchObject({ shipping: 0, selectedShipping: { fulfillment: "PICKUP", pickup }, rates: expect.arrayContaining([expect.objectContaining({ service: "PRIORITY", shipping: 199 })]) });
    expect((await call("/api/v1/checkout/quote", "POST", { ...input, postalCode: "110001" })).status).toBe(422);
    const product = store.listProducts()[0]!;
    const search = new URLSearchParams({ variantId: variant.id, postalCode: "500081", quantity: "2", city: "Hyderabad", state: "Telangana" });
    expect((await call(`/api/v1/products/${product.id}/delivery-estimate?${search}`)).data).toMatchObject({ available: true, rates: expect.arrayContaining([expect.objectContaining({ service: "STORE", fulfillment: "PICKUP" })]) });
    const order = await call("/api/v1/checkout", "POST", { ...input, acceptedTerms: "2026-12-07", shippingAddress: { ...input.shippingAddress, line1: "Synthetic house" },
      contact: { name: "Test Buyer", email: "shipping-fixture@example.test", phone: "9876543210" }, expectedTotal: quote.data.total });
    expect(order.status).toBe(201);
    expect(order.data.order.shippingSelection).toMatchObject({ fulfillment: "PICKUP", pickup });
    expect((await call("/api/v1/orders/track", "POST", { orderNumber: order.data.order.number, contact: "shipping-fixture@example.test" })).data).toMatchObject({ pickup });
  } finally {
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
  }
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("persists pickup handoff, exceptions, revised ETA, and transactional notifications", async () => {
  const persistence = new PrismaPersistence(), db = persistence.db, orderId = crypto.randomUUID(), pickupId = crypto.randomUUID(), actorId = crypto.randomUUID();
  const shippingSelection = { provider: "manual", service: "MANUAL", label: "Local courier", etaDays: 4, quotedAmount: 40, chargedAmount: 40, currency: "INR", quotedAt: new Date().toISOString() };
  const base = { addressSnapshot: { contact: { email: "shipping-fixture@example.test" }, paymentMethod: "cod", shippingSelection }, subtotal: 100, discount: 0, tax: 5, shipping: 40, total: 145 };
  try {
    await db.user.create({ data: { id: actorId, name: "Delivery staff fixture", role: "ADMIN" } });
    await db.order.create({ data: { ...base, id: orderId, number: `DEL-${orderId}`, status: "PACKED", idempotencyKey: orderId } });
    await db.order.create({ data: { ...base, id: pickupId, number: `PICK-${pickupId}`, status: "PACKED", idempotencyKey: pickupId,
      addressSnapshot: { ...base.addressSnapshot, shippingSelection: { ...shippingSelection, fulfillment: "PICKUP", pickup } } } });
    const indiaDateAfter = (days: number) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() + days * 86_400_000));
    const orderDates = await updateDeliveryEstimate(db, orderId, actorId, { earliest: indiaDateAfter(5), latest: indiaDateAfter(6), reason: "Synthetic capacity" });
    const dateOrder = { shippingSelection: { ...shippingSelection, estimatedDelivery: orderDates }, status: "PACKED", createdAt: "2026-12-20T00:00:00.000Z" } as StoredOrder;
    expect(estimatedOrderDelivery(dateOrder)).toEqual(orderDates);
    await persistence.saveShipment(orderId, "manual", { shipmentId: `manual:${orderId}`, courier: "Test courier" }, actorId);
    const shipment = await db.shipment.findUniqueOrThrow({ where: { idempotencyKey: `ship:${orderId}` } });
    await updateDeliveryCase(db, orderId, shipment.id, actorId, { action: "REPORT_FAILED", expectedStatus: "SHIPPED", reason: "Address closed for test" });
    expect(await listDeliveryCases(db)).toEqual(expect.arrayContaining([expect.objectContaining({ orderId, status: "UNDELIVERED" })]));
    await expect(persistence.transitionOrder(orderId, "SHIPPED", "DELIVERED", actorId)).rejects.toMatchObject({ code: "DELIVERY_EXCEPTION_OPEN" });
    await expect(updateDeliveryCase(db, orderId, shipment.id, actorId, { action: "REATTEMPT", expectedStatus: "SHIPPED", reason: "Stale action" })).rejects.toMatchObject({ code: "DELIVERY_CASE_CHANGED" });
    await updateDeliveryCase(db, orderId, shipment.id, actorId, { action: "REATTEMPT", expectedStatus: "UNDELIVERED", reason: "New schedule" });
    await updateDeliveryCase(db, orderId, shipment.id, actorId, { action: "REPORT_FAILED", expectedStatus: "OUT_FOR_DELIVERY", reason: "Second failed attempt" });
    await updateDeliveryCase(db, orderId, shipment.id, actorId, { action: "RETURN_TO_SENDER", expectedStatus: "UNDELIVERED", reason: "Fixture RTO" });
    await updateDeliveryCase(db, orderId, shipment.id, actorId, { action: "RETURN_RECEIVED", expectedStatus: "RETURN_TO_SENDER", reason: "Fixture received" });
    expect(await db.order.findUnique({ where: { id: orderId } })).toMatchObject({ status: "SHIPPED", total: expect.anything() });
    expect(await db.shipment.findUnique({ where: { id: shipment.id } })).toMatchObject({ status: "RETURNED_TO_SENDER" });
    await expect(recordStorePickup(db, pickupId, actorId, "COLLECT")).rejects.toMatchObject({ code: "PICKUP_STATE_CHANGED" });
    await expect(persistence.saveShipment(pickupId, "manual", { shipmentId: "fixture-courier" }, actorId)).rejects.toMatchObject({ code: "PICKUP_REQUIRES_HANDOFF" });
    expect(await recordStorePickup(db, pickupId, actorId, "READY")).toMatchObject({ duplicate: false });
    expect(await recordStorePickup(db, pickupId, actorId, "READY")).toMatchObject({ duplicate: true });
    await expect(persistence.transitionOrder(pickupId, "SHIPPED", "DELIVERED", actorId)).rejects.toMatchObject({ code: "PICKUP_REQUIRES_HANDOFF" });
    expect(await recordStorePickup(db, pickupId, actorId, "COLLECT")).toMatchObject({ orderStatus: "DELIVERED" });
    expect(await db.shipment.findUnique({ where: { idempotencyKey: `ship:${pickupId}` } })).toMatchObject({ provider: "pickup", status: "COLLECTED" });
    const queued = await db.notification.findMany({ where: { template: "order.delivery_update", payload: { path: "$.orderId", equals: pickupId } } });
    expect(queued).toHaveLength(2);
    expect(queued.map(row => renderTransactionalEmail(row.template, row.payload as Record<string, unknown>).text).join("\n")).toMatch(/ready for collection/);
  } finally {
    const ids = [orderId, pickupId];
    await db.notification.deleteMany({ where: { OR: ids.map(id => ({ payload: { path: "$.orderId", equals: id } })) } });
    await db.auditLog.deleteMany({ where: { userId: actorId } });
    await db.trackingEvent.deleteMany({ where: { shipment: { orderId: { in: ids } } } });
    await db.shipment.deleteMany({ where: { orderId: { in: ids } } });
    await db.order.deleteMany({ where: { id: { in: ids } } });
    await db.user.deleteMany({ where: { id: actorId } });
    await persistence.disconnect();
  }
});
