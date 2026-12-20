import crypto from "node:crypto";
import type { Server } from "node:http";
import { expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { PrismaPersistence } from "../src/persistence.js";
import { SecretVault } from "../src/security.js";
import { readShiprocketTracking } from "../src/shiprocket-tracking.js";

const token = "local-fixture-courier-token";
const awb = "LOCAL-AWB-024";
const tick = (date: string, code: number, reference = awb) => ({
  awb: reference, current_timestamp: date, shipment_status_id: code,
  // The shipment code has a distinct namespace from the courier status code.
  current_status_id: 20, order_id: "courier-order-fixture",
});

it("applies documented courier callbacks by assigned AWB and acknowledges duplicate and delayed events", async () => {
  const config = loadConfig({ NODE_ENV: "test", USE_DATABASE: "false", DATABASE_URL: "mysql://unused:unused@localhost/test", JWT_SECRET: "test-delivery-access-secret-32-characters", JWT_REFRESH_SECRET: "test-delivery-refresh-secret-32-characters", INTEGRATION_ENCRYPTION_KEY: "test-delivery-encryption-key-32-characters" });
  const { app, store } = await createApp({ config, persistence: null });
  const order = store.createOrder({
    status: "SHIPPED", lines: [], subtotal: 100, tax: 0, shipping: 0, discount: 0, total: 100,
    idempotencyKey: "local-delivery-fixture",
    shipment: { id: "fixture", provider: "shiprocket", awb, status: "SHIPPED", events: [], createdAt: "2026-12-01T00:00:00.000Z" },
  });
  store.integrations.set("fixture", {
    id: "fixture", kind: "SHIPPING", provider: "shiprocket", environment: "TEST", enabled: true, priority: 1,
    encryptedCredentials: new SecretVault(config.INTEGRATION_ENCRYPTION_KEY).encrypt({ token: "fixture-api-token", webhookSecret: token }),
    publicConfig: { pickupPostcode: "500001", pickupLocation: "Warehouse fixture" }, updatedAt: new Date().toISOString(),
  });
  let server: Server | undefined;
  try {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server!.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const post = (payload: unknown, secret = token) => fetch(`${base}/webhooks/delivery`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-api-key": secret }, body: JSON.stringify(payload),
    });
    expect((await post(tick("03 12 2026 12:00:00", 17), "fixture-api-token")).status).toBe(401);
    expect((await post(tick("03 12 2026 12:00:00", 17, "UNKNOWN-AWB"))).status).toBe(404);
    expect((await post(tick("03 12 2026 12:00:00", 18))).status).toBe(200);
    expect(order.shipment?.events[0]).toMatchObject({ occurredAt: "2026-12-03T06:30:00.000Z", status: "IN_TRANSIT" });
    const delivery = tick("04 12 2026 14:00:00", 7);
    expect((await post(delivery)).status).toBe(200);
    expect((await post(delivery)).status).toBe(200);
    expect((await post(tick("03 12 2026 13:00:00", 17))).status).toBe(200);
    expect(order.status).toBe("DELIVERED");
    expect(order.shipment?.status).toBe("DELIVERED");
    expect(order.shipment?.events.map(event => event.status)).toEqual(["IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERED"]);
    expect(order.history.map(event => event.to)).toEqual(["SHIPPED", "DELIVERED"]);
  } finally {
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
  }
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("commits the courier checkpoint, dispatch, and delivery exactly once in MySQL", async () => {
  const persistence = new PrismaPersistence();
  const id = crypto.randomUUID();
  const orderAwb = `DEL-${id}`;
  try {
    await persistence.db.order.create({ data: { id, number: `DELIVERY-${id}`, status: "PACKED", subtotal: 100, tax: 0, shipping: 0, total: 100, idempotencyKey: `delivery:${id}`, addressSnapshot: {},
      payments: { create: { provider: "cashfree", status: "CAPTURED", amount: 100, currency: "INR", idempotencyKey: `payment:${id}`, externalId: `gateway:${id}` } },
    } });
    const pending = await persistence.beginRefund(id, 100, `full-refund:${id}`, "Fixture adjustment");
    await expect(persistence.saveShipmentCheckpoint(id)).rejects.toMatchObject({ code: "ORDER_REFUND_IN_PROGRESS" });
    await persistence.failRefund(pending.refund.id);
    expect(await persistence.saveShipmentCheckpoint(id)).toBeUndefined();
    await expect(persistence.beginRefund(id, 100, `full-refund:${id}`, "Fixture adjustment")).rejects.toMatchObject({ code: "ORDER_DISPATCH_IN_PROGRESS" });
    await expect(persistence.transitionOrder(id, "PACKED", "CANCELLED")).rejects.toMatchObject({ code: "SHIPMENT_ALREADY_CREATED" });
    await persistence.saveShipmentCheckpoint(id, "221144");
    expect(await persistence.saveShipmentCheckpoint(id)).toBe("221144");
    expect((await persistence.db.order.findUniqueOrThrow({ where: { id } })).status).toBe("PACKED");
    expect(await persistence.trackingDetails(id)).toMatchObject({ status: "AWAITING_AWB", awb: null });
    const dispatch = { shipmentId: "221144", awb: orderAwb, courier: "Fixture courier" };
    const attempts = await Promise.all([persistence.saveShipment(id, "shiprocket", dispatch), persistence.saveShipment(id, "shiprocket", dispatch)]);
    expect(attempts.filter(attempt => !attempt.duplicate)).toHaveLength(1);
    const read = (code: number, offsetMs: number) => readShiprocketTracking(Buffer.from(JSON.stringify(tick(new Date(Date.now() + offsetMs).toISOString(), code, orderAwb))))!;
    const delivered = read(7, 30_000), earlier = read(17, 20_000);
    await Promise.all([persistence.applyShiprocketTracking(delivered), persistence.applyShiprocketTracking(delivered)]);
    await persistence.applyShiprocketTracking(earlier);
    expect((await persistence.db.order.findUniqueOrThrow({ where: { id } })).status).toBe("DELIVERED");
    expect((await persistence.trackingDetails(id))?.status).toBe("DELIVERED");
    expect((await persistence.trackingDetails(id))?.events.map(event => event.status)).toEqual(["SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"]);
    expect(await persistence.db.orderHistory.count({ where: { orderId: id } })).toBe(2);
  } finally {
    await persistence.db.trackingEvent.deleteMany({ where: { shipment: { orderId: id } } });
    await persistence.db.shipment.deleteMany({ where: { orderId: id } });
    await persistence.db.auditLog.deleteMany({ where: { resource: "order", resourceId: id } });
    await persistence.db.refund.deleteMany({ where: { payment: { orderId: id } } });
    await persistence.db.payment.deleteMany({ where: { orderId: id } });
    await persistence.db.order.deleteMany({ where: { id } });
    await persistence.disconnect();
  }
});
