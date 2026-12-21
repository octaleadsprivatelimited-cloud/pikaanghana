import crypto from "node:crypto";
import { once } from "node:events";
import { gzipSync } from "node:zlib";
import jwt from "jsonwebtoken";
import { afterAll, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { PrismaPersistence } from "../src/persistence.js";
import { SecretVault, signAccessToken } from "../src/security.js";

const identity = vi.hoisted(() => {
  const owner = "security-fixture-owner@example.test";
  const previous = process.env.STORE_ADMIN_EMAIL;
  process.env.STORE_ADMIN_EMAIL = owner;
  return { owner, previous };
});
afterAll(() => {
  if (identity.previous === undefined) delete process.env.STORE_ADMIN_EMAIL;
  else process.env.STORE_ADMIN_EMAIL = identity.previous;
});
const secret = "synthetic-signed-callback-fixture-key";
const config = loadConfig({ NODE_ENV: "test", USE_DATABASE: "false", DATABASE_URL: "mysql://unused:unused@localhost/test",
  JWT_SECRET: "synthetic-request-security-access-key-0001", JWT_REFRESH_SECRET: "synthetic-request-security-refresh-key-001",
  INTEGRATION_ENCRYPTION_KEY: "synthetic-request-security-encryption-key-001" });

async function withServer(app: Awaited<ReturnType<typeof createApp>>["app"], check: (origin: string) => Promise<void>) {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try { await check(`http://127.0.0.1:${(server.address() as { port: number }).port}`); }
  finally { await new Promise<void>(resolve => server.close(() => resolve())); }
}

it("requires provider-specific webhook credentials and rejects malformed payloads before writes", async () => {
  vi.stubEnv("RAZORPAY_WEBHOOK_SECRET", secret);
  vi.stubEnv("CASHFREE_CLIENT_SECRET", secret);
  vi.stubEnv("UNKNOWN_WEBHOOK_SECRET", secret);
  try {
    const requests = vi.fn<typeof fetch>(async () => { throw new Error("Unexpected external provider call"); });
    const { app, store } = await createApp({ config, persistence: null, providerRequest: requests, logDestination: { write() {} } });
    const order = store.createOrder({ status: "PAYMENT_PENDING", lines: [], subtotal: 18.75, tax: 0, shipping: 0, discount: 0, total: 18.75,
      payment: { externalId: "synthetic-provider-order", provider: "cashfree", status: "CREATED", amount: 18.75, currency: "INR" }, idempotencyKey: "security-callback-test" });
    const razor = (body: string | Buffer) => crypto.createHmac("sha256", secret).update(body).digest("hex");
    await withServer(app, async origin => {
      const call = async (provider: string, body: string | Buffer, headers: Record<string, string> = {}) => {
        const response = await fetch(`${origin}/webhooks/${provider}`, { method: "POST", headers: { "content-type": "application/json", ...headers },
          body: typeof body === "string" ? body : new Uint8Array(body) });
        return { status: response.status, code: (await response.json()).error?.code };
      };
      const valid = '{"event":"payment.captured"}';
      expect(await call("unknown", valid, { "x-webhook-signature": razor(valid) })).toMatchObject({ status: 404, code: "WEBHOOK_PROVIDER_UNKNOWN" });
      expect(await call("razorpay", valid, { "x-webhook-signature": razor(valid) })).toMatchObject({ status: 401 });
      expect(await call("razorpay", valid, { "x-razorpay-signature": `${razor(valid)}, ${razor(valid)}` })).toMatchObject({ status: 401 });
      expect(await call("razorpay", gzipSync(valid), { "x-razorpay-signature": razor(valid), "content-encoding": "gzip" })).toMatchObject({ status: 415 });
      const invalidUtf8 = Buffer.concat([Buffer.from('{"event":"'), Buffer.from([0xff]), Buffer.from('"}')]);
      expect(await call("razorpay", invalidUtf8, { "x-razorpay-signature": razor(invalidUtf8) })).toMatchObject({ status: 400, code: "INVALID_WEBHOOK_BODY" });
      const body = JSON.stringify({ type: "PAYMENT_SUCCESS_WEBHOOK", data: { payment: { payment_status: "SUCCESS", cf_payment_id: "synthetic-ref", payment_currency: "INR", payment_amount: "18.749" },
        order: { order_id: order.payment?.externalId } } });
      const stamp = String(Date.now());
      const seal = crypto.createHmac("sha256", secret).update(stamp).update(body).digest("base64");
      expect(await call("cashfree", body, { "x-razorpay-signature": seal, "x-webhook-timestamp": stamp })).toMatchObject({ status: 401 });
      expect(await call("cashfree", body, { "x-webhook-signature": seal, "x-webhook-timestamp": stamp })).toMatchObject({ status: 422, code: "PAYMENT_VALUE_MISMATCH" });
      expect(order.status).toBe("PAYMENT_PENDING");
      expect(requests).not.toHaveBeenCalled();
    });
  } finally { vi.unstubAllEnvs(); }
});

it("requires valid signed claim shape and uses current permissions on protected routes", async () => {
  const { app, store } = await createApp({ config, persistence: null, logDestination: { write() {} } });
  const actor = store.findUser(identity.owner) || store.createUser({ name: "Audit fixture", email: identity.owner, role: "ADMIN", permissions: ["audit:read"] });
  actor.permissions = ["audit:read"];
  const claim = { sub: actor.id, role: "ADMIN", permissions: ["*"] };
  const admin = signAccessToken(claim, config.JWT_SECRET);
  const token = (overrides: Record<string, unknown>, expires = true) => jwt.sign({ ...claim, ...overrides }, config.JWT_SECRET, {
    algorithm: "HS256", issuer: "pikaanghana-commerce", audience: "store-api", ...(expires && { expiresIn: "15m" }),
  });
  await withServer(app, async origin => {
    const call = (path: string, bearer: string) => fetch(origin + path, { headers: { authorization: `Bearer ${bearer}` } });
    expect((await call("/api/v1/admin/audit-logs", admin)).status).toBe(200);
    expect((await call("/api/v1/admin/integrations", admin)).status).toBe(403);
    for (const invalid of [token({ permissions: null }), token({ role: "OWNER" }), token({ authVersion: -1 }), token({}, false)]) {
      const result = await call("/api/v1/admin/audit-logs", invalid);
      expect(result.status).toBe(401);
      expect((await result.json()).error.code).toBe("INVALID_TOKEN");
      expect(result.headers.get("cache-control")).toBe("private, no-store");
    }
    actor.permissions = [];
    expect((await call("/api/v1/admin/audit-logs", admin)).status).toBe(403);
  });
});

it("uses a previous encryption key for old records and encrypts new records with the current key", () => {
  const oldKey = "synthetic-previous-integration-secret-key-001", newKey = "synthetic-current-integration-secret-key-001";
  const old = new SecretVault(oldKey), updated = new SecretVault(newKey, oldKey), current = new SecretVault(newKey);
  const fixture = { clientSecret: "synthetic-provider-credential" };
  const oldRecord = old.encrypt(fixture), newRecord = updated.encrypt(fixture);
  expect(updated.decrypt(oldRecord)).toEqual(fixture);
  expect(current.decrypt(newRecord)).toEqual(fixture);
  expect(() => old.decrypt(newRecord)).toThrow(/could not be verified/);
  const tampered = Buffer.from(oldRecord, "base64");
  tampered[30] = tampered[30]! ^ 0xff;
  expect(() => updated.decrypt(tampered.toString("base64"))).toThrow(/could not be verified/);
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("serves durable audit events across instances without source data or credentials", async () => {
  const persistence = new PrismaPersistence(), { db } = persistence;
  const resource = `fixture_${crypto.randomUUID().replaceAll("-", "")}`;
  const owner = await db.user.findUnique({ where: { email: identity.owner }, select: { id: true } });
  const actor = owner?.id ?? crypto.randomUUID();
  const permission = await db.permission.upsert({ where: { key: "audit:read" }, update: {}, create: { key: "audit:read" } });
  const roleId = crypto.randomUUID();
  try {
    if (!owner) await db.user.create({ data: { id: actor, name: "Durable audit fixture owner", email: identity.owner, role: "ADMIN" } });
    await db.role.create({ data: { id: roleId, name: `Audit ${resource}`, assignments: { create: { userId: actor } }, permissions: { create: { permissionId: permission.id } } } });
    const runtime = { ...config, USE_DATABASE: true, DATABASE_URL: process.env.DATABASE_URL || "" };
    const { app } = await createApp({ config: runtime, persistence, logDestination: { write() {} } });
    const id = crypto.randomUUID();
    await db.auditLog.create({ data: { id, userId: actor, resource, resourceId: "internal-reference-fixture", action: "data.access.fixture", ip: "127.0.0.1",
      before: { internal: "synthetic-private-payload" }, after: { clientSecret: "synthetic-private-credential" } } });
    await withServer(app, async origin => {
      const query = `/api/v1/admin/audit-logs?resource=${resource}&kind=ACCESS`;
      const token = signAccessToken({ sub: actor, role: "ADMIN", permissions: [] }, runtime.JWT_SECRET);
      const result = await fetch(origin + query, { headers: { authorization: `Bearer ${token}` } });
      expect(result.status).toBe(200);
      expect(result.headers.get("cache-control")).toBe("private, no-store");
      expect((await result.json()).data).toEqual([{ id, resource, action: "data.access.fixture", date: expect.any(String) }]);
    });
  } finally {
    await db.auditLog.deleteMany({ where: { resource } });
    await db.userRoleAssignment.deleteMany({ where: { roleId } });
    await db.rolePermission.deleteMany({ where: { roleId } });
    await db.role.deleteMany({ where: { id: roleId } });
    if (!owner) await db.user.deleteMany({ where: { id: actor } });
    await db.$disconnect();
  }
});
