import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { localMarketPreviewHeader, marketPaths } from "../src/local-market-contract.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";
import { defaultStorefrontConfig, storefrontSettingKey } from "../src/storefront-config.js";

const fixtures = vi.hoisted(() => {
  const previous = process.env.STORE_ADMIN_EMAIL;
  const email = `market-purchase-${Math.random().toString(16).slice(2)}@example.test`;
  process.env.STORE_ADMIN_EMAIL = email;
  return { previous, email };
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("filters catalog and enforces country-restricted coupons through actual checkout", async () => {
  const marketKey = "local-storefront-markets-v1", promotionKey = "promotions:127.0.0.1", automaticKey = "discounts:automatic";
  const storefrontKeys = [storefrontSettingKey("127.0.0.1"), storefrontSettingKey("localhost")];
  const persistence = new PrismaPersistence(), db = persistence.db;
  const keys = [marketKey, ...storefrontKeys, promotionKey, automaticKey];
  const previous = await db.setting.findMany({ where: { key: { in: keys } } });
  const owner = randomUUID(), customer = randomUUID(), role = randomUUID(), category = randomUUID();
  const productId = randomUUID(), availableProductId = randomUUID(), variant = randomUUID(), availableVariant = randomUUID();
  const tag = owner.slice(0, 8).toUpperCase();
  const blocked = `MARKET-${tag}-GB`, allowed = `MARKET-${tag}-IN`;
  const name = `Jasmine market top ${tag}`, availableName = `Cotton market top ${tag}`;
  const config: AppConfig = { NODE_ENV: "test", PORT: 0, DATABASE_URL: process.env.DATABASE_URL || "", USE_DATABASE: true,
    JWT_SECRET: "market-checkout-synthetic-access-00000001", JWT_REFRESH_SECRET: "market-checkout-synthetic-refresh-00001",
    INTEGRATION_ENCRYPTION_KEY: "market-checkout-synthetic-vault-00001", CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "",
    UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads" };
  const outbound = vi.fn<typeof fetch>(async () => { throw new Error("No provider calls are allowed in this local fixture"); });
  let server: ReturnType<Awaited<ReturnType<typeof createApp>>["app"]["listen"]> | undefined;
  try {
    await db.setting.deleteMany({ where: { key: { in: keys } } });
    for (const key of storefrontKeys) await persistence.saveSetting(key, { ...defaultStorefrontConfig, manualDeliveryEnabled: true, codEnabled: true,
      freeShippingThreshold: 9999, deliveryCharge: 50, codFee: 0, requireCheckoutAccount: false, gstEnabled: false });
    await db.user.createMany({ data: [{ id: owner, name: "Market rules owner", email: fixtures.email, role: "ADMIN", verifiedAt: new Date() },
      { id: customer, name: "Market test customer", email: `${customer}@example.test`, role: "CUSTOMER", verifiedAt: new Date() }] });
    await db.role.create({ data: { id: role, name: `Market ${tag}`, assignments: { create: { userId: owner } },
      permissions: { create: { permission: { connectOrCreate: { where: { key: "*" }, create: { key: "*" } } } } } } });
    await db.category.create({ data: { id: category, name: `Market products ${tag}`, slug: `market-products-${tag.toLowerCase()}` } });
    for (const [id, variantId, productName] of [[productId, variant, name], [availableProductId, availableVariant, availableName]] as const) {
      await db.product.create({ data: { id, categoryId: category, name: productName, description: "Synthetic market fixture", slug: id.replaceAll("-", ""), status: "ACTIVE", storefrontEnabled: true, taxRate: 0,
        variants: { create: { id: variantId, sku: variantId, title: "Standard", price: 100, mrp: 100, weightGrams: 150, attributes: {}, inventory: { create: { onHand: 10 } } } } } });
    }
    await db.coupon.createMany({ data: [blocked, allowed].map(code => ({ code, type: "FIXED_AMOUNT", value: 20,
      startsAt: new Date(Date.now() - 3_600_000), endsAt: new Date(Date.now() + 86_400_000) })) });
    await persistence.saveSetting(promotionKey, { welcomePopupEnabled: true, announcementBars: [], banners: [],
      popups: [blocked, allowed].map(couponCode => ({ id: randomUUID(), name: couponCode, enabled: true, startsAt: "", endsAt: "", audience: "ALL",
        headline: "A synthetic promotion", body: "Market fixture", couponCode, buttonLabel: "See shop", buttonUrl: "/shop", delaySeconds: 0, frequency: "ONCE" })) });
    const { app } = await createApp({ config, persistence, providerRequest: outbound });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const ownerToken = signAccessToken({ sub: owner, role: "ADMIN", permissions: ["*"] }, config.JWT_SECRET);
    const customerToken = signAccessToken({ sub: customer, role: "CUSTOMER", permissions: [] }, config.JWT_SECRET);
    async function call(path: string, method = "GET", body?: object, token?: string, extra: Record<string, string> = {}) {
      const response = await fetch(base + path, { method, headers: { "content-type": "application/json", "idempotency-key": randomUUID(),
        ...(token && { authorization: `Bearer ${token}` }), ...extra }, body: body && JSON.stringify(body) });
      return { status: response.status, data: await response.json() };
    }
    const india = { country: "IN", name: "India local market", language: "en", currency: "INR", enabled: true, hiddenProductIds: [productId], exclusiveCouponCodes: [allowed] };
    const uk = { country: "GB", name: "UK local market", language: "en", currency: "GBP", enabled: true, hiddenProductIds: [availableProductId], exclusiveCouponCodes: [blocked] };
    const create = (revision: number, market: object, token = ownerToken) => call(marketPaths.admin, "PUT", { revision, action: "CREATE", market }, token);
    expect((await create(0, india, customerToken)).status).toBe(403);
    expect((await create(0, { ...india, hiddenProductIds: [randomUUID()] })).data.error.code).toBe("MARKET_PRODUCTS_INVALID");
    expect((await create(0, { ...india, exclusiveCouponCodes: ["MISSING-CODE"] })).data.error.code).toBe("MARKET_COUPONS_INVALID");
    expect((await create(0, india)).status).toBe(200);
    expect((await create(1, uk)).status).toBe(200);
    expect((await call(`${marketPaths.productSearch}?q=${tag}`, "GET", undefined, customerToken)).status).toBe(403);
    expect((await call(`${marketPaths.productSearch}?ids=${productId}`, "GET", undefined, ownerToken)).data.data).toEqual([{ id: productId, name }]);
    const profiles = (await call(marketPaths.storefront)).data.data;
    expect(profiles).toHaveLength(2);
    expect(JSON.stringify(profiles)).not.toContain(blocked);
    expect(JSON.stringify(profiles)).not.toContain(productId);
    const catalog = `/api/v1/products?q=${tag}`;
    expect((await call(catalog)).data.data.map((product: { id: string }) => product.id)).toEqual([availableProductId]);
    expect((await call(`${catalog}&market=GB`)).data.data.map((product: { id: string }) => product.id)).toEqual([productId]);
    expect((await call(`${catalog}&market=FR`)).data.data.map((product: { id: string }) => product.id)).toEqual([availableProductId]);
    expect((await call(`/api/v1/products/${productId}`)).status).toBe(404);
    expect((await call(`/api/v1/products/${productId}?market=GB`)).status).toBe(200);
    expect((await call(`/api/v1/products/${availableProductId}`, "GET", undefined, undefined, { [localMarketPreviewHeader]: "GB" })).status).toBe(404);
    expect((await call(`/api/v1/search/suggestions?q=${encodeURIComponent(name)}`)).data.data).toEqual([]);
    expect((await call(`/api/v1/search/suggestions?q=${encodeURIComponent(name)}&market=GB`)).data.data[0].id).toBe(productId);
    const recommendationPath = "/api/v1/storefront/recommendations?market=GB";
    const recommendations = await call(recommendationPath, "POST", { viewedProductIds: [availableProductId], categories: [`Market products ${tag}`], limit: 12 });
    expect(recommendations.data.data.map((row: { product: { id: string } }) => row.product.id)).toContain(productId);
    expect(recommendations.data.data.map((row: { product: { id: string } }) => row.product.id)).not.toContain(availableProductId);
    expect((await call(`/api/v1/storefront/promotions?market=GB`)).data.data.popups.map((row: { couponCode: string }) => row.couponCode)).toEqual([blocked]);
    expect((await call(`/api/v1/storefront/promotions?market=IN`)).data.data.popups.map((row: { couponCode: string }) => row.couponCode)).toEqual([allowed]);
    const quotePath = "/api/v1/checkout/quote", orderPath = "/api/v1/checkout", validatePath = "/api/v1/coupons/validate";
    const lines = [{ variantId: availableVariant, quantity: 1 }];
    const delivery = { city: "Hyderabad", state: "Telangana", country: "IN" };
    const quote = { lines, shippingAddress: delivery, paymentProvider: "cod", postalCode: "500081", couponCode: allowed };
    expect((await call(validatePath, "POST", { lines, code: blocked }, customerToken)).data.error.code).toBe("MARKET_COUPON_UNAVAILABLE");
    expect((await call(validatePath, "POST", { lines, code: allowed }, customerToken)).data.data.discount).toBe(20);
    expect((await call(`${quotePath}?market=GB`, "POST", { ...quote, couponCode: blocked }, customerToken)).data.error.code).toBe("MARKET_COUPON_UNAVAILABLE");
    expect((await call(quotePath, "POST", { ...quote, shippingAddress: { ...delivery, country: "GB" } }, customerToken)).data.error.code).toBe("DELIVERY_COUNTRY_NOT_SUPPORTED");
    expect((await call(quotePath, "POST", { ...quote, lines: [{ variantId: variant, quantity: 1 }] }, customerToken)).data.error.code).toBe("MARKET_PRODUCT_UNAVAILABLE");
    const priced = await call(quotePath, "POST", quote, customerToken);
    expect(priced.data.data).toMatchObject({ couponDiscount: 20, currency: "INR", total: 130 });
    const order = { ...quote, shippingAddress: { ...delivery, line1: "Synthetic market road" }, acceptedTerms: "2026-12-07", expectedTotal: 130,
      contact: { name: "Test market customer", email: `${customer}@example.test`, phone: "9876543210" } };
    expect((await call(orderPath, "POST", { ...order, couponCode: blocked }, customerToken)).data.error.code).toBe("MARKET_COUPON_UNAVAILABLE");
    const placed = await call(orderPath, "POST", order, customerToken);
    expect(placed.status, JSON.stringify(placed.data.error)).toBe(201);
    const saved = await db.order.findMany({ where: { userId: customer }, include: { coupon: true } });
    expect(saved).toHaveLength(1);
    expect(saved[0]?.coupon?.code).toBe(allowed);
    expect(Number(saved[0]?.discount)).toBe(20);
    const disableUK = await call(marketPaths.admin, "PUT", { revision: 2, action: "UPDATE", market: { ...uk, enabled: false } }, ownerToken);
    expect(disableUK.status).toBe(200);
    expect((await call(validatePath, "POST", { lines, code: blocked }, customerToken)).data.error.code).toBe("MARKET_COUPON_UNAVAILABLE");
    expect((await call(`${catalog}&market=GB`)).data.data.map((product: { id: string }) => product.id)).toEqual([availableProductId]);
    expect(outbound).not.toHaveBeenCalled();
  } finally {
    if (fixtures.previous === undefined) delete process.env.STORE_ADMIN_EMAIL;
    else process.env.STORE_ADMIN_EMAIL = fixtures.previous;
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    await db.notification.deleteMany({ where: { userId: customer } });
    await db.storeNotice.deleteMany({ where: { userId: customer } });
    await db.order.deleteMany({ where: { userId: customer } });
    await db.coupon.deleteMany({ where: { code: { in: [blocked, allowed] } } });
    await db.auditLog.deleteMany({ where: { userId: owner } });
    await db.inventoryMovement.deleteMany({ where: { inventory: { variantId: { in: [variant, availableVariant] } } } });
    await db.product.deleteMany({ where: { id: { in: [productId, availableProductId] } } });
    await db.category.deleteMany({ where: { id: category } });
    await db.rolePermission.deleteMany({ where: { roleId: role } });
    await db.userRoleAssignment.deleteMany({ where: { roleId: role } });
    await db.role.deleteMany({ where: { id: role } });
    await db.user.deleteMany({ where: { id: { in: [owner, customer] } } });
    await db.setting.deleteMany({ where: { key: { in: keys } } });
    for (const row of previous) await db.setting.create({ data: { ...row, value: row.value as never } });
    await persistence.disconnect();
  }
}, 45_000);
