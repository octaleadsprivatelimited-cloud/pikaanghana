import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { PrismaPersistence } from "../src/persistence.js";
import { cashfreeRefundReceipt, providerBodyDigest, signedEventId } from "../src/provider-webhook-receipts.js";
import { SecretVault } from "../src/security.js";
import { readShiprocketTracking } from "../src/shiprocket-tracking.js";

const runtime: AppConfig = {
  NODE_ENV: "test", PORT: 0, DATABASE_URL: process.env.DATABASE_URL || "", USE_DATABASE: true, TRUST_PROXY: "",
  JWT_SECRET: "webhook-receipt-fixture-signing-key-00001", JWT_REFRESH_SECRET: "webhook-receipt-fixture-refresh-key-00001",
  INTEGRATION_ENCRYPTION_KEY: "webhook-receipt-fixture-secret-vault-key-00001", CORS_ORIGINS: "http://localhost:5190",
  UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:5190/uploads",
};
const paymentSecret = "synthetic-razorpay-test-receipt-secret";
const cashfreeSecret = "synthetic-cashfree-test-receipt-secret";
const deliverySecret = "synthetic-shiprocket-test-receipt-secret";

it("rejects unreadable or oversized signed event IDs and separates normal refund outcomes", () => {
  expect(signedEventId("event_sample-4", () => "unused")).toBe("event_sample-4");
  expect(signedEventId(undefined, () => "receipt-key")).toBe("receipt-key");
  expect(() => signedEventId("s".repeat(151), () => "unused")).toThrow();
  expect(() => signedEventId({}, () => "unused")).toThrow();
  const body = Buffer.from('{"type":"REFUND_STATUS_WEBHOOK"}');
  expect(cashfreeRefundReceipt(body, "synthetic-refund", "FAILED").eventId).not.toBe(cashfreeRefundReceipt(body, "synthetic-refund", "SUCCESS").eventId);
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("binds signed callbacks to durable receipts across two API instances and applies state once", async () => {
  const persistence = new PrismaPersistence(), { db } = persistence;
  const tag = randomUUID().slice(0, 12);
  const orderIds = Array.from({ length: 3 }, () => randomUUID());
  const productId = randomUUID(), categoryId = randomUUID(), variantId = randomUUID();
  const receiptIds = new Set<string>();
  const listeners: ReturnType<Awaited<ReturnType<typeof createApp>>["app"]["listen"]>[] = [];
  vi.stubEnv("RAZORPAY_WEBHOOK_SECRET", paymentSecret);
  vi.stubEnv("CASHFREE_CLIENT_SECRET", cashfreeSecret);
  try {
    await db.product.create({ data: { id: productId, slug: `signed-receipt-product-${tag}`, name: "Fixture apparel", description: "Local evidence fixture",
      status: "ACTIVE", category: { create: { id: categoryId, slug: `signed-receipt-category-${tag}`, name: "Synthetic category" } },
      variants: { create: { id: variantId, sku: `signed-receipt-${tag}`, title: "Medium", price: 125, mrp: 125, weightGrams: 100, attributes: {},
        inventory: { create: { onHand: 5, reserved: 1 } } } },
    } });
    const providerOrder = `fixture-pay-${tag}`, providerPayment = `fixture-capture-${tag}`;
    const [pending, returned, shipped] = await Promise.all(orderIds.map((id, index) => db.order.create({ data: {
      id, number: `SIGNED-FIXTURE-${tag}-${index}`, idempotencyKey: `signed-receipt-order:${id}`, status: index === 0 ? "PAYMENT_PENDING" : index === 1 ? "CONFIRMED" : "SHIPPED",
      subtotal: 125, shipping: 0, tax: 0, total: 125, addressSnapshot: {},
      items: { create: { variantId, sku: `signed-receipt-${tag}`, name: "Fixture apparel", quantity: 1, unitPrice: 125, tax: 0, attributes: {} } },
    } })));
    const [firstPayment, secondPayment] = await Promise.all([
      db.payment.create({ data: { orderId: pending!.id, provider: "razorpay", externalId: providerOrder, status: "CREATED", amount: 125,
        currency: "INR", idempotencyKey: `signed-capture:${tag}` } }),
      db.payment.create({ data: { orderId: returned!.id, provider: "cashfree", externalId: `cashfree-order-${tag}`, status: "CAPTURED", amount: 125,
        currency: "INR", idempotencyKey: `signed-refund-order:${tag}`, verifiedAt: new Date() } }),
    ]);
    const refundRef = `cashfree-refund-${tag}`;
    const refund = await db.refund.create({ data: { paymentId: secondPayment.id, externalId: refundRef, amount: 25, status: "PENDING", reason: "Synthetic refund fixture",
      idempotencyKey: `signed-refund:${tag}` } });
    const awb = `awb-fixture-${tag}`;
    const shipment = await db.shipment.create({ data: { orderId: shipped!.id, provider: "shiprocket", awb, status: "SHIPPED", idempotencyKey: `signed-shipment:${tag}` } });
    const forbiddenProvider = vi.fn<typeof fetch>(async () => { throw new Error("External provider call forbidden for this fixture"); });
    const [left, right] = await Promise.all([1, 2].map(() => createApp({ config: runtime, persistence, providerRequest: forbiddenProvider, logDestination: { write() {} } })));
    const vault = new SecretVault(runtime.INTEGRATION_ENCRYPTION_KEY);
    for (const running of [left!, right!]) {
      running.store.integrations.set(`shiprocket-fixture-${tag}`, {
        id: randomUUID(), provider: "shiprocket", kind: "SHIPPING", environment: "TEST", priority: 1, enabled: true,
        encryptedCredentials: vault.encrypt({ webhookSecret: deliverySecret }), publicConfig: {}, updatedAt: new Date().toISOString(),
      });
      const server = running.app.listen(0, "127.0.0.1");
      listeners.push(server);
      await once(server, "listening");
    }
    const post = async (worker: number, path: string, body: string, headers: Record<string, string>) => {
      const { port } = listeners[worker]!.address() as { port: number };
      const response = await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body });
      return { status: response.status, json: await response.json() };
    };
    const razor = (worker: number, body: string, valid = true) => post(worker, "/webhooks/razorpay", body, {
      "x-razorpay-signature": valid ? createHmac("sha256", paymentSecret).update(body).digest("hex") : "",
    });
    const cashfree = (worker: number, body: string, signTime = String(Date.now())) => post(worker, "/webhooks/cashfree", body, {
      "x-webhook-timestamp": signTime, "x-webhook-signature": createHmac("sha256", cashfreeSecret).update(signTime).update(body).digest("base64"),
    });
    const payment = (id: string, error?: string, orderId = pending!.id, captureId = providerPayment) => JSON.stringify({
      id, event: "payment.captured", orderId,
      payload: { payment: { entity: { id: captureId, order_id: providerOrder, amount: 12500, currency: "INR", ...(error && { error_code: error }) } } },
    });
    const receiptId = `razorpay-evidence-${tag}`;
    receiptIds.add(receiptId);
    const body = payment(receiptId);
    expect((await razor(0, body, false)).status).toBe(401);
    expect(await db.webhookEvent.count({ where: { externalId: receiptId } })).toBe(0);
    expect((await razor(0, payment(receiptId, undefined, returned!.id))).json.error.code).toBe("WEBHOOK_RESOURCE_MISMATCH");
    const raced = await Promise.all([razor(0, body), razor(1, body)]);
    expect(raced.map(item => item.status).sort(), JSON.stringify(raced)).toEqual([200, 202]);
    expect(raced.find(item => item.status === 200)?.json.data).toEqual({ duplicate: true });
    expect((await razor(0, payment(receiptId, "updated synthetic details"))).json.error.code).toBe("WEBHOOK_EVENT_CONFLICT");
    expect((await razor(1, body)).status).toBe(200);
    expect(await db.webhookEvent.findUnique({ where: { provider_externalId: { provider: "razorpay", externalId: receiptId } } })).toMatchObject({
      signatureValid: true, status: "PROCESSED", payloadHash: providerBodyDigest(Buffer.from(body)), safePayload: { type: "payment.captured", orderId: pending!.id },
    });
    expect(await db.payment.findUnique({ where: { id: firstPayment.id } })).toMatchObject({ status: "CAPTURED", gatewayTransactionId: providerPayment, verifiedAt: expect.any(Date) });
    expect(await db.paymentTransaction.count({ where: { paymentId: firstPayment.id } })).toBe(1);
    expect(await db.inventory.findUnique({ where: { variantId } })).toMatchObject({ onHand: 4, reserved: 0 });

    const nextReceipt = `razorpay-late-${tag}`;
    receiptIds.add(nextReceipt);
    const late = await razor(1, payment(nextReceipt, undefined, pending!.id, `other-payment-${tag}`));
    expect(late.json.error.code).toBe("WEBHOOK_PAYMENT_CONFLICT");
    expect(await db.webhookEvent.count({ where: { externalId: nextReceipt } })).toBe(0);

    const fail = JSON.stringify({ type: "REFUND_STATUS_WEBHOOK", data: { refund: { refund_id: refundRef, order_id: secondPayment.externalId,
      refund_status: "FAILED", refund_amount: 25 } } });
    const success = JSON.stringify({ type: "REFUND_STATUS_WEBHOOK", data: { refund: { refund_id: refundRef, order_id: secondPayment.externalId,
      refund_status: "SUCCESS", refund_amount: 25 } } });
    receiptIds.add(cashfreeRefundReceipt(Buffer.from(fail), refundRef, "FAILED").eventId);
    receiptIds.add(cashfreeRefundReceipt(Buffer.from(success), refundRef, "SUCCESS").eventId);
    expect((await cashfree(0, fail)).status).toBe(200);
    expect(await db.refund.findUnique({ where: { id: refund.id } })).toMatchObject({ status: "FAILED" });
    expect((await cashfree(1, success)).status).toBe(200);
    expect((await cashfree(0, success, String(Date.now() + 7))).status).toBe(200);
    expect(await db.refund.findUnique({ where: { id: refund.id } })).toMatchObject({ status: "SUCCEEDED" });
    expect(await db.webhookEvent.count({ where: { provider: "cashfree", externalId: { in: [...receiptIds] } } })).toBe(2);

    const tracking = JSON.stringify({ awb, shipment_status_id: 7, current_timestamp: new Date().toISOString() });
    const semantic = readShiprocketTracking(Buffer.from(tracking))!;
    const trackingId = `tracking:${semantic.eventId}`;
    receiptIds.add(trackingId);
    const delivery = (worker: number, message: string) => post(worker, "/webhooks/delivery", message, { "x-api-key": deliverySecret });
    const updates = await Promise.all([delivery(0, tracking), delivery(1, tracking)]);
    expect(updates.map(item => item.status), JSON.stringify(updates)).toEqual([200, 200]);
    expect(await db.trackingEvent.count({ where: { shipmentId: shipment.id } })).toBe(1);
    expect(await db.webhookEvent.count({ where: { provider: "shiprocket", externalId: trackingId } })).toBe(1);
    expect(await db.order.findUnique({ where: { id: shipped!.id } })).toMatchObject({ status: "DELIVERED" });
    expect(forbiddenProvider).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
    await Promise.all(listeners.map(item => new Promise<void>(resolve => item.close(() => resolve()))));
    await db.webhookEvent.deleteMany({ where: { externalId: { in: [...receiptIds] } } });
    await db.trackingEvent.deleteMany({ where: { shipment: { orderId: { in: orderIds } } } });
    await db.shipment.deleteMany({ where: { orderId: { in: orderIds } } });
    await db.refund.deleteMany({ where: { payment: { orderId: { in: orderIds } } } });
    await db.paymentTransaction.deleteMany({ where: { payment: { orderId: { in: orderIds } } } });
    await db.payment.deleteMany({ where: { orderId: { in: orderIds } } });
    await db.inventoryMovement.deleteMany({ where: { inventory: { variantId } } });
    await db.order.deleteMany({ where: { id: { in: orderIds } } });
    await db.product.deleteMany({ where: { id: productId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.$disconnect();
  }
}, 45_000);
