import crypto from "node:crypto";
import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { AppError } from "../src/errors.js";
import type { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";
import { CommerceStore, seedStore, type StoredOrder } from "../src/store.js";
import { defaultPromotionConfig } from "../src/promotions.js";
import { memoryAdminOrderViews } from "../src/admin-order-views.js";

const config: AppConfig = {
  NODE_ENV: "test", PORT: 4020, DATABASE_URL: "mysql://unused",
  JWT_SECRET: "test-wiring-access-secret-at-least-32-characters",
  JWT_REFRESH_SECRET: "test-wiring-refresh-secret-at-least-32-characters",
  INTEGRATION_ENCRYPTION_KEY: "test-wiring-encryption-key-at-least-32-characters",
  CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "", USE_DATABASE: false,
  UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
};
const servers: Server[] = [];
afterEach(async () => { await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve())))); });

async function fixture() {
  const database = new CommerceStore(); seedStore(database);
  const admin = database.createUser({ email: "pikaanghana.admin.fixture@gmail.com", name: "Wiring admin", role: "ADMIN", permissions: ["*"] });
  const customer = database.createUser({ email: "wiring-buyer@example.com", name: "Wiring buyer", role: "CUSTOMER", permissions: [] });
  const persistence = {
    connect: async () => {}, getSetting: vi.fn(async (_key: string): Promise<unknown> => null),
    hydrate: async (store: CommerceStore) => {
      for (const user of database.users.values()) store.users.set(user.id, structuredClone(user));
      for (const product of database.products.values()) store.products.set(product.id, structuredClone(product));
      for (const coupon of database.coupons.values()) store.coupons.set(coupon.code, structuredClone(coupon));
    },
    findAuthUser: async ({ id }: { id: string }) => database.users.get(id),
    getCustomerAccountState: async (id: string) => {
      const user = database.users.get(id);
      return { exists: !!user, customer: user?.role === "CUSTOMER", disabled: false, authVersion: 0, user: user ? { ...user, mobile: null, disabledAt: null, authVersion: 0 } : null };
    },
    refreshOrder: vi.fn(async (store: CommerceStore, id: string) => {
      const order = database.orders.get(id);
      if (!order) { store.orders.delete(id); return null; }
      const snapshot = structuredClone(order); snapshot.inventoryState = undefined;
      store.orders.set(id, snapshot); return snapshot;
    }),
    readAdminOrderView: async (id: string) => {
      const order = database.orders.get(id);
      return order && memoryAdminOrderViews(order);
    },
    readCustomerOrders: async (id: string) => structuredClone([...database.orders.values()].filter(order => order.userId === id)),
    readReturnSelectionsForOrders: async () => [],
    transitionOrder: vi.fn(async (id: string, from: string, to: string) => {
      const order = database.orders.get(id)!;
      if (order.status !== from) throw new AppError(409, "STALE_ORDER_STATE", "Reload this order");
      database.transitionOrder(id, to);
    }),
    saveShipment: vi.fn(async (id: string, provider: string, details: { shipmentId: string; courier?: string; awb?: string; trackingUrl?: string }) => {
      const createdAt = new Date();
      database.orders.get(id)!.shipment = { id: details.shipmentId, provider, externalId: details.shipmentId, courier: details.courier, awb: details.awb, trackingUrl: details.trackingUrl, status: "SHIPPED", createdAt: createdAt.toISOString(), events: [] };
      database.transitionOrder(id, "SHIPPED", undefined, "SHIPPING");
      return { duplicate: false };
    }),
    beginRefund: vi.fn(async (...args: Parameters<CommerceStore["beginRefund"]>) => database.beginRefund(...args)),
    completeRefund: vi.fn(async (id: string, externalId: string, actor?: string) => {
      const order = [...database.orders.values()].find(candidate => candidate.payment?.refunds?.some(refund => refund.id === id))!;
      database.completeRefund(order.id, id, externalId, actor);
    }),
    readProductsByVariantIds: async (ids: string[]) => structuredClone(database.listProducts().filter(product => product.variants.some(variant => ids.includes(variant.id)))),
    readExistingProductIds: async (ids: string[]) => ids.filter(id => database.products.has(id)),
    readCoupon: vi.fn(async (code: string) => structuredClone(database.coupons.get(code) || null)),
    readCoupons: vi.fn(async () => structuredClone([...database.coupons.values()])),
    saveCoupon: vi.fn(async (coupon: CommerceStore["coupons"] extends Map<string, infer T> ? T : never, createOnly = false) => {
      if (createOnly && database.coupons.has(coupon.code)) throw new AppError(409, "COUPON_EXISTS", "Coupon already exists");
      database.coupons.set(coupon.code, structuredClone(coupon));
    }),
    archiveCoupon: vi.fn(async (code: string) => { const coupon = database.coupons.get(code); if (coupon) coupon.enabled = false; }),
  };
  const stores: CommerceStore[] = [];
  const tokens = Object.fromEntries([admin, customer].map(user => [user.role, signAccessToken({ sub: user.id, role: user.role, permissions: user.permissions }, config.JWT_SECRET)]));
  const callers = await Promise.all([1, 2].map(async () => {
    const store = new CommerceStore(); stores.push(store);
    const { app } = await createApp({ config, store, persistence: persistence as unknown as PrismaPersistence });
    const server = app.listen(0); servers.push(server); await new Promise<void>(resolve => server.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    return async (path: string, method = "GET", body?: unknown, role: "ADMIN" | "CUSTOMER" | null = "ADMIN", headers: Record<string, string> = {}) => {
      const response = await fetch(base + path, { method, headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID(), ...(role ? { authorization: `Bearer ${tokens[role]}` } : {}), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      if (response.headers.get("content-type") === "application/pdf") {
        return { status: response.status, headers: response.headers, body: Buffer.from(await response.arrayBuffer()) as any };
      }
      return { status: response.status, headers: response.headers, body: await response.json() as any };
    };
  }));
  const order = (status = "CONFIRMED", paid = false) => database.createOrder({
    userId: customer.id, status,
    lines: [{ variantId: database.listProducts()[0]!.variants[0]!.id, name: "Wiring kurta", sku: "WIRE-1", quantity: 1, unitPrice: 100, tax: 5 }],
    subtotal: 100, tax: 5, shipping: 20, discount: 0, total: 125, idempotencyKey: `wiring-${crypto.randomUUID()}`,
    shippingSelection: { provider: "manual", service: "MANUAL", label: "Standard delivery", etaDays: 5, chargedAmount: 20, quotedAmount: 20, currency: "INR", quotedAt: new Date().toISOString() },
    ...(paid ? { payment: { provider: "development", externalId: crypto.randomUUID(), status: "CAPTURED", amount: 125, currency: "INR", refunds: [] } } : {}),
  });
  return { database, persistence, stores, first: callers[0]!, second: callers[1]!, order };
}

describe("admin and customer commerce wiring", () => {
  it("serves a private multipage packing slip from the durable order only to order readers", async () => {
    const { first, order, stores } = await fixture();
    const created = order("PROCESSING");
    created.lines = Array.from({ length: 80 }, (_, index) => ({ ...created.lines[0]!, name: `Kurta with additional sizing and packing details ${index + 1}`, sku: `SLIP-${index + 1}`, quantity: 2 }));
    created.invoiceSnapshot = {
      contact: { name: "Local buyer", email: "private@example.com" },
      shipping: { line1: "24 Packing Test Rd", city: "Hyderabad", state: "Telangana", postalCode: "500081", country: "IN" },
      billing: { line1: "25 Billing Test Rd" },
    };
    expect(stores[0]!.orders.has(created.id)).toBe(false);
    const path = `/api/v1/admin/orders/${created.id}/packing-slip`;
    expect((await first(path, "GET", undefined, null)).status).toBe(401);
    expect((await first(path, "GET", undefined, "CUSTOMER")).status).toBe(403);
    expect((await first(`/api/v1/admin/orders/${crypto.randomUUID()}/packing-slip`)).status).toBe(404);
    const slip = await first(path);
    expect(slip.status).toBe(200);
    expect(slip.headers.get("cache-control")).toBe("private, no-store");
    expect(slip.headers.get("content-disposition")).toContain(`packing-slip-${created.number}.pdf`);
    const pdf = slip.body.toString("latin1") as string;
    expect(pdf.startsWith("%PDF-")).toBe(true);
    expect(pdf.match(/\/Type \/Page\b/g)?.length).toBeGreaterThan(1);
  });

  it("loads an exact fresh admin order, rejects customer access and treats repeated status actions as no-ops", async () => {
    const { first, second, order, persistence, stores } = await fixture();
    const created = order(); expect(stores[0]!.orders.has(created.id)).toBe(false);
    expect((await first(`/api/v1/admin/orders/${created.id}`, "GET", undefined, null)).status).toBe(401);
    expect((await first(`/api/v1/admin/orders/${created.id}`, "GET", undefined, "CUSTOMER")).status).toBe(403);
    expect((await first(`/api/v1/admin/orders/${created.id}`)).body.data).toMatchObject({ id: created.id, status: "CONFIRMED" });
    expect((await second(`/api/v1/admin/orders/${created.id}/status`, "PATCH", { status: "PROCESSING" })).status).toBe(200);
    expect((await first(`/api/v1/admin/orders/${created.id}/status`, "PATCH", { status: "PROCESSING" })).status).toBe(200);
    expect(persistence.transitionOrder).toHaveBeenCalledOnce();
    expect((await second("/api/v1/account/orders", "GET", undefined, "CUSTOMER")).body.data[0].status).toBe("PROCESSING");
  });

  it("dispatches an order from its persisted packed state and returns the committed shipment", async () => {
    const { first, second, order, stores, persistence } = await fixture();
    const created = order("PACKED");
    stores[0]!.orders.set(created.id, { ...structuredClone(created), status: "PROCESSING" });
    const bypass = await first(`/api/v1/admin/orders/${created.id}/status`, "PATCH", { status: "SHIPPED" });
    expect(bypass.body.error.code).toBe("SHIPMENT_REQUIRED");
    const dispatched = await first(`/api/v1/admin/orders/${created.id}/shipment`, "POST", { courier: "Local courier", awb: "WIRE-123" });
    expect(dispatched.status).toBe(201);
    expect(dispatched.body.data.order).toMatchObject({ status: "SHIPPED", shipping: { shipment: { courier: "Local courier", awb: "WIRE-123" } } });
    const repeated = await second(`/api/v1/admin/orders/${created.id}/shipment`, "POST", { courier: "Other courier", awb: "WIRE-456" });
    expect(repeated.status).toBe(200);
    expect(repeated.body.data.shipment).toMatchObject({ courier: "Local courier", awb: "WIRE-123" });
    expect(persistence.saveShipment).toHaveBeenCalledOnce();
  });

  it("holds an unshipped paid order until it is fully refunded, then permits cancellation", async () => {
    const { first, order } = await fixture();
    const packed = order("PACKED", true);
    const cancel = () => first(`/api/v1/admin/orders/${packed.id}/status`, "PATCH", { status: "CANCELLED" });
    expect((await cancel()).body.error.code).toBe("REFUND_BEFORE_CANCELLATION");
    packed.payment!.status = "REFUNDED";
    const dispatch = await first(`/api/v1/admin/orders/${packed.id}/shipment`, "POST", { courier: "Local courier" });
    expect(dispatch.body.error.code).toBe("ORDER_PAYMENT_REFUNDED");
    expect((await cancel()).body.data.status).toBe("CANCELLED");
  });

  it("begins a refund for an order missing from the handling worker and returns the durable payment status", async () => {
    const { second, order } = await fixture();
    const created = order("PAID", true);
    const refunded = await second(`/api/v1/admin/orders/${created.id}/refunds`, "POST", { amount: 25, reason: "Product issue adjustment" });
    expect(refunded.status).toBe(201);
    expect(refunded.body.data.payment).toMatchObject({ status: "PARTIALLY_REFUNDED", refundedAmount: 25, refundableAmount: 100 });
  });

  it("uses the current persisted coupon in list, validation and checkout quotes across workers", async () => {
    const { database, first, second } = await fixture();
    const product = database.listProducts()[0]!, variant = product.variants[0]!;
    const coupon = { code: "FRESH20", type: "PERCENTAGE" as const, value: 20, minimumSpend: 0, startsAt: Date.now() - 60000, endsAt: Date.now() + 60000, enabled: true, perUserLimit: 5, used: 0 };
    database.coupons.set(coupon.code, coupon);
    expect((await first("/api/v1/admin/coupons")).body.data).toContainEqual(expect.objectContaining({ code: coupon.code }));
    const lines = [{ variantId: variant.id, quantity: 1 }];
    expect((await second("/api/v1/coupons/validate", "POST", { code: coupon.code, lines }, null)).status).toBe(200);
    const quote = await first("/api/v1/checkout/quote", "POST", { lines, postalCode: "500081", paymentProvider: "cod", couponCode: coupon.code }, null);
    expect(quote.body.data.couponDiscount).toBe(Math.round(variant.price * 20) / 100);
    coupon.enabled = false;
    expect((await second("/api/v1/coupons/validate", "POST", { code: coupon.code, lines }, null)).status).toBe(422);
  });

  it("does not publish a coupon pause when durable persistence rejects it", async () => {
    const { first, stores, persistence } = await fixture();
    persistence.archiveCoupon.mockRejectedValueOnce(new AppError(503, "DATABASE_UNAVAILABLE", "Try again"));
    expect((await first("/api/v1/admin/coupons/WELCOME10", "DELETE")).status).toBe(503);
    expect(stores[0]!.coupons.get("WELCOME10")!.enabled).toBe(true);
  });

  it("honors create-only writes and validates selected products against persistence instead of an old worker catalog", async () => {
    const { database, first, second } = await fixture();
    const product = structuredClone(database.listProducts()[0]!); product.id = crypto.randomUUID(); database.products.set(product.id, product);
    const body = { code: "UNIQUE20", type: "PERCENTAGE", value: 20, minimumSpend: 0, startsAt: new Date(Date.now() - 60000).toISOString(), endsAt: new Date(Date.now() + 60000).toISOString(), enabled: true, perUserLimit: 1, appliesTo: "SELECTED_PRODUCTS", productIds: [product.id] };
    expect((await first("/api/v1/admin/coupons", "PUT", body, "ADMIN", { "If-None-Match": "*" })).status).toBe(200);
    const duplicate = await second("/api/v1/admin/coupons", "PUT", { ...body, value: 80 }, "ADMIN", { "If-None-Match": "*" });
    expect(duplicate.status).toBe(409); expect(duplicate.body.error.code).toBe("COUPON_EXISTS");
    expect(database.coupons.get(body.code)!.value).toBe(20);
    expect((await second("/api/v1/admin/coupons", "PUT", { ...body, value: 15 })).status).toBe(200);
    expect(database.coupons.get(body.code)!.value).toBe(15);
  });

  it("removes unavailable coupon-backed public popups across workers while preserving plain promotions", async () => {
    const { database, first, second, persistence } = await fixture();
    const code = "PUBLIC20", now = Date.now();
    const coupon = { code, type: "PERCENTAGE" as const, value: 20, minimumSpend: 0, startsAt: now - 60000, endsAt: now + 60000, enabled: true, perUserLimit: 1, used: 0 };
    database.coupons.set(code, coupon);
    const popup = { id: crypto.randomUUID(), name: "Configured offer", enabled: true, startsAt: "", endsAt: "", audience: "ALL" as const, headline: "Collection offer", body: "An optional offer", couponCode: code, buttonLabel: "Shop", buttonUrl: "/shop", delaySeconds: 0, frequency: "DAILY" as const };
    const plain = { ...popup, id: crypto.randomUUID(), couponCode: "" };
    persistence.getSetting.mockImplementation(async key => key.startsWith("promotions:") ? { ...defaultPromotionConfig, popups: [popup, plain] } : null);
    expect((await first("/api/v1/storefront/promotions", "GET", undefined, null)).body.data.popups).toHaveLength(2);
    for (const change of [{ enabled: false }, { enabled: true, endsAt: now - 1 }, { endsAt: now + 60000, usageLimit: 1, used: 1 }]) {
      Object.assign(coupon, change);
      const visible = await second("/api/v1/storefront/promotions", "GET", undefined, null);
      expect(visible.body.data.popups.map((item: { id: string }) => item.id)).toEqual([plain.id]);
      expect(JSON.stringify(visible.body)).not.toMatch(/"usageLimit"|"used"|"perUserLimit"/);
    }
  });
});
