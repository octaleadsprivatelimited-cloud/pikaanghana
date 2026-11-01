import crypto from "node:crypto";
import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { AppError } from "../src/errors.js";
import type { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";
import { CommerceStore, seedStore } from "../src/store.js";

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
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))));
});

async function start() {
  const store = new CommerceStore();
  const user = store.createUser({ name: "Cart Buyer", email: "cart-buyer@example.com", role: "CUSTOMER", permissions: [] });
  const persistence = {
    connect: vi.fn(async () => {}), hydrate: vi.fn(async () => seedStore(store)),
    getSetting: vi.fn(async () => null),
    readStorefrontProducts: vi.fn(async (ids?: string[]) => store.listProducts().filter(product => !ids || ids.includes(product.id))),
    readStorefrontProduct: vi.fn(async (id: string) => store.products.get(id) || null),
    readProductsByVariantIds: vi.fn(async (ids: string[]) => store.listProducts().filter(product => product.variants.some(variant => ids.includes(variant.id)))),
    readCartItems: vi.fn(async (key: string) => [...(store.carts.get(key) || new Map<string, number>())].map(([variantId, quantity]) => ({ variantId, quantity }))),
    readWishlistProductIds: vi.fn(async (userId: string) => [...(store.wishlists.get(userId) || new Set<string>())]),
    getCustomerAccountState: vi.fn(async () => ({ exists: true, customer: true, disabled: false, authVersion: 0, user: { ...user, mobile: null, disabledAt: null, authVersion: 0 } })),
    saveCartItem: vi.fn(async (_key: string, _variantId: string, _quantity: number) => {}),
    saveWishlist: vi.fn(async (_userId: string, _productId: string, _saved: boolean) => {}),
  };
  const { app } = await createApp({ config, store, persistence: persistence as unknown as PrismaPersistence });
  const server = app.listen(0); servers.push(server);
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const token = signAccessToken({ sub: user.id, role: user.role, permissions: [] }, config.JWT_SECRET);
  const cartToken = crypto.randomUUID();
  return {
    store, persistence, user,
    request: async (path: string, method = "GET", body?: unknown, authenticated = false) => {
      const response = await fetch(base + path, {
        method,
        headers: { "content-type": "application/json", "x-cart-token": cartToken, ...(authenticated ? { authorization: `Bearer ${token}` } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: response.status, body: await response.json() as any };
    },
  };
}

const unavailable = () => new AppError(503, "DATABASE_UNAVAILABLE", "Please try again");

describe("durable cart and wishlist writes", () => {
  it("keeps the previous cart when adding, changing or removing an item fails to persist", async () => {
    const { store, persistence, request } = await start();
    const variantId = store.listProducts()[0]!.variants[0]!.id;
    persistence.saveCartItem.mockRejectedValueOnce(unavailable());
    expect((await request("/api/v1/cart/items", "PUT", { variantId, quantity: 1 })).status).toBe(503);
    expect((await request("/api/v1/cart")).body.data).toEqual([]);
    expect((await request("/api/v1/cart/items", "PUT", { variantId, quantity: 2 })).status).toBe(200);
    for (const quantity of [3, 0]) {
      persistence.saveCartItem.mockRejectedValueOnce(unavailable());
      expect((await request("/api/v1/cart/items", "PUT", { variantId, quantity })).status).toBe(503);
      expect((await request("/api/v1/cart")).body.data).toEqual([expect.objectContaining({ variantId, quantity: 2 })]);
    }
  });

  it("keeps both items when the first two cart writes overlap", async () => {
    const { store, persistence, request } = await start();
    const [first, second] = store.listProducts().slice(0, 2).map(product => product.variants[0]!.id);
    let release: (() => void) | undefined;
    let entered: (() => void) | undefined;
    const started = new Promise<void>(resolve => { entered = resolve; });
    persistence.saveCartItem.mockImplementationOnce(async () => {
      entered!(); await new Promise<void>(resolve => { release = resolve; });
    });
    const pending = request("/api/v1/cart/items", "PUT", { variantId: first, quantity: 1 });
    await started;
    expect((await request("/api/v1/cart/items", "PUT", { variantId: second, quantity: 2 })).status).toBe(200);
    release!(); expect((await pending).status).toBe(200);
    expect((await request("/api/v1/cart")).body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ variantId: first, quantity: 1 }), expect.objectContaining({ variantId: second, quantity: 2 }),
    ]));
  });

  it("keeps the previous wishlist when saving or removing a product fails to persist", async () => {
    const { store, persistence, request } = await start();
    const id = store.listProducts()[0]!.id;
    persistence.saveWishlist.mockRejectedValueOnce(unavailable());
    expect((await request(`/api/v1/wishlist/${id}`, "PUT", undefined, true)).status).toBe(503);
    expect((await request("/api/v1/wishlist", "GET", undefined, true)).body.data).toEqual([]);
    expect((await request(`/api/v1/wishlist/${id}`, "PUT", undefined, true)).status).toBe(200);
    persistence.saveWishlist.mockRejectedValueOnce(unavailable());
    expect((await request(`/api/v1/wishlist/${id}`, "DELETE", undefined, true)).status).toBe(503);
    expect((await request("/api/v1/wishlist", "GET", undefined, true)).body.data).toEqual([expect.objectContaining({ id })]);
  });
});
