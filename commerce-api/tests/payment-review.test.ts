import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";

const fixture = vi.hoisted(() => {
  const old = process.env.STORE_ADMIN_EMAIL;
  const email = `local-review-${Math.random().toString(16).slice(2)}@example.test`;
  process.env.STORE_ADMIN_EMAIL = email;
  return { old, email };
});
afterAll(() => {
  if (fixture.old === undefined) delete process.env.STORE_ADMIN_EMAIL;
  else process.env.STORE_ADMIN_EMAIL = fixture.old;
});

const config: AppConfig = {
  NODE_ENV: "test", PORT: 0, DATABASE_URL: process.env.DATABASE_URL || "mysql://unused", USE_DATABASE: false,
  JWT_SECRET: "payment-review-test-access-key-at-least-32-characters", JWT_REFRESH_SECRET: "payment-review-test-refresh-key-at-least-32-characters",
  INTEGRATION_ENCRYPTION_KEY: "payment-review-test-vault-key-at-least-32-characters", CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "",
  UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
};
const path = "/api/v1/admin/payments/review-cases";
async function open(app: Awaited<ReturnType<typeof createApp>>["app"]) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  return { base: `http://127.0.0.1:${(server.address() as { port: number }).port}${path}`, close: () => new Promise<void>(resolve => server.close(() => resolve())) };
}
const token = (id: string) => signAccessToken({ sub: id, role: "ADMIN", permissions: ["*"] }, config.JWT_SECRET);

it("uses persisted staff permissions for case changes and requires a database", async () => {
  const { app, store } = await createApp({ config, persistence: null });
  const user = store.createUser({ name: "Local payment reviewer", email: fixture.email, role: "ADMIN", permissions: ["payments:read"] });
  const api = await open(app);
  try {
    const headers = { authorization: `Bearer ${token(user.id)}`, "Content-Type": "application/json" };
    expect((await fetch(api.base)).status).toBe(401);
    const unavailable = await fetch(api.base, { headers });
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get("cache-control")).toBe("private, no-store");
    expect((await fetch(`${api.base}/order?orderNumber=ORDER-001`, { headers })).status).toBe(403);
    expect((await fetch(api.base, { method: "POST", headers, body: "{}" })).status).toBe(403);
    user.permissions.push("payments:review");
    expect((await fetch(api.base, { method: "POST", headers, body: "{}" })).status).toBe(400);
  } finally { await api.close(); }
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("records private reviews and provider disputes with safe retries and no commerce mutations", async () => {
  const persistence = new PrismaPersistence();
  const { db } = persistence;
  const actorId = randomUUID();
  const roleId = randomUUID();
  const tag = `review-${randomUUID()}`;
  const note = "Synthetic staff-only decision notes";
  const providerRequest = vi.fn<typeof fetch>(async () => { throw new Error("Unexpected provider call"); });
  let api: Awaited<ReturnType<typeof open>> | undefined;
  try {
    await db.user.create({ data: { id: actorId, email: fixture.email, name: "Local reviewer", role: "ADMIN" } });
    const permission = await db.permission.upsert({ where: { key: "*" }, create: { key: "*" }, update: {} });
    await db.role.create({ data: { id: roleId, name: tag, assignments: { create: { userId: actorId } }, permissions: { create: { permissionId: permission.id } } } });
    const makeOrder = (suffix: string) => db.order.create({ data: { number: `${tag}-${suffix}`, idempotencyKey: `${tag}-${suffix}`, subtotal: 100, total: 100, shipping: 0, tax: 0, currency: "INR", status: "PAID",
      addressSnapshot: { contact: { email: "test-order-contact@example.test" } },
      payments: { create: { idempotencyKey: `${tag}-capture-${suffix}`, provider: "cashfree", gatewayTransactionId: `${tag}-secret-${suffix}`, currency: "INR", amount: 100, status: "CAPTURED", verifiedAt: new Date("2025-01-01") } },
    }, include: { payments: true } });
    const [order, other] = await Promise.all([makeOrder("a"), makeOrder("b")]);
    const paymentId = order.payments[0]!.id;
    const initialized = await createApp({ config: { ...config, USE_DATABASE: true }, persistence, providerRequest });
    api = await open(initialized.app);
    const call = (suffix = "", method = "GET", body?: unknown) => fetch(api!.base + suffix, { method, headers: { authorization: `Bearer ${token(actorId)}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const lookup = await (await call(`/order?orderNumber=${order.number}`)).text();
    expect(lookup).not.toContain("test-order-contact");
    expect(lookup).not.toContain("-secret-a");
    expect(JSON.parse(lookup).data).toMatchObject({ totalMinor: 10000, payments: [{ id: paymentId, amountMinor: 10000 }] });

    const dispute = { kind: "DISPUTE", orderId: order.id, paymentId, reason: "UNRECOGNIZED_CHARGE", reference: `${tag}-case`, amountMinor: 5501, dueDate: "2025-02-01", note };
    expect((await call("", "POST", { ...dispute, amountMinor: 10001 })).status).toBe(422);
    expect((await call("", "POST", { ...dispute, paymentId: other.payments[0]!.id })).status).toBe(422);
    const attempts = await Promise.all([call("", "POST", dispute), call("", "POST", dispute)]);
    expect(attempts.map(response => response.status).sort()).toEqual([200, 201]);
    const [first, retry] = await Promise.all(attempts.map(response => response.json()));
    const id = first.data.id;
    expect(retry.data.id).toBe(id);
    expect(first.data).toMatchObject({ status: "OPEN", overdue: true, revision: 0, amountMinor: 5501 });
    expect((await call("", "POST", { ...dispute, amountMinor: 5500 })).status).toBe(409);
    expect((await call(`/${id}`, "PATCH", { status: "CLEARED", note, revision: 0 })).status).toBe(409);
    expect((await call(`/${id}`, "PATCH", { status: "WON", note: "", revision: 0 })).status).toBe(422);
    expect((await call(`/${id}`, "PATCH", { status: "UNDER_REVIEW", note, revision: 0 })).status).toBe(200);
    expect((await call(`/${id}`, "PATCH", { status: "WON", note, revision: 0 })).status).toBe(409);
    expect((await call(`/${id}`, "PATCH", { status: "WON", note, revision: 1 })).status).toBe(200);
    expect((await call(`/${id}`, "PATCH", { status: "WON", note, revision: 1 })).status).toBe(200);
    const risk = await call("", "POST", { kind: "RISK", orderId: order.id, reason: "PAYOUT_ERROR", note });
    expect(risk.status).toBe(400);
    expect((await call("", "POST", { kind: "RISK", orderId: order.id, reason: "MANUAL_REVIEW", note })).status).toBe(201);
    const list = await (await call("?view=CLOSED&kind=DISPUTE")).json();
    expect(list.data.items).toContainEqual(expect.objectContaining({ id, status: "WON", overdue: false }));
    const audit = await db.auditLog.findMany({ where: { resourceId: id } });
    expect(audit).toHaveLength(3);
    expect(JSON.stringify(audit)).not.toContain(note);
    expect((await db.payment.findUniqueOrThrow({ where: { id: paymentId } })).status).toBe("CAPTURED");
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("PAID");
    expect(providerRequest).not.toHaveBeenCalled();
  } finally {
    await api?.close();
    await db.auditLog.deleteMany({ where: { userId: actorId } });
    await db.paymentReviewCase.deleteMany({ where: { order: { number: { startsWith: tag } } } });
    await db.payment.deleteMany({ where: { order: { number: { startsWith: tag } } } });
    await db.order.deleteMany({ where: { number: { startsWith: tag } } });
    await db.role.deleteMany({ where: { id: roleId } });
    await db.user.deleteMany({ where: { id: actorId } });
    await persistence.disconnect();
  }
});
