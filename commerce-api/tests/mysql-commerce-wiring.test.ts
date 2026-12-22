import { eraseLocalPassword } from "../src/local-password.js";
import { orderConfirmationId } from "../src/order-confirmation.js";
import crypto from "node:crypto";
import type { Server } from "node:http";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { manualReimbursementSource, noReimbursementCompletionSource } from "../src/manual-reimbursements.js";
import { PrismaPersistence } from "../src/persistence.js";
import { processNotificationBatch } from "../src/notification-worker.js";
import { SecretVault, signAccessToken } from "../src/security.js";
import { defaultStorefrontConfig } from "../src/storefront-config.js";

const fixtureAuth = vi.hoisted(() => {
  const previous = process.env.STORE_ADMIN_EMAIL;
  const email = `wiring-admin-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`;
  process.env.STORE_ADMIN_EMAIL = email;
  return { previous, email };
});
afterAll(() => { if (fixtureAuth.previous === undefined) delete process.env.STORE_ADMIN_EMAIL; else process.env.STORE_ADMIN_EMAIL = fixtureAuth.previous; });

describe.skipIf(process.env.RUN_DB_TESTS !== "1")("persisted customer and admin wiring across instances", () => {
  let persistence: PrismaPersistence;
  let ownerId: string, otherId: string, adminId: string, roleId: string, productId: string, variantId: string, host: string, email: string;
  let first: ReturnType<typeof caller>, second: ReturnType<typeof caller>;
  const inbox: Array<{ subject: string; html: string; text: string; to: string | string[] }> = [];
  let rejectNext = false;
  const mailTransport: typeof fetch = async (url, init) => {
    if (String(url) !== "https://api.resend.com/emails") throw new Error("Unexpected provider");
    if (rejectNext) { rejectNext = false; return new Response(null, { status: 503 }); }
    inbox.push(JSON.parse(String(init?.body)));
    return Response.json({ id: "mail-" + inbox.length });
  };
  const servers: Server[] = [];
  const config: AppConfig = {
    NODE_ENV: "test", PORT: 4020, DATABASE_URL: process.env.DATABASE_URL || "mysql://unused", USE_DATABASE: true,
    JWT_SECRET: "test-database-wiring-access-secret-at-least-32-characters", JWT_REFRESH_SECRET: "test-database-wiring-refresh-secret-at-least-32-characters",
    INTEGRATION_ENCRYPTION_KEY: "test-database-wiring-encryption-secret-at-least-32-characters", CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "",
    UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
  };
  function caller(base: string) {
    return async (path: string, method = "GET", body?: unknown, actor: "admin" | "owner" | "other" | null = "admin", key = crypto.randomUUID(), headers: Record<string, string> = {}) => {
      const id = actor === "admin" ? adminId : actor === "owner" ? ownerId : otherId;
      const token = actor ? signAccessToken({ sub: id, role: actor === "admin" ? "ADMIN" : "CUSTOMER", permissions: actor === "admin" ? ["*"] : [] }, config.JWT_SECRET) : "";
      const response = await fetch(base + path, { method, headers: { "content-type": "application/json", origin: `https://${host}`, "idempotency-key": key, ...(actor ? { authorization: `Bearer ${token}` } : {}), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const text = await response.text(); return { status: response.status, body: response.headers.get("content-type")?.includes("application/json") ? JSON.parse(text) as any : undefined, text };
    };
  }
  beforeEach(async (context) => {
    persistence = new PrismaPersistence();
    ownerId = crypto.randomUUID(); otherId = crypto.randomUUID(); adminId = crypto.randomUUID(); productId = crypto.randomUUID(); variantId = crypto.randomUUID();
    host = `wiring-${ownerId}.example.test`; email = `buyer-${ownerId}@example.com`;
    config.CORS_ORIGINS = `https://${host},http://localhost:5190`;
    config.LOCAL_PASSWORD_AUTH = "true";
    const adminEmail = fixtureAuth.email;
    await persistence.db.user.createMany({ data: [{ id: ownerId, email, name: "DB wiring buyer" }, { id: otherId, email: `other-${otherId}@example.com`, name: "Other DB buyer" }, { id: adminId, email: adminEmail, name: "DB wiring admin", role: "ADMIN" }] });
    const permission = await persistence.db.permission.upsert({ where: { key: "*" }, update: {}, create: { key: "*" } });
    const role = await persistence.db.role.create({ data: { name: `WIRING-${adminId}`, permissions: { create: { permissionId: permission.id } }, assignments: { create: { userId: adminId } } } }); roleId = role.id;
    const template = (await persistence.readAdminProducts())[0]!;
    await persistence.saveProduct({ ...template, id: productId, slug: `wiring-${productId}`, name: "Database wiring kurta", status: "ACTIVE", taxRate: 5, media: [],
      variants: [{ ...template.variants[0]!, id: variantId, sku: `WIRE-${variantId}`, price: 100, mrp: 100, stock: 50, reserved: 0 }] });
    await persistence.saveSetting(`storefront:${host}`, { ...defaultStorefrontConfig, primaryDomain: host, manualDeliveryEnabled: true, deliveryCharge: 59, freeShippingThreshold: 100000 });
    const callers = await Promise.all([1, 2].map(async () => {
      const { app } = await createApp({ config, persistence, ...(context.task.name.startsWith("claims guest checkout") && { providerRequest: mailTransport }) });
      const server = app.listen(0); servers.push(server); await new Promise<void>(resolve => server.once("listening", resolve));
      return caller(`http://127.0.0.1:${(server.address() as { port: number }).port}`);
    }));
    [first, second] = callers as [ReturnType<typeof caller>, ReturnType<typeof caller>];
  });
  afterEach(async () => {
    await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))));
    if (!persistence) return;
    const orders = await persistence.db.order.findMany({ where: { userId: ownerId }, select: { id: true } }), ids = orders.map(order => order.id);
    await persistence.db.auditLog.deleteMany({ where: { userId: { in: [adminId, ownerId, otherId] } } });
    await persistence.db.returnItem.deleteMany({ where: { returnRequest: { orderId: { in: ids } } } });
    await persistence.db.returnRequest.deleteMany({ where: { orderId: { in: ids } } });
    await persistence.db.trackingEvent.deleteMany({ where: { shipment: { orderId: { in: ids } } } });
    await persistence.db.shipment.deleteMany({ where: { orderId: { in: ids } } });
    await persistence.db.order.deleteMany({ where: { id: { in: ids } } });
    await persistence.db.inventoryMovement.deleteMany({ where: { inventory: { variantId } } });
    await persistence.db.product.deleteMany({ where: { id: productId } });
    await persistence.db.coupon.deleteMany({ where: { code: `W-${ownerId.replaceAll("-", "")}` } });
    await persistence.db.setting.deleteMany({ where: { key: `storefront:${host}` } });
    await persistence.db.userRoleAssignment.deleteMany({ where: { userId: adminId } });
    if (roleId) { await persistence.db.rolePermission.deleteMany({ where: { roleId } }); await persistence.db.role.deleteMany({ where: { id: roleId } }); }
    await persistence.db.user.deleteMany({ where: { id: { in: [ownerId, otherId, adminId] } } });
    await persistence.disconnect(); vi.unstubAllEnvs();
  });
  async function order(status: "DELIVERED" | "CONFIRMED" | "PACKED" = "DELIVERED", quantity = 2, small = false) {
    const subtotal = small ? 0.15 : 100 * quantity, tax = small ? 0 : 5 * quantity, shipping = small ? 1 : 20, discount = small ? 0.01 : 10 * quantity;
    return persistence.db.order.create({ data: { number: `WIRE-${crypto.randomUUID()}`, userId: ownerId, status, subtotal, tax, shipping, discount, total: Math.round((subtotal + tax + shipping - discount) * 100) / 100,
      idempotencyKey: `wiring-${crypto.randomUUID()}`, addressSnapshot: { shipping: { line1: "Synthetic fulfilment lane", city: "Hyderabad", state: "Telangana", country: "IN", postalCode: "500081" },
        contact: { name: "DB wiring buyer", email, phone: "+919876543210" }, paymentMethod: "cod",
        shippingSelection: { provider: "manual", service: "MANUAL", label: "Standard delivery", etaDays: 5, chargedAmount: shipping, quotedAmount: shipping, currency: "INR", quotedAt: new Date().toISOString() } },
      items: { create: { variantId, name: "Database wiring kurta", sku: `WIRE-${variantId}`, quantity, unitPrice: small ? 0.05 : 100, tax, attributes: {} } },
      history: { create: { toStatus: status, source: "TEST_FIXTURE" } } } });
  }
  async function receive(orderId: string, quantity = 1) {
    const created = await first("/api/v1/account/returns", "POST", { orderId, reason: "The selected garment arrived with a defect", items: [{ variantId, quantity }] }, "owner");
    expect(created.status).toBe(201); const id = created.body.data.id as string;
    expect((await second(`/api/v1/admin/returns/${id}`, "PATCH", { status: "APPROVED" })).status).toBe(200);
    expect((await first(`/api/v1/admin/returns/${id}`, "PATCH", { status: "RECEIVED" })).status).toBe(200);
    return id;
  }

  it("claims guest checkout orders by email, then resets the password and retires the original session", async () => {
    const db = persistence.db;
    const address = `guest-${ownerId}@example.com`;
    inbox.length = 0;
    const vault = new SecretVault(config.INTEGRATION_ENCRYPTION_KEY);
    const delivery = vi.spyOn(db.integrationConfig, "findFirst").mockResolvedValue({
      id: "test-email", kind: "EMAIL", provider: "resend", environment: "TEST", enabled: true, priority: 1,
      publicConfig: { fromEmail: "orders@example.com", fromName: "pikaanghana" },
      encryptedCredentials: Buffer.from(vault.encrypt({ apiKey: "fixture" }), "base64"), updatedAt: new Date(),
    });
    const auth = (action: string, data: object) => second(`/api/v1/auth/email/${action}`, "POST",
      { email: address, ...data }, null, undefined, { origin: "http://localhost:5190" });
    const orders = (token: string) => first("/api/v1/account/orders", "GET", undefined, null, undefined,
      { authorization: `Bearer ${token}` });
    async function requestCode(purpose: "LOGIN" | "RESET") {
      const result = await auth("request", { purpose });
      expect(result.status, result.body.error?.message).toBe(202);
      const message = inbox.at(-1)!;
      expect(message.to).toEqual([address]);
      expect(message.subject).toContain(purpose === "LOGIN" ? "sign-in" : "password");
      const code = message.text.match(/\b[0-9]{6}\b/)?.[0];
      expect(message.html).toContain("pikaanghana");
      expect(message.html).toContain(code!);
      expect(code).toMatch(/^\d{6}$/);
      return code;
    }
    try {
      const ids: string[] = [];
      for (const email of [address.toUpperCase(), address]) {
        const response = await first("/api/v1/checkout", "POST", {
          acceptedTerms: "2026-12-07", lines: [{ variantId, quantity: 1 }], postalCode: "500081",
          paymentProvider: "cod", contact: { name: "Guest buyer", email, phone: "9876543210" },
          shippingAddress: { line1: "Fixture lane", city: "Hyderabad", state: "Telangana", country: "IN" },
        }, null);
        expect(response.status, response.body.error?.message).toBe(201);
        ids.push(response.body.data.order.id);
      }
      const users = await db.user.findMany({ where: { email: address } });
      expect(users).toHaveLength(1);
      expect(users[0]).toMatchObject({ role: "CUSTOMER", email: address, verifiedAt: null });
      expect(await db.order.count({ where: { id: { in: ids }, userId: null } })).toBe(2);
      const onlyIds = ids.map(orderConfirmationId);
      await db.notification.updateMany({ where: { id: { in: onlyIds } }, data: { nextAttemptAt: new Date(0) } });
      const batch = await processNotificationBatch({ db, config, request: mailTransport, onlyIds });
      expect(batch.sent).toBe(2);
      expect(inbox).toHaveLength(2);
      for (const message of inbox) {
        expect(message.html).toContain("Database wiring kurta");
        expect(message.text).toContain("pikaanghana");
      }
      rejectNext = true;
      expect((await auth("request", { purpose: "LOGIN" })).status).toBe(503);
      const login = await auth("verify", { purpose: "LOGIN", code: await requestCode("LOGIN") });
      expect(login.status, login.body.error?.message).toBe(200);
      expect(login.body.data.user.id).toBe(users[0]!.id);
      const token = login.body.data.accessToken;
      const claimed = await orders(token);
      expect(claimed.status).toBe(200);
      expect(claimed.body.data.map((o: { id: string }) => o.id).sort()).toEqual(ids.sort());
      const password = "Local sample wardrobe 497";
      const reset = await auth("verify", { purpose: "RESET", password, code: await requestCode("RESET") });
      expect(reset.body.data).toEqual({ recovered: true });
      expect((await orders(token)).status).toBe(401);
      const fresh = await auth("login", { password });
      expect(fresh.status, fresh.body.error?.message).toBe(200);
      expect(fresh.body.data.user.id).toBe(users[0]!.id);
      expect((await orders(fresh.body.data.accessToken)).body.data).toHaveLength(2);
    } finally {
      delivery.mockRestore();
      const placed = await db.order.findMany({ where: { items: { some: { variantId } } }, select: { id: true, idempotencyKey: true } });
      await db.notification.deleteMany({ where: { id: { in: placed.map(o => orderConfirmationId(o.id)) } } });
      await db.setting.deleteMany({ where: { key: { in: placed.map(o => "checkout-lock:" + o.idempotencyKey.split(".")[0]) } } });
      await db.order.deleteMany({ where: { id: { in: placed.map(o => o.id) } } });
      const user = await db.user.findUnique({ where: { email: address } });
      if (user) {
        await db.$transaction(tx => eraseLocalPassword(tx, user));
        await db.auditLog.deleteMany({ where: { userId: user.id } });
        await db.user.delete({ where: { id: user.id } });
      }
    }
  }, 30_000);

  it("links customer payment or delivery questions to owned orders and keeps escalation reasons private", async () => {
    const created = await order("CONFIRMED");
    const path = "/api/v1/account/support";
    const details = { category: "PAYMENT", orderId: created.id, subject: "Synthetic payment question", message: "Please review the synthetic payment fixture." };
    expect((await first(path, "POST", details, "other")).status).toBe(404);
    expect((await first(path, "POST", { ...details, orderId: undefined }, "owner")).body.error.code).toBe("SUPPORT_ORDER_REQUIRED");
    const ticket = await first(path, "POST", details, "owner");
    expect(ticket.status).toBe(201);
    expect(ticket.body.data).toMatchObject({ category: "PAYMENT", orderId: created.id });
    const escalation = `/api/v1/admin/support/${ticket.body.data.id}/escalate`, reason = "PRIVATE test escalation reasoning";
    expect((await first(escalation, "POST", { message: reason }, "owner")).status).toBe(403);
    expect((await second(escalation, "POST", { message: reason })).body.data).toMatchObject({ orderNumber: created.number, priority: "HIGH", escalatedAt: expect.any(String) });
    expect((await first(escalation, "POST", { message: reason })).status).toBe(409);
    const ownerTickets = await first(path, "GET", undefined, "owner");
    expect(ownerTickets.body.data[0]).toMatchObject({ category: "PAYMENT", priority: "HIGH", escalatedAt: expect.any(String) });
    expect(ownerTickets.text).not.toContain(reason);
    expect((await first(path, "GET", undefined, "other")).body.data).toEqual([]);
    await persistence.db.supportTicket.deleteMany({ where: { userId: ownerId } });
  });

  it("snapshots online return days, ignores rejection as a delivery event, and permits an audited staff review", async () => {
    await persistence.saveSetting(`storefront:${host}`, { ...defaultStorefrontConfig, primaryDomain: host, manualDeliveryEnabled: true, returnRequestWindowDays: 5 });
    const placed = await first("/api/v1/checkout", "POST", {
      acceptedTerms: "2026-12-07", lines: [{ variantId, quantity: 1 }], postalCode: "500081", paymentProvider: "cod", contact: { name: "Fixture buyer", email, phone: "9876543210" },
      shippingAddress: { line1: "Fixture lane", city: "Hyderabad", state: "Telangana", country: "IN" },
    }, "owner");
    expect(placed.status).toBe(201);
    const id = placed.body.data.order.id as string;
    expect((await persistence.db.order.findUniqueOrThrow({ where: { id } })).addressSnapshot).toMatchObject({ returnRequestWindowDays: 5 });
    await persistence.saveSetting(`storefront:${host}`, { ...defaultStorefrontConfig, primaryDomain: host, manualDeliveryEnabled: true, returnRequestWindowDays: 0 });
    await persistence.db.order.update({ where: { id }, data: { status: "DELIVERED", history: { create: [
      { fromStatus: "SHIPPED", toStatus: "DELIVERED", source: "TEST", createdAt: new Date(Date.now() - 10 * 86_400_000) },
      { fromStatus: "RETURN_REQUESTED", toStatus: "DELIVERED", source: "ADMIN" },
    ] } } });
    const orders = await first("/api/v1/account/orders", "GET", undefined, "owner");
    expect(orders.body.data.find((order: { id: string }) => order.id === id)?.returnEligibility).toMatchObject({ eligible: false, needsReview: true, throughDate: expect.any(String) });
    const requested = { orderId: id, reason: "Product arrived damaged despite the later issue report", items: [{ variantId, quantity: 1 }] };
    expect((await second("/api/v1/account/returns", "POST", requested, "owner")).body.error.code).toBe("RETURN_DEADLINE_REVIEW_REQUIRED");
    const staff = { orderId: id, reasonCode: "DAMAGED", details: requested.reason, items: requested.items };
    expect((await first("/api/v1/admin/returns", "POST", staff)).body.error.code).toBe("RETURN_DEADLINE_REVIEW_REQUIRED");
    const review = await second("/api/v1/admin/returns", "POST", { ...staff, deadlineReviewReason: "The reported damage was verified by support." });
    expect(review.status).toBe(201);
    const audit = await persistence.db.auditLog.findFirstOrThrow({ where: { resourceId: review.body.data.id, action: "return.requested" } });
    expect(audit.after).toMatchObject({ deadlineOverride: true });
  });

  it("tracks a replacement from request to receipt, one dispatch and delivery with a recorded price difference", async () => {
    const original = await order("DELIVERED", 2);
    const replacement = await persistence.db.productVariant.create({ data: {
      productId, sku: `REPLACEMENT-${original.id}`, title: "Replacement size", price: 125, mrp: 125, weightGrams: 100, attributes: { Size: "L" }, inventory: { create: { onHand: 3 } },
    } });
    try {
      const optionsPath = `/api/v1/account/orders/${original.id}/exchange-options`;
      expect((await first(optionsPath, "GET", undefined, "other")).status).toBe(404);
      expect((await first(optionsPath, "GET", undefined, "owner")).body.data).toContainEqual(expect.objectContaining({ id: replacement.id, available: 3, returnVariantIds: [variantId] }));
      const requestedBody = {
        orderId: original.id, reason: "The garment arrived damaged; requesting the equivalent replacement", items: [{ variantId, quantity: 1 }], replacementVariantId: replacement.id,
      };
      const key = crypto.randomUUID();
      const requested = await first("/api/v1/account/returns", "POST", requestedBody, "owner", key);
      expect(requested.status).toBe(201);
      expect(requested.body.data.exchange).toMatchObject({ status: "REQUESTED", quantity: 1, sku: replacement.sku });
      const rid = requested.body.data.id as string;
      const replayed = await second("/api/v1/account/returns", "POST", requestedBody, "owner", key);
      expect(replayed.status).toBe(200);
      expect(replayed.body.data.id).toBe(rid);
      const path = `/api/v1/admin/returns/${rid}`;
      expect((await first(`${path}/exchange/dispatch`, "POST", { courier: "Test Carrier", confirmedDifferenceMinor: 0 })).status).toBe(409);
      const approved = await second(path, "PATCH", { status: "APPROVED", replacementShippingCostMinor: 3800 });
      expect(approved.status).toBe(200);
      expect(approved.body.data.exchange).toMatchObject({ status: "APPROVED", originalValueMinor: 9500, replacementValueMinor: 13125, differenceMinor: 3625, shippingCostMinor: 3800 });
      expect((await persistence.db.inventory.findUniqueOrThrow({ where: { variantId: replacement.id } })).reserved).toBe(1);
      expect((await first(path, "PATCH", { status: "RECEIVED" })).body.data.exchange.status).toBe("RECEIVED");
      expect((await first(`${path}/reimbursements`, "POST", { amount: 10, reference: "Fixture reference", reason: "Not an exchange action", confirmedReimbursed: true })).body.error.code).toBe("EXCHANGE_WORKFLOW_REQUIRED");
      const dispatch = { courier: "Test Courier", trackingNumber: "REPLACEMENT-515", confirmedDifferenceMinor: 3625, externalReference: "external-test-capture" };
      expect((await first(`${path}/exchange/dispatch`, "POST", { ...dispatch, externalReference: undefined })).body.error.code).toBe("EXCHANGE_DIFFERENCE_UNCONFIRMED");
      const results = await Promise.all([first(`${path}/exchange/dispatch`, "POST", dispatch), second(`${path}/exchange/dispatch`, "POST", dispatch)]);
      expect(results.map(response => response.status)).toEqual([200, 200]);
      expect(results[0]!.body.data).toMatchObject({ status: "COMPLETED", exchange: { status: "DISPATCHED", externalReference: dispatch.externalReference } });
      expect(await persistence.db.inventory.findUniqueOrThrow({ where: { variantId: replacement.id } })).toMatchObject({ onHand: 2, reserved: 0 });
      expect((await second(`${path}/exchange/delivered`, "POST")).body.data.exchange.status).toBe("DELIVERED");
      const history = await first("/api/v1/account/returns", "GET", undefined, "owner");
      expect(history.body.data[0].exchange).toMatchObject({ status: "DELIVERED", trackingNumber: dispatch.trackingNumber });
      expect(history.text).not.toContain(dispatch.externalReference);
      expect(await persistence.db.refund.count({ where: { returnRequestId: rid } })).toBe(0);
    } finally {
      await persistence.db.inventoryMovement.deleteMany({ where: { inventory: { variantId: replacement.id } } });
      await persistence.db.productVariant.delete({ where: { id: replacement.id } });
    }
  });

  it("releases a reserved replacement once and permits an alternative return resolution", async () => {
    const original = await order("DELIVERED", 1);
    const created = await first("/api/v1/account/returns", "POST", { orderId: original.id,
      reason: "Defective garment needs the same size replacement", items: [{ variantId, quantity: 1 }], replacementVariantId: variantId,
    }, "owner");
    expect(created.status).toBe(201);
    const path = `/api/v1/admin/returns/${created.body.data.id}`;
    const before = await persistence.db.inventory.findUniqueOrThrow({ where: { variantId } });
    const approved = await first(path, "PATCH", { status: "APPROVED", replacementShippingCostMinor: 0 });
    expect(approved.body.data.exchange.differenceMinor).toBe(0);
    expect((await persistence.db.inventory.findUniqueOrThrow({ where: { variantId } })).reserved).toBe(before.reserved + 1);
    const release = { reason: "The customer opted for a return refund instead." };
    const outcomes = await Promise.all([first(`${path}/exchange/release`, "POST", release), second(`${path}/exchange/release`, "POST", release)]);
    expect(outcomes.map(result => result.status)).toEqual([200, 200]);
    expect(outcomes[0]!.body.data.exchange.status).toBe("CANCELLED");
    expect((await persistence.db.inventory.findUniqueOrThrow({ where: { variantId } })).reserved).toBe(before.reserved);
    expect(await persistence.db.inventoryMovement.count({ where: { referenceId: created.body.data.id, reason: "EXCHANGE_RESERVATION_RELEASED" } })).toBe(1);
    const received = await second(path, "PATCH", { status: "RECEIVED" });
    expect(received.body.data).toMatchObject({ status: "RECEIVED", manualReimbursement: { available: true } });
    expect((await first(`${path}/exchange/dispatch`, "POST", { courier: "Test Courier", confirmedDifferenceMinor: 0 })).status).toBe(409);
  });

  it("locks exact parcel allocations, checks delivery across all parcels and retains existing inventory movements", async () => {
    const placed = await order("PACKED", 3);
    await persistence.db.order.update({ where: { id: placed.id }, data: { number: `PG-${placed.id.slice(0, 16)}` } });
    const item = await persistence.db.orderItem.findFirstOrThrow({ where: { orderId: placed.id } });
    const initial = await persistence.db.inventory.findUniqueOrThrow({ where: { variantId } });
    const path = `/api/v1/admin/orders/${placed.id}/parcels`;
    const firstParcel = { courier: "Test Courier", awb: `AWB-${placed.id}`, items: [{ orderItemId: item.id, quantity: 2 }] };
    const track = (contact = email) => first("/api/v1/orders/track", "POST", { orderNumber: `PG-${placed.id.slice(0, 16)}`, contact }, null);
    expect((await first(path, "POST", firstParcel, "owner")).status).toBe(403);
    expect((await first(path, "POST", { ...firstParcel, items: [{ orderItemId: crypto.randomUUID(), quantity: 1 }] })).body.error.code).toBe("PARCEL_QUANTITY_UNAVAILABLE");
    const sameKey = crypto.randomUUID();
    const dispatch = await Promise.all([first(path, "POST", firstParcel, "admin", sameKey), second(path, "POST", firstParcel, "admin", sameKey)]);
    expect(dispatch.map(response => response.status).sort()).toEqual([200, 201]);
    const parcelId = dispatch[0]!.body.data.shipmentId;
    expect(dispatch[1]!.body.data.shipmentId).toBe(parcelId);
    const shippingLabelPath = `/api/v1/admin/orders/${placed.id}/shipping/${parcelId}/label`;
    expect((await first(shippingLabelPath, "GET", undefined, "owner")).status).toBe(403);
    const shippingLabel = await first(shippingLabelPath);
    expect(shippingLabel.status).toBe(200);
    expect(shippingLabel.text).toMatch(/^%PDF/);
    const audit = await persistence.db.auditLog.findMany({ where: { resource: "shipment", resourceId: parcelId, action: "commerce.document_downloaded" },
      select: { userId: true, after: true } });
    expect(audit).toEqual([{ userId: adminId, after: { document: "shipping_label" } }]);
    expect(dispatch[0]!.body.data.order).toMatchObject({ status: "PACKED", shipping: { fulfillment: { total: 3, dispatched: 2, delivered: 0 } } });
    expect((await first(path, "POST", { ...firstParcel, courier: "Changed" }, "admin", sameKey)).body.error.code).toBe("IDEMPOTENCY_CONFLICT");
    expect((await second(path, "POST", { ...firstParcel, awb: undefined })).body.error.code).toBe("PARCEL_QUANTITY_UNAVAILABLE");
    expect((await first(`/api/v1/admin/orders/${placed.id}/shipment`, "POST", { courier: "Blocked whole shipment" })).body.error.code).toBe("PARCEL_FULFILLMENT_REQUIRED");
    await expect(persistence.resolveShipmentWebhook("manual", firstParcel.awb)).rejects.toMatchObject({ code: "SHIPMENT_NOT_FOUND" });

    expect((await first(`${path}/${parcelId}/status`, "PATCH", { status: "DELIVERED" })).body.data.status).toBe("PACKED");
    expect(await persistence.db.orderHistory.count({ where: { orderId: placed.id, toStatus: "DELIVERED" } })).toBe(0);
    expect((await track()).body.data).toMatchObject({ status: "PACKED", fulfillment: { total: 3, dispatched: 2, delivered: 2 }, parcels: [{ status: "DELIVERED" }] });
    expect((await track()).body.data.parcels[0]).toMatchObject({ awb: firstParcel.awb, courier: firstParcel.courier });
    expect((await track("unrelated@example.com")).status).toBe(404);
    const ownedTracking = (await first("/api/v1/account/orders", "GET", undefined, "owner")).body.data.find((entry: { id: string }) => entry.id === placed.id);
    expect(ownedTracking.parcels).toMatchObject([{ status: "DELIVERED", awb: firstParcel.awb, items: [{ name: item.name, quantity: 2 }] }]);

    const lastParcel = { courier: "Test Courier", items: [{ orderItemId: item.id, quantity: 1 }] };
    const contested = await Promise.all([first(path, "POST", lastParcel), second(path, "POST", lastParcel)]);
    expect(contested.map(response => response.status).sort()).toEqual([201, 409]);
    const created = contested.find(response => response.status === 201)!;
    expect(created.body.data.order).toMatchObject({ status: "SHIPPED", shipping: { fulfillment: { total: 3, dispatched: 3, delivered: 2 } } });
    expect((await first(`/api/v1/admin/orders/${placed.id}/status`, "PATCH", { status: "DELIVERED" })).body.error.code).toBe("PARCEL_FULFILLMENT_REQUIRED");
    const statusPath = `${path}/${created.body.data.shipmentId}/status`;
    expect((await second(statusPath, "PATCH", { status: "OUT_FOR_DELIVERY" })).body.data.status).toBe("SHIPPED");
    const deliveries = await Promise.all([first(statusPath, "PATCH", { status: "DELIVERED" }), second(statusPath, "PATCH", { status: "DELIVERED" })]);
    expect(deliveries.map(response => response.status)).toEqual([200, 200]);
    expect(deliveries[0]!.body.data).toMatchObject({ status: "DELIVERED", shipping: { fulfillment: { total: 3, dispatched: 3, delivered: 3 } } });
    const deliveredHistory = await persistence.db.orderHistory.findMany({ where: { orderId: placed.id, toStatus: "DELIVERED" } });
    expect(deliveredHistory).toMatchObject([{ source: "SPLIT_FULFILLMENT", fromStatus: "SHIPPED", metadata: { deliveredAt: expect.any(String) } }]);
    expect(await persistence.db.shipmentItem.count({ where: { orderItemId: item.id } })).toBe(2);
    expect(await persistence.db.inventory.findUniqueOrThrow({ where: { variantId } })).toEqual(initial);
  });

  it("lets admins request a return for purchased units, sharing the customer quantity lock and retrying safely", async () => {
    const original = await order();
    const lookup = `/api/v1/admin/returns/order-lookup?number=${encodeURIComponent(`#${original.number.toLowerCase()}`)}`;
    expect((await first(lookup, "GET", undefined, "other")).status).toBe(403);
    const found = await second(lookup);
    expect(found.body.data).toMatchObject({ order: { id: original.id, guest: false }, eligibility: { eligible: true, remainingItems: [{ variantId, quantity: 2 }] } });
    expect(found.body.data.order).not.toHaveProperty("customer");
    const path = "/api/v1/admin/returns", key = crypto.randomUUID();
    const input = { orderId: original.id, reasonCode: "DAMAGED", details: "Customer reported a damaged seam", items: [{ variantId, quantity: 1 }] };
    expect((await first(path, "POST", input, "owner", key)).status).toBe(403);
    expect((await first(path, "POST", { ...input, items: [{ variantId, quantity: 3 }] })).status).toBe(422);
    const results = await Promise.all([first(path, "POST", input, "admin", key), second(path, "POST", input, "admin", key)]);
    expect(results.map(result => result.status).sort()).toEqual([200, 201]);
    const requestId = results[0]!.body.data.id;
    expect(results[1]!.body.data.id).toBe(requestId);
    expect(results[0]!.body.data).toMatchObject({ status: "REQUESTED", reason: "Item arrived damaged: Customer reported a damaged seam", items: [{ quantity: 1 }] });
    expect((await first(path, "POST", { ...input, details: "The details were changed after submission" }, "admin", key)).body.error.code).toBe("IDEMPOTENCY_CONFLICT");
    expect((await first("/api/v1/account/returns", "POST", { orderId: original.id, reason: "Trying to duplicate the staff request" }, "owner")).body.error.code).toBe("RETURN_ALREADY_EXISTS");
    expect((await first("/api/v1/account/returns", "GET", undefined, "owner")).body.data).toContainEqual(expect.objectContaining({ id: requestId }));
    expect((await first("/api/v1/account/returns", "GET", undefined, "other")).body.data).toEqual([]);
    expect(await persistence.db.auditLog.count({ where: { userId: adminId, action: "return.requested", resourceId: requestId } })).toBe(1);
    expect(await persistence.db.orderHistory.findFirst({ where: { orderId: original.id, source: "ADMIN" } })).toMatchObject({ actorId: adminId, metadata: { reasonCode: "DAMAGED", returnRequestId: requestId } });
    expect((await second(`${path}/${requestId}`, "PATCH", { status: "RECEIVED" })).status).toBe(409);
    expect((await second(`${path}/${requestId}`, "PATCH", { status: "APPROVED" })).status).toBe(200);
    expect((await second(`${path}/${requestId}`, "PATCH", { status: "RECEIVED" })).status).toBe(200);
  });

  it("permits a guest return with retained contact and blocks a redacted order", async () => {
    const guest = await order();
    try {
      await persistence.db.order.update({ where: { id: guest.id }, data: { userId: null } });
      const input = { orderId: guest.id, reasonCode: "WRONG_ITEM", details: "Customer received a different colour", items: [{ variantId, quantity: 1 }] };
      expect((await first(`/api/v1/admin/returns/order-lookup?number=${guest.number}`)).body.data.order.guest).toBe(true);
      expect((await second("/api/v1/admin/returns", "POST", input)).status).toBe(201);
      expect(await persistence.db.returnRequest.findFirst({ where: { orderId: guest.id } })).toMatchObject({ userId: null });
      await persistence.db.order.update({ where: { id: guest.id }, data: { addressSnapshot: { redacted: true } } });
      expect((await first(`/api/v1/admin/returns/order-lookup?number=${guest.number}`)).body.error.code).toBe("RETURN_ORDER_IDENTITY_UNAVAILABLE");
      expect((await second("/api/v1/admin/returns", "POST", input)).body.error.code).toBe("RETURN_ORDER_IDENTITY_UNAVAILABLE");
    } finally {
      await persistence.db.order.update({ where: { id: guest.id }, data: { userId: ownerId } });
    }
  });

  it("persists the full customer return reason accepted by the storefront", async () => {
    const original = await order();
    const reason = "The customer found a defect in the garment on arrival. ".repeat(12).trim();
    const result = await first("/api/v1/account/returns", "POST", { orderId: original.id, reason, items: [{ variantId, quantity: 1 }] }, "owner");
    expect(result.status).toBe(201);
    expect(result.body.data.reason).toBe(reason);
    expect(await persistence.db.returnRequest.findUnique({ where: { id: result.body.data.id } })).toMatchObject({ reason });
  });

  it("groups durable return requests by current status and India request date", async () => {
    const original = await order();
    await persistence.db.returnRequest.createMany({ data: [
      { orderId: original.id, userId: ownerId, status: "APPROVED", reason: "PRIVATE-RETURN-REASON", createdAt: new Date("2046-01-01T18:30:00.000Z") },
      { orderId: original.id, userId: ownerId, status: "REFUNDED", reason: "PRIVATE-RETURN-REASON", createdAt: new Date("2046-01-02T18:29:59.999Z") },
      { orderId: original.id, userId: ownerId, status: "APPROVED", reason: "PRIVATE-RETURN-REASON", createdAt: new Date("2046-01-02T18:30:00.000Z") },
    ] });
    const dates = "from=2046-01-02&to=2046-01-02";
    const report = await second(`/api/v1/admin/returns/report?${dates}`);
    expect(report.body.data).toMatchObject({ total: 2, states: expect.arrayContaining([
      expect.objectContaining({ state: "APPROVED", count: 1 }), expect.objectContaining({ state: "REFUNDED", count: 1 }),
    ]) });
    expect(report.text).not.toContain(original.number);
    expect(report.text).not.toContain("PRIVATE-RETURN-REASON");
    const csv = await first(`/api/v1/admin/returns/report/export?${dates}&status=APPROVED`);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain("2046-01-02,2046-01-02,Approved,1");
    expect(await persistence.db.auditLog.findFirst({ where: { userId: adminId, action: "returns.report_exported" }, select: { after: true } })).toEqual({ after: { from: "2046-01-02", to: "2046-01-02", status: "APPROVED", count: 1 } });
  });

  it("keeps create-only coupons atomic, uses fresh discount rules and reflects changed delivery charges", async () => {
    expect((await first("/api/v1/storefront/config")).body.data.deliveryCharge).toBe(59);
    const code = `W-${ownerId.replaceAll("-", "")}`, body = { code, type: "PERCENTAGE", value: 20, minimumSpend: 0, startsAt: new Date(Date.now() - 60000).toISOString(), endsAt: new Date(Date.now() + 60000).toISOString(), enabled: true, perUserLimit: 5 };
    const results = await Promise.all([first("/api/v1/admin/coupons", "PUT", body, "admin", crypto.randomUUID(), { "If-None-Match": "*" }), second("/api/v1/admin/coupons", "PUT", { ...body, value: 80 }, "admin", crypto.randomUUID(), { "If-None-Match": "*" })]);
    expect(results.map(result => result.status).sort()).toEqual([200, 409]);
    expect(results.find(result => result.status === 409)!.body.error.code).toBe("COUPON_EXISTS");
    expect((await second("/api/v1/admin/coupons", "PUT", { ...body, value: 25 })).status).toBe(200);
    const input = { lines: [{ variantId, quantity: 1 }], postalCode: "500081", paymentProvider: "cod", couponCode: code };
    expect((await first("/api/v1/checkout/quote", "POST", input, null)).body.data).toMatchObject({ couponDiscount: 25, shipping: 59, total: 139 });
    await persistence.saveSetting(`storefront:${host}`, { ...defaultStorefrontConfig, primaryDomain: host, manualDeliveryEnabled: true, deliveryCharge: 79, freeShippingThreshold: 100000 });
    expect((await second("/api/v1/checkout/quote", "POST", input, null)).body.data).toMatchObject({ couponDiscount: 25, shipping: 79, total: 159 });
    await first(`/api/v1/admin/coupons/${code}`, "DELETE");
    expect((await second("/api/v1/checkout/quote", "POST", input, null)).status).toBe(422);
  });

  it("exports only matching order totals, removes contact data and records the authorized download", async () => {
    const included = await order("PACKED", 1);
    const excluded = await order("DELIVERED", 1);
    const from = "2030-01-02";
    await persistence.db.order.updateMany({ where: { id: { in: [included.id, excluded.id] } }, data: { createdAt: new Date("2030-01-01T18:30:00.000Z") } });
    const path = `/api/v1/admin/orders/export?status=PACKED&from=${from}&to=${from}`;
    expect((await first(path, "GET", undefined, "owner")).status).toBe(403);
    const response = await first(path);
    expect(response.status).toBe(200);
    expect(response.text).toContain(included.number);
    expect(response.text).not.toContain(excluded.number);
    expect(response.text).not.toContain(email);
    expect(await persistence.db.auditLog.count({ where: { userId: adminId, action: "orders.csv_exported" } })).toBe(1);
  });

  it("keeps order notes private, rejects stale concurrent edits and restores archived orders", async () => {
    const created = await order("DELIVERED", 1);
    const active = await order("CONFIRMED", 1);
    const publicNumber = `WIRE-${created.number.slice(-32)}`;
    await persistence.db.order.update({ where: { id: created.id }, data: { number: publicNumber } });
    const workspace = `/api/v1/admin/orders/${created.id}/workspace`;
    const archive = `/api/v1/admin/orders/${created.id}/archive`;
    const tag = `tag-${created.id}`;
    const details = { tags: [tag.toUpperCase(), tag], internalNote: "Private warehouse note", customerNote: "Your parcel was delivered to reception.", fields: [{ label: "Bin", value: "Shelf 12" }] };
    expect((await first(workspace, "PUT", { revision: 0, details }, "owner")).status).toBe(403);
    const saved = await first(workspace, "PUT", { revision: 0, details });
    expect(saved.body.data).toMatchObject({ revision: 1, archivedAt: null, details: { ...details, tags: [tag] } });
    expect((await second(`/api/v1/admin/orders/${created.id}`)).body.data.workspace).toEqual(saved.body.data);
    expect((await second(workspace, "PUT", { revision: 0, details: { ...details, internalNote: "Stale edit" } })).body.error.code).toBe("ORDER_WORKSPACE_CHANGED");
    const owned = (await first("/api/v1/account/orders", "GET", undefined, "owner"));
    expect(owned.body.data.find((record: { id: string }) => record.id === created.id)).toMatchObject({ customerNote: details.customerNote });
    expect(owned.text).not.toContain(details.internalNote);
    expect(owned.text).not.toContain("Shelf 12");
    expect((await first("/api/v1/account/orders", "GET", undefined, "other")).text).not.toContain(details.customerNote);
    const exportResult = await first("/api/v1/account/data-export", "GET", undefined, "owner");
    expect(exportResult.text).toContain(details.customerNote);
    expect(exportResult.text).not.toContain(details.internalNote);
    const tracking = await first("/api/v1/orders/track", "POST", { orderNumber: publicNumber, contact: email }, null);
    expect(tracking.status).toBe(200);
    expect(tracking.text).not.toContain(details.customerNote);
    expect((await second(`/api/v1/admin/orders/${active.id}/archive`, "PATCH", { revision: 0, archived: true })).body.error.code).toBe("ORDER_ARCHIVE_UNAVAILABLE");
    const archived = await second(archive, "PATCH", { revision: 1, archived: true });
    expect(archived.body.data).toMatchObject({ revision: 2, archivedAt: expect.any(String) });
    await persistence.db.order.update({ where: { id: created.id }, data: { createdAt: new Date("2030-01-01T18:30:00.000Z") } });
    const filter = `tag=${encodeURIComponent(tag.toUpperCase())}`;
    expect((await first(`/api/v1/admin/orders?archive=active&${filter}`)).body.data.items).toEqual([]);
    expect((await first(`/api/v1/admin/orders?archive=archived&${filter}&sort=oldest&from=2030-01-02&to=2030-01-02`)).body.data.items.map((item: { id: string }) => item.id)).toEqual([created.id]);
    expect((await first(`/api/v1/admin/orders?archive=archived&${filter}&to=2030-01-01`)).body.data.items).toEqual([]);
    expect((await first("/api/v1/account/orders", "GET", undefined, "owner")).text).toContain(publicNumber);
    expect((await first(archive, "PATCH", { revision: 2, archived: false })).body.data).toMatchObject({ revision: 3, archivedAt: null });
    const logs = await persistence.db.auditLog.findMany({ where: { userId: adminId, resourceId: created.id } });
    expect(logs.map(log => log.action).sort()).toEqual(["data.access.order", "order.archived", "order.unarchived", "order.workspace_updated"]);
    expect(JSON.stringify(logs)).not.toContain(details.internalNote);
    try {
      await persistence.deleteCustomerAccount(ownerId);
      expect((await first(`/api/v1/admin/orders/${created.id}`)).body.data.workspace).toMatchObject({ revision: 4, details: { tags: [], customerNote: "", internalNote: "", fields: [] } });
      expect((await first(workspace, "PUT", { revision: 4, details: { ...details, customerNote: "" } })).body.error.code).toBe("ORDER_DETAILS_REDACTED");
    } finally {
      await persistence.db.order.deleteMany({ where: { id: { in: [created.id, active.id] } } });
      await persistence.db.auditLog.deleteMany({ where: { resource: "user", resourceId: ownerId } });
    }
  });

  it("refreshes admin actions and serializes simultaneous cancellation so stock is restored once", async () => {
    const created = await order("CONFIRMED", 1);
    const inventory = await persistence.db.inventory.update({ where: { variantId }, data: { onHand: 49 } });
    await persistence.db.inventoryMovement.create({ data: { inventoryId: inventory.id, quantity: -1, reason: "ORDER_COMMITTED", referenceId: created.id } });
    const results = await Promise.all([first(`/api/v1/admin/orders/${created.id}/status`, "PATCH", { status: "CANCELLED" }), second(`/api/v1/admin/orders/${created.id}/status`, "PATCH", { status: "CANCELLED" })]);
    expect(results.map(result => result.status)).toEqual([200, 200]);
    expect((await persistence.db.inventory.findUniqueOrThrow({ where: { variantId } })).onHand).toBe(50);
    expect(await persistence.db.inventoryMovement.count({ where: { referenceId: created.id, reason: "ORDER_CANCELLED_RESTOCK" } })).toBe(1);
    expect(await persistence.db.orderHistory.count({ where: { orderId: created.id, toStatus: "CANCELLED" } })).toBe(1);
    const packed = await order("PACKED", 1);
    expect((await second(`/api/v1/admin/orders/${packed.id}/shipment`, "POST", { courier: "Local fixture courier", awb: `WIRE-${crypto.randomUUID()}` })).status).toBe(201);
    expect((await first(`/api/v1/admin/orders/${packed.id}`)).body.data).toMatchObject({ status: "SHIPPED", totals: { shipping: 20 }, shipping: { shipment: { courier: "Local fixture courier" } } });
  });

  it("allows only the buyer to cancel a confirmed COD order and releases inventory once across workers", async () => {
    const input = { lines: [{ variantId, quantity: 1 }], postalCode: "500081", paymentProvider: "cod", shippingService: "MANUAL", acceptedTerms: "2026-12-07",
      contact: { name: "DB wiring buyer", email, phone: "9876543210" }, shippingAddress: { line1: "Fixture Street", city: "Hyderabad", state: "Telangana", country: "IN" } };
    const placed = await first("/api/v1/checkout", "POST", input, "owner");
    expect(placed.status).toBe(201);
    const id = placed.body.data.order.id as string;
    const path = `/api/v1/account/orders/${id}/cancel`;
    const before = await persistence.db.inventory.findUniqueOrThrow({ where: { variantId } });
    expect((await first("/api/v1/account/orders", "GET", undefined, "owner")).body.data.find((item: { id: string }) => item.id === id)?.canCancel).toBe(true);
    expect((await first(path, "POST", undefined, "other")).status).toBe(404);
    expect((await first(path, "POST", undefined, "admin")).status).toBe(403);
    const results = await Promise.all([first(path, "POST", undefined, "owner"), second(path, "POST", undefined, "owner")]);
    expect(results.map(result => result.status)).toEqual([200, 200]);
    expect(await persistence.db.orderHistory.count({ where: { orderId: id, toStatus: "CANCELLED", source: "CUSTOMER_CANCELLATION" } })).toBe(1);
    expect(await persistence.db.inventoryMovement.count({ where: { referenceId: id, reason: { in: ["ORDER_RESERVATION_RELEASED", "ORDER_CANCELLED_RESTOCK"] } } })).toBe(1);
    const after = await persistence.db.inventory.findUniqueOrThrow({ where: { variantId } });
    expect(after.onHand - after.reserved).toBe(before.onHand - before.reserved + 1);
    const packed = await order("PACKED", 1);
    expect((await first(`/api/v1/account/orders/${packed.id}/cancel`, "POST", undefined, "owner")).body.error.code).toBe("ORDER_NOT_CANCELLABLE");
    const online = await order("CONFIRMED", 1);
    await persistence.db.order.update({ where: { id: online.id }, data: { addressSnapshot: { paymentMethod: "cashfree" } } });
    expect((await first(`/api/v1/account/orders/${online.id}/cancel`, "POST", undefined, "owner")).body.error.code).toBe("ORDER_NOT_CANCELLABLE");
  });

  it("records same-key reimbursement once across workers, guards ownership and permits remaining units after completion", async () => {
    const created = await order(), id = await receive(created.id), path = `/api/v1/admin/returns/${id}/reimbursements`, key = crypto.randomUUID();
    const input = { amount: 95, reference: "PRIVATE-BANK-REFERENCE", reason: "PRIVATE-ADMIN-NOTE", confirmedReimbursed: true };
    expect((await first(path, "POST", { ...input, amount: 1e-10 })).status).toBe(400);
    await expect(persistence.recordManualReimbursement(id, { ...input, confirmedReimbursed: true, amount: 1e-10 }, crypto.randomUUID(), adminId)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(await persistence.db.orderHistory.count({ where: { orderId: created.id, source: manualReimbursementSource } })).toBe(0);
    expect(await persistence.db.auditLog.count({ where: { resourceId: id, action: "return.manual_reimbursement_recorded" } })).toBe(0);
    expect((await persistence.readCustomerOrders(ownerId)).find(item => item.id === created.id)!.invoiceSnapshot!.manualReimbursement).toBeUndefined();
    const results = await Promise.all([first(path, "POST", input, "admin", key), second(path, "POST", input, "admin", key)]);
    expect(results.map(result => result.status).sort()).toEqual([200, 201]);
    expect(await persistence.db.orderHistory.count({ where: { orderId: created.id, source: manualReimbursementSource } })).toBe(1);
    expect(await persistence.db.payment.count({ where: { orderId: created.id } })).toBe(0);
    const queued = await persistence.db.notification.findMany({ where: { userId: ownerId }, orderBy: { template: "asc" } });
    expect(queued.map(item => item.template)).toEqual(["refund.succeeded", "return.approved", "return.received", "return.requested"]);
    expect(queued.every(item => item.destination === email && item.status === "QUEUED")).toBe(true);
    expect(JSON.stringify(queued)).not.toMatch(/PRIVATE-BANK|PRIVATE-ADMIN/);
    expect((await second(path, "POST", { ...input, amount: 94 }, "admin", key)).body.error.code).toBe("IDEMPOTENCY_CONFLICT");
    expect((await first(path, "POST", input, "owner")).status).toBe(403);
    expect((await first("/api/v1/account/returns", "GET", undefined, "other")).body.data).toEqual([]);
    for (const response of [await second("/api/v1/account/returns", "GET", undefined, "owner"), await first("/api/v1/account/orders", "GET", undefined, "owner"), await second("/api/v1/orders/track", "POST", { orderNumber: created.number, contact: email }, null)])
      expect(response.text).not.toMatch(/PRIVATE-BANK|PRIVATE-ADMIN|operationKey|bodyHash|recordedBy/);
    expect((await first(`/api/v1/orders/${created.id}/invoice`, "GET", undefined, "admin")).status).toBe(200);
    expect((await second(`/api/v1/orders/${created.id}/invoice`, "GET", undefined, "owner")).status).toBe(200);
    expect((await first(`/api/v1/orders/${created.id}/invoice`, "GET", undefined, "other")).status).toBe(404);
    expect((await first(`/api/v1/admin/orders/${created.id}/packing-slip`)).status).toBe(200);
    const downloads = await persistence.db.auditLog.findMany({ where: { resourceId: created.id, action: "commerce.document_downloaded" },
      select: { userId: true, after: true } });
    expect(downloads).toHaveLength(3);
    expect(downloads).toEqual(expect.arrayContaining([
      { userId: adminId, after: { document: "invoice" } }, { userId: ownerId, after: { document: "invoice" } },
      { userId: adminId, after: { document: "packing_slip" } },
    ]));
    const ownerOrders = await second("/api/v1/account/orders", "GET", undefined, "owner");
    expect(ownerOrders.body.data.find((item: { id: string }) => item.id === created.id)).toMatchObject({ returnEligibility: { eligible: true, remainingItems: [{ variantId, quantity: 1 }] }, manualReimbursement: { amount: 95 } });
    const nextId = await receive(created.id);
    expect((await second(`/api/v1/admin/returns/${nextId}/reimbursements`, "POST", { ...input, reference: "PRIVATE-SECOND-REFERENCE" })).status).toBe(201);
    expect((await persistence.db.order.findUniqueOrThrow({ where: { id: created.id } })).status).toBe("RETURNED");
    expect((await persistence.readCustomerOrders(ownerId)).find(item => item.id === created.id)!.invoiceSnapshot!.manualReimbursement!.amount).toBe(190);
    expect((await persistence.readReturnSelectionsForOrders([created.id], ownerId)).every(item => item.status === "REFUNDED")).toBe(true);
  });

  it("keeps raw order updates from creating or deciding a return without its request", async () => {
    const created = await order();
    const path = `/api/v1/admin/orders/${created.id}/status`;
    expect((await first(path, "PATCH", { status: "RETURN_REQUESTED" })).body.error.code).toBe("RETURN_WORKFLOW_REQUIRED");
    expect(await persistence.db.returnRequest.count({ where: { orderId: created.id } })).toBe(0);
    const request = await first("/api/v1/account/returns", "POST", { orderId: created.id, reason: "The selected garment arrived with a defect" }, "owner");
    expect(request.status).toBe(201);
    expect((await second(path, "PATCH", { status: "RETURN_APPROVED" })).body.error.code).toBe("RETURN_WORKFLOW_REQUIRED");
    expect((await second(path, "PATCH", { status: "DELIVERED" })).body.error.code).toBe("RETURN_WORKFLOW_REQUIRED");
    expect((await persistence.db.returnRequest.findUniqueOrThrow({ where: { id: request.body.data.id } })).status).toBe("REQUESTED");
  });

  it("settles a confirmed refund on a worker that never cached the order", async () => {
    const created = await order("CONFIRMED", 1);
    const secret = "cashfree-fixture-secret";
    vi.stubEnv("CASHFREE_CLIENT_SECRET", secret);
    const externalOrderId = `pay-${created.id}`;
    const payment = await persistence.db.payment.create({ data: {
      orderId: created.id, provider: "cashfree", externalId: externalOrderId, status: "CAPTURED",
      amount: created.total, currency: "INR", idempotencyKey: `fixture:${created.id}`,
    } });
    const refund = await persistence.db.refund.create({ data: {
      paymentId: payment.id, amount: 10, status: "PENDING", idempotencyKey: `refund:${created.id}`,
    } });
    const reference = `provider-${refund.id}`;
    try {
      await persistence.recordRefundSubmission(refund.id, reference, "PENDING");
      const timestamp = String(Date.now());
      const payload = { type: "REFUND_STATUS_WEBHOOK", data: { refund: { refund_id: reference, order_id: externalOrderId, refund_status: "SUCCESS", refund_amount: 10 } } };
      const headers = {
        "x-webhook-timestamp": timestamp,
        "x-webhook-signature": crypto.createHmac("sha256", secret).update(timestamp).update(JSON.stringify(payload)).digest("base64"),
      };
      expect((await second("/webhooks/cashfree", "POST", payload, null, undefined, headers)).status).toBe(200);
      expect((await first("/webhooks/cashfree", "POST", payload, null, undefined, headers)).status).toBe(200);
      expect(await persistence.recordRefundSubmission(refund.id, reference, "PENDING")).toBe("SUCCEEDED");
      const messages = await persistence.db.notification.findMany({ where: { userId: ownerId }, orderBy: { template: "asc" } });
      expect(messages.map(entry => entry.template)).toEqual(["refund.pending", "refund.succeeded"]);
    } finally {
      await persistence.db.refund.delete({ where: { id: refund.id } });
      await persistence.db.payment.delete({ where: { id: payment.id } });
    }
  });

  it("rejects concurrent over-recording and allocates split-return rounding without using delivery money", async () => {
    const created = await order(), id = await receive(created.id), path = `/api/v1/admin/returns/${id}/reimbursements`;
    const record = (reference: string) => ({ amount: 60, reference, reason: "Previously completed external reimbursement", confirmedReimbursed: true });
    const competing = await Promise.all([first(path, "POST", record("REFERENCE-ONE")), second(path, "POST", record("REFERENCE-TWO"))]);
    expect(competing.map(result => result.status).sort()).toEqual([201, 422]);
    expect((await persistence.getManualReimbursementDetail(id)).recordedAmount).toBe(60);
    const split = await order("DELIVERED", 3, true);
    for (const amount of [0.05, 0.05, 0.04]) {
      const returnId = await receive(split.id);
      expect((await persistence.getManualReimbursementDetail(returnId)).remainingAmount).toBe(amount);
      expect((await second(`/api/v1/admin/returns/${returnId}/reimbursements`, "POST", { ...record(crypto.randomUUID()), amount })).status).toBe(201);
    }
    const durable = await persistence.readCustomerOrders(ownerId);
    expect(durable.find(item => item.id === split.id)!.invoiceSnapshot!.manualReimbursement!.amount).toBe(0.14);
    expect((await persistence.db.order.findUniqueOrThrow({ where: { id: split.id } })).shipping.toNumber()).toBe(1);
  });

  it("atomically completes zero-due returns without payment or money ledger and retains remaining-unit eligibility", async () => {
    const created = await order();
    await persistence.db.order.update({ where: { id: created.id }, data: { tax: 0, discount: 200, total: 20 } });
    await persistence.db.orderItem.updateMany({ where: { orderId: created.id }, data: { tax: 0 } });
    const id = await receive(created.id), path = `/api/v1/admin/returns/${id}/complete-without-reimbursement`, key = crypto.randomUUID();
    const input = { reason: "PRIVATE-NO-REIMBURSEMENT-COMPLETION", confirmedNoReimbursementDue: true };
    const results = await Promise.all([first(path, "POST", input, "admin", key), second(path, "POST", input, "admin", key)]);
    expect(results.map(result => result.status).sort()).toEqual([200, 201]);
    expect((await second(path, "POST", { ...input, reason: "Different completion reason" }, "admin", key)).status).toBe(409);
    expect((await first(path, "POST", input, "owner")).status).toBe(403);
    expect(await persistence.db.payment.count({ where: { orderId: created.id } })).toBe(0);
    expect(await persistence.db.orderHistory.count({ where: { orderId: created.id, source: manualReimbursementSource } })).toBe(0);
    expect(await persistence.db.orderHistory.count({ where: { orderId: created.id, source: noReimbursementCompletionSource } })).toBe(1);
    expect((await persistence.readCustomerOrders(ownerId)).find(item => item.id === created.id)!.invoiceSnapshot!.manualReimbursement).toBeUndefined();
    const ownerView = await second("/api/v1/account/returns", "GET", undefined, "owner");
    expect(ownerView.body.data[0]).toMatchObject({ status: "COMPLETED", reimbursement: null }); expect(ownerView.text).not.toContain(input.reason);
    const summary = await first("/api/v1/account/orders", "GET", undefined, "owner");
    expect(summary.body.data[0].returnEligibility).toMatchObject({ eligible: true, remainingItems: [{ variantId, quantity: 1 }] });
    const nextId = await receive(created.id);
    expect((await second(`/api/v1/admin/returns/${nextId}/complete-without-reimbursement`, "POST", input)).status).toBe(201);
    expect((await first("/api/v1/account/orders", "GET", undefined, "owner")).body.data[0].returnEligibility).toMatchObject({ eligible: false, remainingItems: [] });
  });
});
