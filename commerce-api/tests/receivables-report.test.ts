import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { exportAdminReceivablesReport, readAdminReceivablesReport, receivablesReportCsv, receivablesReportExportQuery, receivablesReportQuery } from "../src/admin-receivables-report.js";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { PrismaPersistence } from "../src/persistence.js";
import { manualReimbursementSource } from "../src/manual-reimbursements.js";
import { signAccessToken } from "../src/security.js";

const environment = vi.hoisted(() => {
  const previous = process.env.STORE_ADMIN_EMAIL;
  const admin = `receivables-report-${Math.random().toString(16).slice(2)}@example.test`;
  process.env.STORE_ADMIN_EMAIL = admin;
  return { previous, admin };
});
afterAll(() => {
  if (environment.previous === undefined) delete process.env.STORE_ADMIN_EMAIL;
  else process.env.STORE_ADMIN_EMAIL = environment.previous;
});

it("validates inclusive date ranges, ageing bands and separate preview/export filters", () => {
  const base = { from: "2024-01-01", to: "2024-12-31", age: "31+", kind: "COD" };
  expect(receivablesReportQuery.parse(base).page).toBe(1);
  expect(receivablesReportQuery.safeParse({ ...base, to: "2025-01-01" }).success).toBe(false);
  expect(receivablesReportQuery.safeParse({ ...base, to: "2023-12-30" }).success).toBe(false);
  expect(receivablesReportQuery.safeParse({ ...base, age: "1-3" }).success).toBe(false);
  expect(receivablesReportExportQuery.safeParse({ ...base, page: 2 }).success).toBe(false);
});

it("gates the report and export with separate permissions and never caches private data", async () => {
  const config: AppConfig = {
    NODE_ENV: "test", PORT: 0, DATABASE_URL: "mysql://unused", USE_DATABASE: false,
    JWT_SECRET: "test-receivables-report-secret-at-least-32-characters", JWT_REFRESH_SECRET: "test-receivables-report-refresh-at-least-32-characters",
    INTEGRATION_ENCRYPTION_KEY: "test-receivables-report-vault-at-least-32-characters", CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "",
    UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
  };
  const { app, store } = await createApp({ config, persistence: null });
  const user = store.createUser({ name: "Receivables report admin", email: environment.admin, role: "ADMIN", permissions: ["payments:read"] });
  const token = signAccessToken({ sub: user.id, role: "ADMIN", permissions: ["*"] }, config.JWT_SECRET);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const endpoint = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1/admin/payments/receivables-report`;
  const dates = "from=2006-12-05&to=2006-12-05";
  const request = (suffix: string, query = dates, authenticate = true) => fetch(`${endpoint}${suffix}?${query}`, authenticate ? { headers: { authorization: `Bearer ${token}` } } : undefined);
  try {
    expect((await request("", dates, false)).status).toBe(401);
    expect((await request("/export")).status).toBe(403);
    expect((await request("", `${dates}&kind=UNKNOWN`)).status).toBe(400);
    const unavailable = await request("");
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get("cache-control")).toBe("private, no-store");
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("reports only supportable unsettled evidence and distinguishes COD parcels, refunds and incomplete records", async () => {
  const persistence = new PrismaPersistence();
  const db = persistence.db;
  const tag = `Ageing-${randomUUID()}`;
  const when = new Date("2006-12-04T18:30:00Z");
  const day = "2006-12-05";
  const actorId = randomUUID();
  const payments: string[] = [];
  const refunds: string[] = [];
  const settlements: string[] = [];
  const orders: string[] = [];
  const shipments: string[] = [];
  const remittances: string[] = [];
  let productId: string | undefined;
  let categoryId: string | undefined;
  const order = async (suffix: string, status: "DELIVERED" | "PACKED" | "PAYMENT_PENDING" = "PAYMENT_PENDING", cod = false) => {
    const record = await db.order.create({ data: { number: suffix.startsWith("+") ? `${suffix}-${tag}` : `${tag}-${suffix}`, total: 120.02, subtotal: 120.02, tax: 0, shipping: 0,
      status, addressSnapshot: cod ? { paymentMethod: "cod", contact: { email: `${tag}@example.test` } } : {}, idempotencyKey: `${tag}-${suffix}`, createdAt: when,
    } });
    orders.push(record.id);
    return record;
  };
  const payment = async (suffix: string, status: "CAPTURED" | "PARTIALLY_REFUNDED" | "REFUNDED" | "AUTHORIZED" = "CAPTURED", reference = `${tag}-${suffix}`, verifiedAt: Date | null = when) => {
    const target = await order(suffix);
    const record = await db.payment.create({ data: { orderId: target.id, amount: 120.02, currency: "INR", provider: "cashfree", status,
      idempotencyKey: `${tag}-${suffix}`, gatewayTransactionId: reference, verifiedAt, createdAt: when,
    } });
    payments.push(record.id);
    return record;
  };
  const refund = async (paymentId: string, suffix: string, amount: number, status: string) => {
    const record = await db.refund.create({ data: { paymentId, amount, status, idempotencyKey: `${tag}-${suffix}`, externalId: `${tag}-${suffix}`, createdAt: when } });
    refunds.push(record.id);
    return record;
  };
  const shipment = async (orderId: string, suffix: string, itemId?: string, expected?: bigint) => {
    const record = await db.shipment.create({ data: { orderId, provider: "manual", courier: "Courier fixture", status: "DELIVERED", awb: `${tag}-${suffix}`, createdAt: when,
      idempotencyKey: `${itemId ? "parcel:" : "manual:"}${tag}-${suffix}`, codExpectedMinor: expected,
      allocations: itemId ? { create: { orderItemId: itemId, quantity: 1 } } : undefined,
      events: { create: { status: "DELIVERED", occurredAt: when, providerEventId: `${tag}-${suffix}` } },
    } });
    shipments.push(record.id);
    return record;
  };
  try {
    await db.user.create({ data: { id: actorId, name: "Ageing fixture", email: `${tag}@example.test` } });
    const cancelled = await payment("+capture", "CAPTURED", `${tag}-valid-capture`);
    await db.order.update({ where: { id: cancelled.orderId }, data: { status: "CANCELLED" } });
    const hook = await payment("legacy-hook", "CAPTURED", `${tag}-hook`, null);
    await db.payment.update({ where: { id: hook.id }, data: { createdAt: new Date("2006-12-03"), transactions: { create: {
      providerEventId: `${tag}-capture-event`, kind: "CAPTURED", amount: hook.amount, safePayload: {}, createdAt: when,
    } } } });
    const inconsistent = await payment("bad-hook", "CAPTURED", `${tag}-bad-hook`, null);
    await db.paymentTransaction.create({ data: { paymentId: inconsistent.id, providerEventId: `${tag}-bad-capture-event`, kind: "CAPTURED", amount: 17.88, safePayload: {}, createdAt: when } });
    const partial = await payment("partial", "PARTIALLY_REFUNDED");
    await refund(partial.id, "partial-refund", 20.03, "SUCCEEDED");
    const full = await payment("full", "REFUNDED");
    await refund(full.id, "full-refund", 120.02, "SUCCEEDED");
    const pending = await payment("pending");
    await refund(pending.id, "pending-refund", 1.01, "PENDING");
    await payment("missing", "CAPTURED", "", null);
    await payment("authorised", "AUTHORIZED");
    await payment("duplicate-a", "CAPTURED", `${tag}-duplicate`);
    await payment("duplicate-b", "CAPTURED", `${tag.toLowerCase()}-duplicate`);
    const capture = await payment("settled");
    const settlement = await db.paymentSettlement.create({ data: { provider: "cashfree", reference: `${tag}-settled`, payoutDate: new Date(day), bankMinor: 12002n, feeMinor: 0n,
      requestKey: randomUUID(), requestHash: randomUUID(), reconciledAt: when,
      entries: { create: { position: 0, reference: `${tag}-settled`, kind: "CAPTURE", amountMinor: 12002n, paymentId: capture.id } },
    } });
    settlements.push(settlement.id);
    await order("no-shipment", "DELIVERED", true);
    const whole = await order("whole", "DELIVERED", true);
    await shipment(whole.id, "whole");
    const returned = await order("returned", "DELIVERED", true);
    await shipment(returned.id, "returned");
    await db.orderHistory.create({ data: { orderId: returned.id, fromStatus: "RETURNED", toStatus: "RETURNED", createdAt: when, source: manualReimbursementSource } });
    const split = await order("split", "PACKED", true);
    const product = await db.product.create({ data: { name: tag, slug: tag, description: "Test only", category: { create: { name: tag, slug: tag } },
      variants: { create: { price: 60.01, mrp: 60.01, title: tag, sku: tag, attributes: {}, weightGrams: 100 } },
    }, include: { variants: true } });
    productId = product.id;
    categoryId = product.categoryId;
    const item = await db.orderItem.create({ data: { orderId: split.id, variantId: product.variants[0]!.id, name: tag, sku: tag, attributes: {}, unitPrice: 60.01, quantity: 2, tax: 0 } });
    const settledParcel = await shipment(split.id, "first", item.id, 6001n);
    await shipment(split.id, "second", item.id, 6001n);
    const remittance = await db.codRemittance.create({ data: { reference: tag, courier: "Courier fixture", courierKey: "courier fixture", sourceHash: randomUUID(), remittedDate: new Date(day),
      receivedMinor: 6001n, reconciledAt: when, entries: { create: { position: 0, awb: `${tag}-first`, collectedMinor: 6001n, feeMinor: 0n, orderId: split.id, shipmentId: settledParcel.id } },
    } });
    remittances.push(remittance.id);

    const query = { from: day, to: day, page: 1 } as const;
    const report = await readAdminReceivablesReport(db, query);
    const rows = report.rows.filter(row => row.orderNumber.includes(tag));
    expect(rows).toHaveLength(12);
    expect(report.buckets["31+"]).toEqual({ count: 5, gatewayMinor: "34003", codMinor: "18003" });
    expect(report.reviewCount).toBe(7);
    expect(rows.filter(row => row.review).map(row => row.review).sort()).toEqual([
      "CAPTURE_EVIDENCE_MISSING", "CAPTURE_EVIDENCE_MISSING", "CAPTURE_REFERENCE_AMBIGUOUS", "CAPTURE_REFERENCE_AMBIGUOUS", "COD_REIMBURSEMENT_REVIEW", "REFUND_REVIEW", "SHIPMENT_EVIDENCE_MISSING",
    ]);
    expect(rows.filter(row => row.kind === "COD" && row.scope === "PARCEL")).toMatchObject([{ amountMinor: "6001", referenceDate: day }]);
    expect((await readAdminReceivablesReport(db, { ...query, from: "2006-12-04", to: "2006-12-04" })).rows).toEqual([]);
    expect((await readAdminReceivablesReport(db, { ...query, kind: "COD", age: "0-7" })).rows).toEqual([]);
    const exportReport = await exportAdminReceivablesReport(db, { from: day, to: day }, actorId);
    const csv = receivablesReportCsv(exportReport);
    expect(csv).toContain(`"'+capture-${tag}"`);
    expect(csv).toContain("\"99.99\"");
    expect(csv).not.toContain("@example.test");
    expect(csv).not.toContain(`${tag}-second`);
    expect(await db.auditLog.count({ where: { userId: actorId, action: "settlements.receivables_exported" } })).toBe(1);
  } finally {
    await db.auditLog.deleteMany({ where: { userId: actorId } });
    await db.codRemittance.deleteMany({ where: { id: { in: remittances } } });
    await db.paymentSettlement.deleteMany({ where: { id: { in: settlements } } });
    await db.refund.deleteMany({ where: { id: { in: refunds } } });
    await db.paymentTransaction.deleteMany({ where: { paymentId: { in: payments } } });
    await db.payment.deleteMany({ where: { id: { in: payments } } });
    await db.trackingEvent.deleteMany({ where: { shipmentId: { in: shipments } } });
    await db.shipment.deleteMany({ where: { id: { in: shipments } } });
    await db.order.deleteMany({ where: { id: { in: orders } } });
    if (productId) await db.product.delete({ where: { id: productId } });
    if (categoryId) await db.category.delete({ where: { id: categoryId } });
    await db.user.deleteMany({ where: { id: actorId } });
    await persistence.disconnect();
  }
});
