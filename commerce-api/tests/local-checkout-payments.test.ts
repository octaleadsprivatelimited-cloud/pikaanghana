import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";
import { defaultStorefrontConfig, storefrontSettingKey } from "../src/storefront-config.js";

const dbTest = process.env.RUN_DB_TESTS === "1";
const adminFixture = vi.hoisted(() => {
  const previous = process.env.STORE_ADMIN_EMAIL;
  const email = `simulator-${Math.random().toString(16).slice(2)}@example.test`;
  process.env.STORE_ADMIN_EMAIL = email;
  return { previous, email };
});
const config: AppConfig = { NODE_ENV: "test", PORT: 0, DATABASE_URL: process.env.DATABASE_URL ?? "", USE_DATABASE: true,
  JWT_SECRET: "fixture-checkout-placement-test-secret-000000001", JWT_REFRESH_SECRET: "fixture-checkout-refresh-test-secret-000000001",
  INTEGRATION_ENCRYPTION_KEY: "fixture-checkout-encryption-test-secret-000001", CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "",
  UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads" };

it.skipIf(!dbTest)("completes normal checkout using local automatic and staff capture, with private saved fixture instruments", async () => {
  const persistence = new PrismaPersistence();
  const db = persistence.db;
  const [owner, buyer, other, reader, productId, variantId, categoryId, ownerRole, readerRole] = Array.from({ length: 9 }, randomUUID) as [string, string, string, string, string, string, string, string, string];
  const users = [owner, buyer, other, reader];
  const prefix = `checkout-simulator-${owner.slice(0, 10)}`;
  const origin = "http://127.0.0.1:59721";
  const settingsKey = "fixture-checkout:settings";
  const storefrontKey = storefrontSettingKey("127.0.0.1");
  const originalSettings = await db.setting.findMany({ where: { key: { in: [settingsKey, storefrontKey] } } });
  const pay = "/api/v1/account/test-payments";
  const admin = "/api/v1/admin/payments/simulator";
  const providerRequest = vi.fn<typeof fetch>(async () => { throw new Error("Unexpected external provider request."); });
  const sessionFamily = randomUUID();
  let server: ReturnType<Awaited<ReturnType<typeof createApp>>["app"]["listen"]> | undefined;
  try {
    await db.user.createMany({ data: users.map((id, index) => ({ id, email: index === 0 ? adminFixture.email : `${id}@example.test`, name: `Checkout simulator fixture ${index}`, role: index === 0 ? "ADMIN" : index === 3 ? "STAFF" : "CUSTOMER", verifiedAt: new Date() })) });
    for (const [roleId, userId, permission] of [[ownerRole, owner, "*"], [readerRole, reader, "payments:read"]] as const) {
      await db.role.create({ data: { id: roleId, name: `${prefix}-${permission}`, assignments: { create: { userId } },
        permissions: { create: { permission: { connectOrCreate: { where: { key: permission }, create: { key: permission } } } } } } });
    }
    await db.localStaffMember.create({ data: { userId: reader, email: `${reader}@example.test`, roleId: readerRole,
      displayName: "Payment read-only fixture", department: "Finance", designation: "Reader", status: "ACTIVE" } });
    await db.session.create({ data: { userId: reader, familyId: sessionFamily, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 60_000) } });
    await db.product.create({ data: { id: productId, slug: prefix, status: "ACTIVE", storefrontEnabled: true, name: "Sample local fixture product", description: "Local fixture",
      category: { create: { id: categoryId, name: prefix, slug: `${prefix}-category` } }, variants: { create: { id: variantId, title: "Sample", sku: prefix, weightGrams: 55, price: 230, mrp: 230, attributes: {}, inventory: { create: { onHand: 8 } } } } } });
    await persistence.saveSetting(storefrontKey, { ...defaultStorefrontConfig, manualDeliveryEnabled: true, deliveryCharge: 50, codEnabled: true, codFee: 20,
      manualBankTransferEnabled: true, manualBankInstructions: "Synthetic local transfer reference only." });
    const { app } = await createApp({ config: { ...config, CORS_ORIGINS: origin, LOCAL_STAFF_ACCESS: "true" }, persistence, providerRequest });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const roles = new Map([[owner, "ADMIN"], [reader, "STAFF"], [buyer, "CUSTOMER"], [other, "CUSTOMER"]]);
    const call = async (path: string, userId?: string, method = "GET", body?: object, idempotencyKey: string = randomUUID()) => {
      const response = await fetch(base + path, { method, headers: { origin, "content-type": "application/json", "idempotency-key": idempotencyKey,
        ...(userId && { authorization: `Bearer ${signAccessToken({ sub: userId, role: roles.get(userId)!, permissions: ["*"],
          ...(userId === reader && { sessionFamily, authTime: Math.floor(Date.now() / 1000) }) }, config.JWT_SECRET)}` }) },
        body: body ? JSON.stringify(body) : undefined });
      return { status: response.status, payload: await response.json() };
    };
    const initial = await call(admin, owner);
    expect(initial.status, JSON.stringify(initial.payload)).toBe(200);
    const initialRevision = initial.payload.data.settings.revision;
    expect((await call(admin, buyer, "PUT", { enabled: true, mode: "AUTO", revision: initialRevision })).status).toBe(403);
    expect((await call(admin, owner, "PUT", { enabled: true, mode: "AUTO", revision: initialRevision })).status).toBe(200);
    expect((await call("/api/v1/payments/providers")).payload.data.testPayment).toBeUndefined();
    const providers = await call("/api/v1/payments/providers", buyer);
    expect(providers.payload.data).toMatchObject({ testPayment: { mode: "AUTO", methods: ["local_upi", "local_card", "local_netbanking", "local_wallet"] }, cod: { enabled: true }, manualBank: { enabled: true } });
    const shop = { lines: [{ variantId, quantity: 1 }], postalCode: "500081" };
    const payload = { ...shop, contact: { name: "Synthetic fixture buyer", email: `${buyer}@example.test`, phone: "9876543210" },
      shippingAddress: { line1: "Synthetic lane 1", city: "Hyderabad", state: "Telangana", country: "IN" }, acceptedTerms: "2026-12-07" };
    expect((await call("/api/v1/checkout/quote", undefined, "POST", { ...shop, paymentProvider: "local_card" })).status).toBe(404);
    const bankQuote = await call("/api/v1/checkout/quote", buyer, "POST", { ...shop, paymentProvider: "manual_bank" });
    expect(bankQuote.status, JSON.stringify(bankQuote.payload)).toBe(200);
    for (const method of ["local_upi", "local_card", "local_netbanking", "local_wallet"]) {
      const quote = await call("/api/v1/checkout/quote", buyer, "POST", { ...shop, paymentProvider: method });
      expect(quote.payload.data).toMatchObject({ total: bankQuote.payload.data.total, codFee: 0 });
    }
    expect((await call(`${pay}/saved`, buyer, "POST", { instrumentId: "card_debit_fixture", number: "test-secret" })).status).toBe(400);
    expect((await call(`${pay}/saved`, buyer, "POST", { instrumentId: "custom_card" })).status).toBe(422);
    expect((await call(`${pay}/saved`, buyer, "POST", { instrumentId: "card_debit_fixture" })).payload.data.saved).toMatchObject([{ id: "card_debit_fixture" }]);
    expect((await call(pay, other)).payload.data.saved).toEqual([]);
    const order = (method: string, idempotencyKey: string) => call("/api/v1/checkout", buyer, "POST", { ...payload, paymentProvider: method }, idempotencyKey);
    const autoKey = randomUUID();
    const auto = await order("local_card", autoKey);
    expect(auto.status, JSON.stringify(auto.payload)).toBe(201);
    expect(auto.payload.data).toMatchObject({ order: { status: "PAYMENT_PENDING" }, localPayment: { mode: "AUTO" }, payment: null, paymentAttemptToken: null });
    const autoId = auto.payload.data.order.id;
    expect((await order("local_card", autoKey)).payload.data).toMatchObject({ order: { id: autoId }, localPayment: { mode: "AUTO" }, paymentAttemptToken: null });
    const authorization = (orderId: string, instrumentId: string, user = buyer) => call(`${pay}/${orderId}/authorize`, user, "POST", { instrumentId });
    expect((await authorization(autoId, "card_debit_fixture", other)).status).toBe(404);
    expect((await authorization(autoId, "bank_fixture")).status).toBe(422);
    const autoCapture = await Promise.all([authorization(autoId, "card_debit_fixture"), authorization(autoId, "card_debit_fixture")]);
    expect(autoCapture.map(row => row.status), JSON.stringify(autoCapture)).toEqual([200, 200]);
    expect(autoCapture[0]?.payload.data).toMatchObject({ status: "PAID", paymentStatus: "CAPTURED", paid: true });
    expect(await db.inventory.findUnique({ where: { variantId } })).toMatchObject({ onHand: 7, reserved: 0 });
    expect(await db.paymentTransaction.count({ where: { payment: { orderId: autoId }, kind: "CAPTURED" } })).toBe(1);
    expect((await call(admin, owner, "PUT", { enabled: true, mode: "MANUAL", revision: initialRevision + 1 })).status).toBe(200);
    const manual = await order("local_wallet", randomUUID());
    expect(manual.payload.data.localPayment).toEqual({ mode: "MANUAL" });
    const manualId = manual.payload.data.order.id;
    const capture = (id: string, user = owner) => call(`${admin}/${id}/capture`, user, "POST", { confirmed: true });
    expect((await capture(manualId)).status).toBe(409);
    expect((await authorization(manualId, "wallet_fixture")).payload.data).toMatchObject({ status: "PAYMENT_PENDING", paymentStatus: "AUTHORIZED", paid: false });
    expect(await db.inventory.findUnique({ where: { variantId } })).toMatchObject({ onHand: 7, reserved: 1 });
    expect((await capture(manualId, buyer)).status).toBe(403);
    expect((await capture(manualId)).payload.data).toMatchObject({ status: "PAID", paymentStatus: "CAPTURED", paid: true });
    expect((await capture(manualId)).status).toBe(200);
    expect(await db.inventory.findUnique({ where: { variantId } })).toMatchObject({ onHand: 6, reserved: 0 });
    expect(await db.notification.count({ where: { userId: buyer, template: "order.confirmed" } })).toBe(2);
    expect((await call(`${pay}/saved/card_debit_fixture`, buyer, "DELETE")).payload.data.saved).toEqual([]);
    expect(providerRequest).not.toHaveBeenCalled();
  } finally {
    if (adminFixture.previous === undefined) delete process.env.STORE_ADMIN_EMAIL;
    else process.env.STORE_ADMIN_EMAIL = adminFixture.previous;
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    const ownedOrders = await db.order.findMany({ where: { userId: { in: users } }, select: { id: true } });
    const ids = ownedOrders.map(row => row.id);
    await db.notification.deleteMany({ where: { userId: { in: users } } });
    await db.storeNotice.deleteMany({ where: { userId: { in: users } } });
    await db.paymentTransaction.deleteMany({ where: { payment: { orderId: { in: ids } } } });
    await db.payment.deleteMany({ where: { orderId: { in: ids } } });
    await db.inventoryMovement.deleteMany({ where: { inventory: { variantId } } });
    await db.order.deleteMany({ where: { id: { in: ids } } });
    await db.product.deleteMany({ where: { id: productId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.auditLog.deleteMany({ where: { userId: { in: users } } });
    await db.localStaffMember.deleteMany({ where: { userId: reader } });
    await db.userRoleAssignment.deleteMany({ where: { userId: { in: users } } });
    await db.rolePermission.deleteMany({ where: { roleId: { in: [ownerRole, readerRole] } } });
    await db.role.deleteMany({ where: { id: { in: [ownerRole, readerRole] } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.setting.deleteMany({ where: { key: { in: [settingsKey, storefrontKey, ...users.map(id => `fixture-checkout:aliases:${id}`), ...ids.map(id => `fixture-checkout:order:${id}`)] } } });
    for (const setting of originalSettings) await db.setting.create({ data: { ...setting, value: setting.value as never } });
    await db.$disconnect();
  }
}, 25_000);
