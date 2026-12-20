import crypto from "node:crypto";
import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { AppError } from "../src/errors.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";
import { CommerceStore, seedStore, type StoredOrder } from "../src/store.js";

const config: AppConfig = {
  NODE_ENV: "test", PORT: 4020, DATABASE_URL: "mysql://unused",
  JWT_SECRET: "test-access-secret-that-is-at-least-32-chars",
  JWT_REFRESH_SECRET: "test-refresh-secret-that-is-at-least-32-chars",
  INTEGRATION_ENCRYPTION_KEY: "test-encryption-key-that-is-at-least-32-chars",
  CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "", USE_DATABASE: false,
  UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
};
const servers: Server[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))));
});

async function workers() {
  const database = new CommerceStore(); seedStore(database);
  const customer = database.createUser({ name: "Cross worker buyer", email: "worker-buyer@example.com", role: "CUSTOMER", permissions: [] });
  const orders: StoredOrder[] = [];
  const cacheOrder = (store: CommerceStore, order: StoredOrder | undefined) => {
    if (!order) return null;
    const snapshot = structuredClone(order); snapshot.inventoryState = undefined;
    store.orders.set(snapshot.id, snapshot); return snapshot;
  };
  const persistence = {
    connect: async () => {}, getSetting: async () => null,
    hydrate: async (store: CommerceStore) => {
      for (const product of database.listProducts()) store.products.set(product.id, structuredClone(product));
      store.users.set(customer.id, { ...customer });
    },
    getCustomerAccountState: async () => ({ exists: true, customer: true, disabled: false, authVersion: 0, user: { ...customer, mobile: null, disabledAt: null, authVersion: 0 } }),
    readStorefrontProducts: vi.fn(async (ids?: string[]) => structuredClone(database.listProducts().filter(product => product.status === "ACTIVE" && (!ids || ids.includes(product.id))))),
    readStorefrontProduct: async (key: string) => structuredClone(database.listProducts().find(product => product.status === "ACTIVE" && (product.id === key || product.slug === key)) || null),
    readProductsByVariantIds: async (ids: string[]) => structuredClone(database.listProducts().filter(product => product.variants.some(variant => ids.includes(variant.id)))),
    readCartItems: async (key: string) => [...(database.carts.get(key) || new Map<string, number>())].map(([variantId, quantity]) => ({ variantId, quantity })),
    saveCartItem: async (key: string, variantId: string, quantity: number) => {
      const items = database.carts.get(key) || new Map<string, number>();
      if (quantity) items.set(variantId, quantity); else items.delete(variantId);
      database.carts.set(key, items);
    },
    readWishlistProductIds: async (id: string) => [...(database.wishlists.get(id) || new Set<string>())],
    saveWishlist: async (id: string, productId: string, saved: boolean) => {
      const items = database.wishlists.get(id) || new Set<string>();
      if (saved) items.add(productId); else items.delete(productId);
      database.wishlists.set(id, items);
    },
    saveOrderAndReservations: vi.fn(async (order: StoredOrder) => { orders.push(structuredClone(order)); }),
    findCheckoutOrderByKey: async (store: CommerceStore, prefix: string) => cacheOrder(store, orders.find(order => order.idempotencyKey.startsWith(`${prefix}.`))),
    refreshOrderByNumber: async (store: CommerceStore, number: string) => cacheOrder(store, orders.find(order => order.number === number)),
    refreshOrder: async (store: CommerceStore, id: string) => cacheOrder(store, orders.find(order => order.id === id)),
    readCustomerOrders: async (userId: string) => structuredClone(orders.filter(order => order.userId === userId)),
    readReturnSelectionsForOrders: async () => [],
    trackingDetails: async () => null,
    createPaymentAttempt: vi.fn(async (orderId: string, provider: string, externalId: string, amount: number) => {
      const order = orders.find(candidate => candidate.id === orderId)!;
      order.payment = { ...order.payment, provider, externalId, amount, status: "CREATED" };
    }),
  };
  const stores: CommerceStore[] = [];
  const requesters = await Promise.all([1, 2].map(async () => {
    const store = new CommerceStore(); stores.push(store);
    const { app } = await createApp({ config, store, persistence: persistence as unknown as PrismaPersistence });
    const server = app.listen(0); servers.push(server);
    await new Promise<void>(resolve => server.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const token = signAccessToken({ sub: customer.id, role: customer.role, permissions: [] }, config.JWT_SECRET);
    return async (path: string, method = "GET", body?: unknown, authenticated = false, headers: Record<string, string> = {}) => {
      const response = await fetch(base + path, {
        method, headers: { "content-type": "application/json", "x-cart-token": "0b4960e7-b92a-47bb-babe-61756b0fa05c", "idempotency-key": crypto.randomUUID(), ...(authenticated ? { authorization: `Bearer ${token}` } : {}), ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await response.text();
      return { status: response.status, text, headers: response.headers, body: response.headers.get("content-type")?.includes("application/json") ? JSON.parse(text) : undefined };
    };
  }));
  return { database, persistence, stores, orders, first: requesters[0]!, second: requesters[1]! };
}

describe("request-local durable storefront reads", () => {
  it("sees product edits and archives across warm catalog, search, recommendation and discovery readers", async () => {
    vi.stubEnv("APP_URL", "https://pikaanghana.com");
    const { database, first, second, stores, persistence } = await workers();
    const product = database.listProducts()[0]!;
    product.name = "Fresh Linen Tunic"; product.slug = "fresh-linen-tunic";
    product.specifications = { "Catalog purpose": "Retail" };
    product.media = [{ id: crypto.randomUUID(), url: "https://images.example.com/tunic.jpg", alt: product.name, type: "IMAGE", position: 0 }];
    product.variants[0]!.price = 1200;
    expect((await first("/api/v1/products")).body.data).toContainEqual(expect.objectContaining({ id: product.id, name: product.name }));
    expect((await second(`/api/v1/products/${product.slug}`)).body.data.variants[0].price).toBe(1200);
    expect((await first("/api/v1/search/suggestions?q=Fresh")).body.data[0].id).toBe(product.id);
    expect((await second("/api/v1/storefront/recommendations", "POST", { viewedProductIds: [], cartProductIds: [], categories: [], limit: 8 })).body.data).toContainEqual(expect.objectContaining({ product: expect.objectContaining({ id: product.id, taxRate: product.taxRate }) }));
    expect((await first("/sitemap.xml")).text).toContain(product.slug);
    expect((await second("/merchant-feed.xml")).text).toContain(product.name);
    expect(stores[0]!.products.get(product.id)!.name).not.toBe(product.name);
    product.status = "ARCHIVED";
    expect((await second(`/api/v1/products/${product.id}`)).status).toBe(404);
    expect((await first("/api/v1/search/suggestions?q=Fresh")).body.data).toEqual([]);
    expect((await first("/sitemap.xml")).text).not.toContain(product.slug);
    persistence.readStorefrontProducts.mockRejectedValueOnce(new AppError(503, "DATABASE_UNAVAILABLE", "Try again later"));
    expect((await second("/api/v1/products")).status).toBe(503);
  });

  it("shares committed cart and wishlist additions and removals between warm workers", async () => {
    const { database, first, second } = await workers();
    const product = database.listProducts()[0]!, variantId = product.variants[0]!.id;
    expect((await first("/api/v1/cart/items", "PUT", { variantId, quantity: 2 })).status).toBe(200);
    expect((await second("/api/v1/cart")).body.data).toEqual([expect.objectContaining({ variantId, quantity: 2 })]);
    await second("/api/v1/cart/items", "PUT", { variantId, quantity: 0 });
    expect((await first("/api/v1/cart")).body.data).toEqual([]);
    await first(`/api/v1/wishlist/${product.id}`, "PUT", undefined, true);
    expect((await second("/api/v1/wishlist", "GET", undefined, true)).body.data[0].id).toBe(product.id);
    await second(`/api/v1/wishlist/${product.id}`, "DELETE", undefined, true);
    expect((await first("/api/v1/wishlist", "GET", undefined, true)).body.data).toEqual([]);
    expect((await first(`/api/v1/wishlist/${product.slug}`, "PUT", undefined, true)).status).toBe(404);
  });

  it("quotes and checks out newly published variants without overwriting warm worker catalogs or reusing order numbers", async () => {
    const { database, first, second, stores, orders } = await workers();
    const product = structuredClone(database.listProducts()[0]!);
    product.id = crypto.randomUUID(); product.slug = `new-${product.id}`;
    product.variants = [{ ...product.variants[0]!, id: crypto.randomUUID(), price: 1000, stock: 5 }];
    database.products.set(product.id, product);
    const variantId = product.variants[0]!.id;
    const input = { lines: [{ variantId, quantity: 1 }], postalCode: "500081", paymentProvider: "cod" };
    const quote = await first("/api/v1/checkout/quote", "POST", input);
    expect(quote.status).toBe(200); expect(quote.body.data.subtotal).toBe(1000);
    expect(quote.body.data).not.toHaveProperty("inventory");
    const checkout = { acceptedTerms: "2026-12-07", ...input, expectedTotal: quote.body.data.total, contact: { name: "Test Buyer", email: "local-buyer@example.com", phone: "9876543210" }, shippingAddress: { line1: "10 Test Street", city: "Hyderabad", state: "Telangana", country: "IN" } };
    const accepted = await Promise.all([first("/api/v1/checkout", "POST", checkout), second("/api/v1/checkout", "POST", checkout)]);
    expect(accepted.map(result => result.status)).toEqual([201, 201]);
    expect(new Set(orders.map(order => order.number)).size).toBe(2);
    expect(stores.every(store => !store.products.has(product.id))).toBe(true);
  });

  it("finds a new order on another worker for secure payment retry, contact tracking, account history and private invoice", async () => {
    const { database, first, second, stores, persistence } = await workers();
    const variantId = database.listProducts()[0]!.variants[0]!.id;
    const checkout = { acceptedTerms: "2026-12-07", lines: [{ variantId, quantity: 1 }], postalCode: "500081", paymentProvider: "development", contact: { name: "Test Buyer", email: "worker-buyer@example.com", phone: "9876543210" }, shippingAddress: { line1: "10 Test Street", city: "Hyderabad", state: "Telangana", country: "IN" } };
    const created = await first("/api/v1/checkout", "POST", checkout, true);
    expect(created.status).toBe(201);
    const { order, paymentAttemptToken } = created.body.data;
    expect(stores[1]!.orders.has(order.id)).toBe(false);
    const payment = { orderNumber: order.number, provider: "development", attemptToken: paymentAttemptToken };
    expect((await second("/api/v1/payments/verify", "POST", { ...payment, attemptToken: "invalid-token".repeat(20) })).status).toBe(401);
    const verified = await second("/api/v1/payments/verify", "POST", payment);
    expect(verified.status).toBe(200);
    expect(verified.body.data).toMatchObject({ status: "CREATED", orderStatus: "PAYMENT_PENDING" });
    expect((await second("/api/v1/payments/retry", "POST", payment)).status).toBe(201);
    expect(persistence.createPaymentAttempt).toHaveBeenCalledOnce();
    expect((await second("/api/v1/orders/track", "POST", { orderNumber: order.number, contact: "wrong@example.com" })).status).toBe(404);
    const tracked = await second("/api/v1/orders/track", "POST", { orderNumber: order.number, contact: checkout.contact.email });
    expect(tracked.status).toBe(200); expect(tracked.body.data.number).toBe(order.number);
    expect(tracked.text).not.toContain(checkout.contact.email);
    expect((await second("/api/v1/account/orders", "GET", undefined, true)).body.data).toEqual([expect.objectContaining({ id: order.id })]);
    expect((await second(`/api/v1/orders/${order.id}/invoice`)).status).toBe(401);
    const invoice = await second(`/api/v1/orders/${order.id}/invoice`, "GET", undefined, true);
    expect(invoice.status).toBe(200); expect(invoice.headers.get("content-type")).toContain("application/pdf");
  });

  it("replays persisted checkout keys across workers and retains body-conflict checks after a competing acceptance", async () => {
    const { database, first, second, orders, persistence } = await workers();
    const variantId = database.listProducts()[0]!.variants[0]!.id;
    const checkout = { acceptedTerms: "2026-12-07", lines: [{ variantId, quantity: 1 }], postalCode: "500081", paymentProvider: "cod", contact: { name: "Test Buyer", email: "idempotent@example.com", phone: "9876543210" }, shippingAddress: { line1: "10 Test Street", city: "Hyderabad", state: "Telangana", country: "IN" } };
    const headers = { "idempotency-key": crypto.randomUUID() };
    persistence.saveOrderAndReservations.mockImplementation(async order => {
      const prefix = order.idempotencyKey.split(".")[0]!;
      if (orders.some(candidate => candidate.idempotencyKey.startsWith(`${prefix}.`))) throw new AppError(409, "CHECKOUT_ALREADY_ACCEPTED", "Already accepted");
      orders.push(structuredClone(order));
    });
    const concurrent = await Promise.all([first("/api/v1/checkout", "POST", checkout, false, headers), second("/api/v1/checkout", "POST", checkout, false, headers)]);
    expect(concurrent.map(result => result.status).sort()).toEqual([200, 201]);
    expect(concurrent[0]!.body.data.order.id).toBe(concurrent[1]!.body.data.order.id);
    expect(orders).toHaveLength(1);
    const replay = await second("/api/v1/checkout", "POST", checkout, false, headers);
    expect(replay.status).toBe(200); expect(replay.body.data.order.id).toBe(orders[0]!.id);
    const changed = await first("/api/v1/checkout", "POST", { ...checkout, lines: [{ variantId, quantity: 2 }] }, false, headers);
    expect(changed.status).toBe(409); expect(changed.body.error.code).toBe("IDEMPOTENCY_CONFLICT");
    expect(orders).toHaveLength(1);
  });
});

describe("transaction-time checkout catalog checks", () => {
  it.each([
    ["price", { price: 1100 }, {}, "CHECKOUT_PRICE_CHANGED"],
    ["tax", {}, { taxRate: 12 }, "CHECKOUT_PRICE_CHANGED"],
    ["variant", { active: false }, {}, "PRODUCT_UNAVAILABLE"],
    ["archive", {}, { status: "ARCHIVED" }, "PRODUCT_UNAVAILABLE"],
    ["deletion", {}, { deletedAt: new Date() }, "PRODUCT_UNAVAILABLE"],
  ])("rejects changed %s before reserving or persisting an order", async (_name, variantChange, productChange, code) => {
    const productId = crypto.randomUUID(), variantId = crypto.randomUUID();
    const variant = { id: variantId, productId, active: true, price: 1000, ...variantChange, product: { status: "ACTIVE", deletedAt: null, taxRate: 5, ...productChange } };
    const tx = { productVariant: { findMany: vi.fn(async () => [variant]) }, $executeRaw: vi.fn(), order: { create: vi.fn() } };
    const persistence = new PrismaPersistence({ $transaction: async (operation: (client: typeof tx) => unknown) => operation(tx) } as never);
    const order = { lines: [{ variantId, quantity: 1, unitPrice: 1000, tax: 50 }] } as StoredOrder;
    await expect(persistence.saveOrderAndReservations(order, {}, "cod")).rejects.toMatchObject({ code });
    expect(tx.$executeRaw).not.toHaveBeenCalled(); expect(tx.order.create).not.toHaveBeenCalled();
  });
});
