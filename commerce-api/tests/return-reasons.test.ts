import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { afterAll, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { PrismaPersistence } from "../src/persistence.js";
import { defaultReturnReasons } from "../src/return-reason-contract.js";
import { returnReasonSettingsKey } from "../src/return-reasons.js";
import { signAccessToken } from "../src/security.js";

const identity = vi.hoisted(() => {
  const previous = process.env.STORE_ADMIN_EMAIL;
  const email = `return-reason-staff-${Math.random().toString(16).slice(2)}@example.test`;
  process.env.STORE_ADMIN_EMAIL = email;
  return { email, previous };
});
afterAll(() => {
  if (identity.previous === undefined) delete process.env.STORE_ADMIN_EMAIL;
  else process.env.STORE_ADMIN_EMAIL = identity.previous;
});

const config: AppConfig = {
  NODE_ENV: "test", PORT: 0, DATABASE_URL: process.env.DATABASE_URL || "mysql://unused", USE_DATABASE: false,
  JWT_SECRET: "test-return-reasons-jwt-secret-32-characters",
  JWT_REFRESH_SECRET: "test-return-reasons-refresh-secret-32-characters",
  INTEGRATION_ENCRYPTION_KEY: "test-return-reasons-vault-secret-32-characters",
  CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "", UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
};
const adminPath = "/api/v1/admin/returns/reason-catalog";
const customerPath = "/api/v1/account/returns";

async function openApi(app: Awaited<ReturnType<typeof createApp>>["app"]) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const token = (sub: string, role: string) => signAccessToken({ sub, role, permissions: ["*"] }, config.JWT_SECRET);
  return {
    request: (path: string, actor?: { id: string; role: string }, method = "GET", body?: unknown, key?: string) => fetch(origin + path, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { ...(actor && { authorization: `Bearer ${token(actor.id, actor.role)}` }), "content-type": "application/json", ...(key && { "Idempotency-Key": key }) },
    }),
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  };
}

it("requires staff settings permission to change the catalog and returns only active codes to customers", async () => {
  const { app, store } = await createApp({ config, persistence: null });
  const admin = store.createUser({ name: "Local policy viewer", email: identity.email, role: "ADMIN", permissions: ["returns:read"] });
  const customer = store.createUser({ name: "Local reason buyer", email: "local-reason-buyer@example.test", role: "CUSTOMER", permissions: [] });
  const api = await openApi(app);
  try {
    expect((await api.request(`${customerPath}/reasons`)).status).toBe(401);
    expect((await api.request(adminPath, customer)).status).toBe(403);
    expect((await api.request(adminPath, admin, "PUT", { revision: 0, reasons: defaultReturnReasons })).status).toBe(403);
    expect((await (await api.request(`${customerPath}/reasons`, customer)).json()).data).toEqual(defaultReturnReasons.map(({ code, label }) => ({ code, label })));
    admin.permissions.push("settings:update");
    expect((await api.request(adminPath, admin, "PUT", { revision: 0, reasons: defaultReturnReasons })).status).toBe(503);
  } finally { await api.close(); }
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("publishes codes to both entry points, preserves snapshot and rejects stale changes", async () => {
  const persistence = new PrismaPersistence();
  const { db } = persistence;
  const tag = `reason-${randomUUID()}`;
  const admin = { id: randomUUID(), role: "ADMIN" as const };
  const customer = { id: randomUUID(), role: "CUSTOMER" as const };
  const roleId = randomUUID(), productId = randomUUID(), categoryId = randomUUID();
  const previous = await db.setting.findUnique({ where: { key: returnReasonSettingsKey } });
  let api: Awaited<ReturnType<typeof openApi>> | undefined;
  try {
    await db.user.create({ data: { ...admin, email: identity.email, name: "Local policy editor" } });
    await db.user.create({ data: { ...customer, email: `${tag}@example.test`, name: "Local reason buyer" } });
    const permission = await db.permission.upsert({ where: { key: "*" }, create: { key: "*" }, update: {} });
    await db.role.create({ data: { id: roleId, name: tag, assignments: { create: { userId: admin.id } }, permissions: { create: { permissionId: permission.id } } } });
    const product = await db.product.create({ data: { id: productId, name: tag, slug: tag, description: "",
      category: { create: { id: categoryId, name: tag, slug: `${tag}-category` } },
      variants: { create: { title: "Sample", price: 100, mrp: 100, sku: tag, weightGrams: 100, attributes: {} } },
    }, include: { variants: true } });
    const variantId = product.variants[0]!.id;
    const createOrder = (number: string) => db.order.create({ data: { number, idempotencyKey: number, userId: customer.id, status: "DELIVERED",
      subtotal: 100, shipping: 0, tax: 0, total: 100, addressSnapshot: { paymentMethod: "cod" },
      items: { create: { variantId, name: tag, sku: tag, unitPrice: 100, quantity: 1, tax: 0, attributes: {} } },
    } });
    const [first, second, third] = await Promise.all([createOrder(`${tag}-1`), createOrder(`${tag}-2`), createOrder(`${tag}-3`)]);
    const { app } = await createApp({ config: { ...config, USE_DATABASE: true }, persistence });
    api = await openApi(app);
    const original = (await (await api.request(adminPath, admin)).json()).data as { revision: number; reasons: typeof defaultReturnReasons };
    const reason = { code: `TEST_${randomUUID().replaceAll("-", "").toUpperCase()}`, label: "Original issue label", enabled: true };
    const reasons = [...original.reasons, reason];
    const results = await Promise.all([api.request(adminPath, admin, "PUT", { revision: original.revision, reasons }),
      api.request(adminPath, admin, "PUT", { revision: original.revision, reasons: [...original.reasons, { ...reason, label: "Alternate issue label" }] })]);
    expect(results.map(result => result.status).sort()).toEqual([200, 409]);
    const policy = (await results.find(result => result.status === 200)!.json()).data as typeof original;
    const initial = policy.reasons.find(item => item.code === reason.code)!;
    const openOptions = await api.request(`${customerPath}/reasons`, customer);
    expect(openOptions.headers.get("cache-control")).toBe("private, no-store");
    expect((await openOptions.json()).data).toContainEqual({ code: initial.code, label: initial.label });
    const lookup = await api.request(`/api/v1/admin/returns/order-lookup?number=${second.number}`, admin);
    expect((await lookup.json()).data.reasons).toContainEqual({ code: initial.code, label: initial.label });
    const input = { orderId: first.id, reasonCode: reason.code, reason: "Fixture details", items: [{ variantId, quantity: 1 }] };
    const key = randomUUID();
    const created = await api.request(customerPath, customer, "POST", input, key);
    expect(created.status).toBe(201);
    const saved = (await created.json()).data;
    expect(saved).toMatchObject({ reasonCode: reason.code, reasonLabel: initial.label, reason: `${initial.label}: Fixture details` });
    const adminCreated = await api.request("/api/v1/admin/returns", admin, "POST", { orderId: second.id, reasonCode: reason.code, details: "Fixture staff details", items: input.items }, randomUUID());
    expect(adminCreated.status).toBe(201);
    expect((await adminCreated.json()).data).toMatchObject({ reasonCode: reason.code, reasonLabel: initial.label });
    const retired = policy.reasons.map(item => item.code === reason.code ? { ...item, label: "Retired wording", enabled: false } : item);
    expect((await api.request(adminPath, admin, "PUT", { revision: policy.revision, reasons: retired })).status).toBe(200);
    const remaining = (await (await api.request(`${customerPath}/reasons`, customer)).json()).data;
    expect(remaining).not.toContainEqual(expect.objectContaining({ code: reason.code }));
    expect((await api.request(customerPath, customer, "POST", { ...input, orderId: third.id })).status).toBe(422);
    expect((await api.request("/api/v1/admin/returns", admin, "POST", {
      orderId: third.id, reasonCode: reason.code, details: "Fixture staff details", items: input.items,
    }, randomUUID())).status).toBe(422);
    const replay = await api.request(customerPath, customer, "POST", input, key);
    expect(replay.status).toBe(200);
    expect((await replay.json()).data).toMatchObject({ id: saved.id, reasonLabel: initial.label });
    expect((await db.returnRequest.findUniqueOrThrow({ where: { id: saved.id } })).reasonLabel).toBe(initial.label);
    const history = await (await api.request(customerPath, customer)).json();
    expect(history.data).toContainEqual(expect.objectContaining({ id: saved.id, reasonCode: reason.code, reasonLabel: initial.label }));
    const filtered = await (await api.request(`/api/v1/admin/returns?search=${reason.code}`, admin)).json();
    expect(filtered.data.items).toHaveLength(2);
    const legacy = { orderId: third.id, reason: "Old client details", items: input.items };
    const legacyResponse = await api.request(customerPath, customer, "POST", legacy);
    expect(legacyResponse.status).toBe(201);
    expect((await legacyResponse.json()).data).not.toHaveProperty("reasonCode");
    expect(await db.auditLog.count({ where: { userId: admin.id, action: "return.reason_catalog_updated" } })).toBe(2);
  } finally {
    await api?.close();
    if (previous) await db.setting.update({ where: { key: returnReasonSettingsKey }, data: { value: previous.value === null ? Prisma.JsonNull : previous.value as Prisma.InputJsonValue, updatedAt: previous.updatedAt } });
    else await db.setting.deleteMany({ where: { key: returnReasonSettingsKey } });
    await db.auditLog.deleteMany({ where: { userId: { in: [admin.id, customer.id] } } });
    await db.notification.deleteMany({ where: { userId: customer.id } });
    await db.returnRequest.deleteMany({ where: { userId: customer.id } });
    await db.order.deleteMany({ where: { userId: customer.id } });
    await db.product.deleteMany({ where: { id: productId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.userRoleAssignment.deleteMany({ where: { userId: admin.id } });
    await db.role.deleteMany({ where: { id: roleId } });
    await db.user.deleteMany({ where: { id: { in: [admin.id, customer.id] } } });
    await persistence.disconnect();
  }
});
