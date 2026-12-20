import crypto from "node:crypto";
import type { Server } from "node:http";
import { afterAll, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";
import { parseSettlementMoney, settlementTotals, type SettlementStatement } from "../src/payment-settlement-contract.js";

const environment = vi.hoisted(() => {
  const previous = process.env.STORE_ADMIN_EMAIL;
  const admin = `payout-${Math.random().toString(16).slice(2)}@example.test`;
  process.env.STORE_ADMIN_EMAIL = admin;
  return { previous, admin };
});

afterAll(() => {
  if (environment.previous === undefined) delete process.env.STORE_ADMIN_EMAIL;
  else process.env.STORE_ADMIN_EMAIL = environment.previous;
});

const config: AppConfig = {
  NODE_ENV: "test", PORT: 0, DATABASE_URL: process.env.DATABASE_URL || "mysql://unused", USE_DATABASE: false,
  JWT_SECRET: "test-settlement-access-secret-at-least-32-characters",
  JWT_REFRESH_SECRET: "test-settlement-refresh-secret-at-least-32-characters",
  INTEGRATION_ENCRYPTION_KEY: "test-settlement-vault-secret-at-least-32-characters",
  CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "",
  UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
};

const path = "/api/v1/admin/payments/settlements";
const payoutDate = "2025-01-03";
const capturedAt = new Date("2025-01-01T10:00:00Z");
const marker = "PRIVATE-SETTLEMENT-FIXTURE";
const statement = (reference: string): SettlementStatement => ({
  provider: "cashfree", reference, payoutDate, bankMinor: 8970, feeMinor: 530,
  entries: [{ kind: "CAPTURE", reference: "PAY_1", amountMinor: 12000 }, { kind: "REFUND", reference: "RF_1", amountMinor: 2500 }],
});

async function openApp(app: Awaited<ReturnType<typeof createApp>>["app"]) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  return { server, base: `http://127.0.0.1:${(server.address() as { port: number }).port}` };
}

const closeServer = (server: Server) => new Promise<void>(resolve => server.close(() => resolve()));
function request(base: string, suffix = "", init: { method?: string; body?: unknown; token?: string; key?: string } = {}) {
  return fetch(`${base}${path}${suffix}`, {
    method: init.method || "GET",
    headers: { "content-type": "application/json", ...(init.token ? { authorization: `Bearer ${init.token}` } : {}), ...(init.key ? { "idempotency-key": init.key } : {}) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

it("uses whole paise for settlement sums and negative bank adjustments", () => {
  expect(parseSettlementMoney("10.07")).toBe(1007);
  expect(parseSettlementMoney("-0.29")).toBe(-29);
  expect(parseSettlementMoney("1.001")).toBeNull();
  expect(parseSettlementMoney("1e8")).toBeNull();
  expect(settlementTotals(statement("PAYOUT"))).toEqual({ captureMinor: 12000, refundMinor: 2500, expectedBankMinor: 8970, differenceMinor: 0 });
});

it("requires staff payment access, validates the statement, and refuses non-durable writes", async () => {
  const { app, store } = await createApp({ config, persistence: null });
  const admin = store.createUser({ name: "Payout admin", email: environment.admin, role: "ADMIN", permissions: ["payments:read"] });
  const customer = store.createUser({ name: "Buyer", email: "settlement-fixture@example.test", role: "CUSTOMER", permissions: ["*"] });
  const sign = (user: typeof admin | typeof customer) => signAccessToken({ sub: user.id, role: user.role, permissions: ["*"] }, config.JWT_SECRET);
  const { server, base } = await openApp(app);
  try {
    expect((await request(base)).status).toBe(401);
    expect((await request(base, "", { token: sign(customer) })).status).toBe(403);
    expect((await request(base, "", { method: "POST", token: sign(admin), body: statement("TEST") })).status).toBe(403);
    expect((await request(base, "?page=0", { token: sign(admin) })).status).toBe(400);
    admin.permissions.push("settlements:update");
    const invalid = statement("TEST");
    invalid.entries.push({ ...invalid.entries[0]! });
    expect((await request(base, "", { method: "POST", token: sign(admin), body: invalid, key: "settlement-invalid" })).status).toBe(400);
    const unavailable = await request(base, "", { method: "POST", token: sign(admin), body: statement("TEST"), key: "settlement-valid" });
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get("cache-control")).toBe("private, no-store");
  } finally { await closeServer(server); }
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("reconciles verified local INR payment and refund records atomically, reporting discrepancies and preventing repeated allocation", async () => {
  const database = new PrismaPersistence();
  const adminId = crypto.randomUUID(), roleId = crypto.randomUUID(), orderId = crypto.randomUUID();
  const prefix = `recon-${crypto.randomUUID()}`;
  const providerRequest = vi.fn<typeof fetch>(async () => { throw new Error("Provider calls are unavailable for this fixture"); });
  let server: Server | undefined;
  try {
    await database.db.user.create({ data: { id: adminId, name: "Settlement DB admin", email: environment.admin, role: "ADMIN" } });
    const permission = await database.db.permission.upsert({ where: { key: "*" }, update: {}, create: { key: "*" } });
    await database.db.role.create({ data: { id: roleId, name: `Settlement fixture ${roleId}`, permissions: { create: { permissionId: permission.id } }, assignments: { create: { userId: adminId } } } });
    const order = await database.db.order.create({ data: { id: orderId, number: `SETTLEMENT-${orderId}`, currency: "INR", subtotal: 120, tax: 0, shipping: 0, total: 120, status: "PAID",
      addressSnapshot: { contact: { email: `${marker}@example.test` } }, idempotencyKey: orderId, createdAt: capturedAt,
    } });
    const payment = await database.db.payment.create({ data: {
      orderId, provider: "cashfree", status: "PARTIALLY_REFUNDED", currency: "INR", amount: 120, gatewayTransactionId: `${prefix}-capture`, externalId: `${marker}-provider-order`,
      idempotencyKey: `${prefix}-payment`, createdAt: capturedAt, verifiedAt: capturedAt,
    } });
    const refund = await database.db.refund.create({ data: { paymentId: payment.id, externalId: `${prefix}-refund`, status: "SUCCEEDED", amount: 25, idempotencyKey: `${prefix}-refund`, createdAt: capturedAt } });
    const statementFor = (suffix: string): SettlementStatement => ({ ...statement(`${prefix}-${suffix}`), entries: [
      { kind: "CAPTURE", reference: payment.gatewayTransactionId!, amountMinor: 12000 }, { kind: "REFUND", reference: refund.externalId!, amountMinor: 2500 },
    ] });
    const { app } = await createApp({ config: { ...config, USE_DATABASE: true }, persistence: database, providerRequest });
    const opened = await openApp(app); server = opened.server;
    const token = signAccessToken({ sub: adminId, role: "ADMIN", permissions: [] }, config.JWT_SECRET);
    const post = (body: SettlementStatement, key: string) => request(opened.base, "", { method: "POST", body, token, key });
    const get = (id: string) => request(opened.base, `/${id}`, { token });
    const reconcile = (id: string, revision: number) => request(opened.base, `/${id}/reconcile`, { token, method: "POST", body: { revision } });

    const candidate = statementFor("statement-a");
    const discrepant = { ...candidate, bankMinor: 9000, entries: [candidate.entries[0]!, { ...candidate.entries[1]!, amountMinor: 2600 }] };
    expect((await post(discrepant, "")).status).toBe(400);
    const attempted = await Promise.all([post(discrepant, `${prefix}-retry`), post(discrepant, `${prefix}-retry`)]);
    expect(attempted.map(response => response.status).sort()).toEqual([200, 201]);
    const [created, replay] = await Promise.all(attempted.map(response => response.json()));
    const id = created.data.id;
    expect(replay.data.id).toBe(id);
    expect(created.data).toMatchObject({ canReconcile: false, differenceMinor: 130, status: "REVIEW", entries: [
      { match: "MATCHED", orderNumber: order.number }, { match: "AMOUNT_MISMATCH", recordedAmountMinor: 2500 },
    ] });
    expect((await post(candidate, `${prefix}-retry`)).status).toBe(409);
    expect((await post(candidate, `${prefix}-duplicate-ref`)).status).toBe(409);
    expect((await reconcile(id, 0)).status).toBe(409);
    expect(await database.db.paymentSettlementEntry.count({ where: { paymentId: payment.id } })).toBe(0);

    const edit = (revision: number) => request(opened.base, `/${id}`, { method: "PUT", token, body: { revision, statement: candidate } });
    const corrected = await edit(0);
    expect(corrected.status).toBe(200);
    const detail = await corrected.text();
    expect(detail).not.toContain(marker);
    expect(JSON.parse(detail).data).toMatchObject({ differenceMinor: 0, canReconcile: true, revision: 1 });
    expect((await edit(0)).status).toBe(409);

    const competitor = await (await post(statementFor("statement-b"), `${prefix}-b`)).json();
    const contenders = await Promise.all([reconcile(id, 1), reconcile(competitor.data.id, 0)]);
    expect(contenders.map(response => response.status).sort()).toEqual([200, 409]);
    const [a, b] = await Promise.all([get(id).then(response => response.json()), get(competitor.data.id).then(response => response.json())]);
    const winner = a.data.status === "RECONCILED" ? a.data : b.data;
    const loser = a.data.status === "RECONCILED" ? b.data : a.data;
    expect(loser).toMatchObject({ status: "REVIEW", entries: [{ match: "ALREADY_RECONCILED" }, { match: "ALREADY_RECONCILED" }] });
    expect(winner).toMatchObject({ status: "RECONCILED", canReconcile: false, differenceMinor: 0 });
    expect((await reconcile(winner.id, 0)).status).toBe(200);
    expect(await database.db.paymentSettlementEntry.count({ where: { paymentId: payment.id } })).toBe(1);
    expect(await database.db.paymentSettlementEntry.count({ where: { refundId: refund.id } })).toBe(1);
    expect(await database.db.auditLog.count({ where: { userId: adminId, action: "payment_settlement.reconciled" } })).toBe(1);
    expect(await database.db.payment.findUnique({ where: { id: payment.id }, select: { status: true } })).toEqual({ status: "PARTIALLY_REFUNDED" });
    expect(providerRequest).not.toHaveBeenCalled();
  } finally {
    if (server) await closeServer(server);
    await database.db.paymentSettlement.deleteMany({ where: { reference: { startsWith: prefix } } });
    await database.db.refund.deleteMany({ where: { payment: { orderId } } });
    await database.db.payment.deleteMany({ where: { orderId } });
    await database.db.order.deleteMany({ where: { id: orderId } });
    await database.db.auditLog.deleteMany({ where: { userId: adminId } });
    await database.db.userRoleAssignment.deleteMany({ where: { userId: adminId } });
    await database.db.role.deleteMany({ where: { id: roleId } });
    await database.db.user.deleteMany({ where: { id: adminId } });
    await database.disconnect();
  }
});
