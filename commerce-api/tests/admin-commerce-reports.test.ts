import crypto from "node:crypto";
import type { Server } from "node:http";
import { afterAll, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";

const environment = vi.hoisted(() => {
  const previous = process.env.STORE_ADMIN_EMAIL;
  const admin = `reports-${Math.random().toString(16).slice(2)}@example.test`;
  process.env.STORE_ADMIN_EMAIL = admin;
  return { previous, admin };
});

afterAll(() => {
  if (environment.previous === undefined) delete process.env.STORE_ADMIN_EMAIL;
  else process.env.STORE_ADMIN_EMAIL = environment.previous;
});

const config: AppConfig = {
  NODE_ENV: "test", PORT: 0, DATABASE_URL: process.env.DATABASE_URL || "mysql://unused", USE_DATABASE: false,
  JWT_SECRET: "test-report-access-secret-at-least-32-characters",
  JWT_REFRESH_SECRET: "test-report-refresh-secret-at-least-32-characters",
  INTEGRATION_ENCRYPTION_KEY: "test-report-vault-secret-at-least-32-characters",
  CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "",
  UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
};

const reportDate = "2041-01-02";
const from = new Date("2041-01-01T18:30:00.000Z");
const until = new Date("2041-01-02T18:30:00.000Z");
const dates = `from=${reportDate}&to=${reportDate}`;
const placed = { subtotal: 150, tax: 0, shipping: 50.25, discount: 0, total: 200.25 };
const secret = "PRIVATE-REPORT-FIXTURE";

async function openApp(app: Awaited<ReturnType<typeof createApp>>["app"]) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  return { server, base: `http://127.0.0.1:${(server.address() as { port: number }).port}` };
}

const closeServer = (server: Server) => new Promise<void>(resolve => server.close(() => resolve()));

function reportRequest(base: string, kind: "payments" | "shipping", query = dates, exportCsv = false, token?: string) {
  return fetch(`${base}/api/v1/admin/${kind}/report${exportCsv ? "/export" : ""}?${query}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

it("applies report scopes, caps the preview and protects CSV cells on the memory service", async () => {
  const { app, store } = await createApp({ config, persistence: null });
  const admin = store.createUser({ name: "Report admin", email: environment.admin, role: "ADMIN", permissions: ["orders:read"] });
  const customer = store.createUser({ name: "Report customer", email: "report-check@example.test", role: "CUSTOMER", permissions: ["*"] });
  const sign = (user: typeof admin | typeof customer) => signAccessToken({ sub: user.id, role: user.role, permissions: ["*"] }, config.JWT_SECRET);
  for (let index = 0; index < 51; index++) {
    const order = store.createOrder({ ...placed, lines: [], status: "CONFIRMED", idempotencyKey: `reports:${index}`,
      invoiceSnapshot: { paymentMethod: "cod", shipping: { line1: secret } },
    });
    order.createdAt = from.toISOString();
    order.number = index === 0 ? "=dangerous-spreadsheet-text" : `REPORT-${index}`;
  }
  const { server, base } = await openApp(app);
  try {
    expect((await reportRequest(base, "shipping")).status).toBe(401);
    expect((await reportRequest(base, "shipping", dates, false, sign(customer))).status).toBe(403);
    expect((await reportRequest(base, "payments", dates, false, sign(admin))).status).toBe(403);
    expect((await reportRequest(base, "shipping", dates, true, sign(admin))).status).toBe(403);
    expect((await reportRequest(base, "shipping", "from=2041-01-01&to=2041-05-01", false, sign(admin))).status).toBe(400);
    expect((await reportRequest(base, "shipping", `${dates}&state=CAPTURED`, false, sign(admin))).status).toBe(400);

    const report = await reportRequest(base, "shipping", dates, false, sign(admin));
    expect(report.status).toBe(200);
    expect(report.headers.get("cache-control")).toBe("private, no-store");
    const { data } = await report.json();
    expect(data).toMatchObject({ orderCount: 51, states: { NO_SHIPMENT: 51 }, shippingCharged: 2562.75 });
    expect(data.rows).toHaveLength(50);

    admin.permissions.push("shipping:export");
    const exported = await reportRequest(base, "shipping", dates, true, sign(admin));
    expect(exported.status).toBe(200);
    expect(exported.headers.get("content-disposition")).toContain("pikaanghana-shipping-report.csv");
    const csv = await exported.text();
    expect(csv.trimEnd().split("\r\n")).toHaveLength(52);
    expect(csv).toContain(`"'=dangerous-spreadsheet-text"`);
    expect(csv).not.toContain(secret);
  } finally { await closeServer(server); }
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("reports durable INR captures, refunds, COD and current shipments from both endpoints", async () => {
  const database = new PrismaPersistence();
  const adminId = crypto.randomUUID(), roleId = crypto.randomUUID();
  const orderIds: string[] = [];
  let server: Server | undefined;
  const createOrder = async (input: Parameters<typeof database.db.order.create>[0]["data"]) => {
    const order = await database.db.order.create({ data: input });
    orderIds.push(order.id);
    return order;
  };
  const orderInfo = (orderStatus: "CONFIRMED" | "CANCELLED" | "RETURNED" | "SHIPPED", date: Date = from) => {
    const id = crypto.randomUUID();
    return { ...placed, id, number: `REPORT-${id}`, status: orderStatus, idempotencyKey: `reports:${id}`, createdAt: date };
  };
  try {
    await database.db.user.create({ data: { id: adminId, name: "Report DB admin", email: environment.admin, role: "ADMIN" } });
    const permission = await database.db.permission.upsert({ where: { key: "*" }, update: {}, create: { key: "*" } });
    await database.db.role.create({ data: { id: roleId, name: `Reports checker ${adminId}`, permissions: { create: { permissionId: permission.id } }, assignments: { create: { userId: adminId } } } });
    const online = await createOrder({ ...orderInfo("SHIPPED"), addressSnapshot: { paymentMethod: "cashfree", contact: { email: `${secret}@example.test` } } });
    const paid = await database.db.payment.create({ data: { orderId: online.id, provider: "cashfree", status: "PARTIALLY_REFUNDED", currency: "INR", amount: 200.25,
      externalId: secret, idempotencyKey: `paid-${online.id}`, createdAt: from,
      refunds: { create: [["SUCCEEDED", 30.1], ["PENDING", 11.25], ["FAILED", 12]].map(([status, amount]) => ({ status: String(status), amount: Number(amount), idempotencyKey: `refund-${online.id}-${status}` })) },
    } });
    // A later unsuccessful attempt must neither hide the capture nor add its face value to captured funds.
    await database.db.payment.create({ data: { orderId: online.id, provider: "development", status: "FAILED", currency: "INR", amount: paid.amount,
      idempotencyKey: `attempt-${online.id}`, createdAt: new Date(from.getTime() + 1000),
    } });
    await database.db.shipment.createMany({ data: [
      { orderId: online.id, provider: "shiprocket", status: "SHIPPED", idempotencyKey: `ship-1-${online.id}`, createdAt: from },
      { orderId: online.id, provider: "shiprocket", status: "UNDELIVERED", awb: secret, idempotencyKey: `ship-2-${online.id}`, createdAt: new Date(from.getTime() + 1000) },
    ] });
    const cod = await createOrder({ ...orderInfo("RETURNED"), total: 175.75, shipping: 0, addressSnapshot: { paymentMethod: "cod", manualReimbursement: { method: "MANUAL_COD", amount: 15.55, currency: "INR" } } });
    await createOrder({ ...orderInfo("CANCELLED"), addressSnapshot: { paymentMethod: "cod" } });
    const boundary = await createOrder({ ...orderInfo("CONFIRMED", until), addressSnapshot: { paymentMethod: "cod" } });
    const foreign = await createOrder({ ...orderInfo("CONFIRMED"), currency: "USD", addressSnapshot: { paymentMethod: "cod" } });

    const { app } = await createApp({ config: { ...config, USE_DATABASE: true }, persistence: database });
    const opened = await openApp(app); server = opened.server;
    const token = signAccessToken({ sub: adminId, role: "ADMIN", permissions: [] }, config.JWT_SECRET);
    const request = (kind: "payments" | "shipping", query = dates, exportCsv = false) => reportRequest(opened.base, kind, query, exportCsv, token);
    const response = await request("payments");
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toContain(secret);
    expect(text).not.toContain(boundary.number);
    expect(text).not.toContain(foreign.number);
    const { data: payment } = JSON.parse(text);
    expect(payment).toMatchObject({ kind: "payments", currency: "INR", orderCount: 3,
      states: { PARTIALLY_REFUNDED: 1, CASH_ON_DELIVERY: 2 },
      captured: 200.25, refunded: 30.10, refundPending: 11.25, codOrderValue: 175.75, codReimbursed: 15.55,
    });
    expect(payment.rows).toEqual(expect.arrayContaining([expect.objectContaining({ orderNumber: online.number, method: "cashfree", captured: 200.25 })]));

    const cash = await (await request("payments", `${dates}&state=CASH_ON_DELIVERY`)).json();
    expect(cash.data).toMatchObject({ orderCount: 2, captured: 0, codReimbursed: 15.55 });
    expect(cash.data.rows).toEqual(expect.arrayContaining([expect.objectContaining({ orderNumber: cod.number, paymentState: "CASH_ON_DELIVERY" })]));
    const shipping = await (await request("shipping", `${dates}&state=EXCEPTION`)).json();
    expect(shipping.data).toMatchObject({ kind: "shipping", orderCount: 1, states: { EXCEPTION: 1 }, shippingCharged: 50.25,
      rows: [expect.objectContaining({ orderNumber: online.number, shipmentStatus: "UNDELIVERED", shipmentState: "EXCEPTION", provider: "shiprocket" })],
    });
    const exported = await request("shipping", `${dates}&state=EXCEPTION`, true);
    expect(exported.status).toBe(200);
    const csv = await exported.text();
    expect(csv).toContain(online.number);
    expect(csv).not.toContain(secret);
    expect(csv).not.toContain(cod.number);
    expect(await database.db.auditLog.findFirst({ where: { userId: adminId, action: "shipping.report_exported" }, select: { after: true } })).toEqual({ after: { from: reportDate, to: reportDate, state: "EXCEPTION", count: 1 } });
  } finally {
    if (server) await closeServer(server);
    await database.db.refund.deleteMany({ where: { payment: { orderId: { in: orderIds } } } });
    await database.db.payment.deleteMany({ where: { orderId: { in: orderIds } } });
    await database.db.shipment.deleteMany({ where: { orderId: { in: orderIds } } });
    await database.db.order.deleteMany({ where: { id: { in: orderIds } } });
    await database.db.auditLog.deleteMany({ where: { userId: adminId } });
    await database.db.userRoleAssignment.deleteMany({ where: { userId: adminId } });
    await database.db.role.deleteMany({ where: { id: roleId } });
    await database.db.user.deleteMany({ where: { id: adminId } });
    await database.disconnect();
  }
});
