import { createHash, randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { PrismaPersistence } from "../src/persistence.js";
import { indiaCalendarDate, performanceQuery, readStorePerformance } from "../src/store-performance.js";
import { readStoreTraffic, recordStoreTraffic, trafficEventSchema } from "../src/store-traffic.js";
import { auditEvidenceQuery, dashboardLayoutSchema, exportStaffAuditEvidence, readDashboardLayout, readStaffAudit, readStoreOperations, saveDashboardLayout, staffAuditCsv } from "../src/store-operations.js";

const localDb = process.env.RUN_DB_TESTS === "1";

it("accepts bounded report filters and rejects arbitrary traffic payloads and duplicate widgets", () => {
  expect(performanceQuery.parse({ from: "2025-01-01", to: "2025-01-05" }).interval).toBe("DAY");
  expect(performanceQuery.safeParse({ from: "2025-01-01", to: "2025-05-01" }).success).toBe(false);
  expect(performanceQuery.safeParse({ from: "2025-01-01", to: "2025-05-01", interval: "MONTH" }).success).toBe(true);
  expect(trafficEventSchema.safeParse({ event: "SEARCH", session: randomUUID(), visitor: randomUUID(), query: "Private search" }).success).toBe(false);
  expect(dashboardLayoutSchema.safeParse({ widgets: ["SALES", "SALES"] }).success).toBe(false);
  expect(auditEvidenceQuery.safeParse({ from: "2005-03-01", to: "2006-03-29" }).success).toBe(false);
});

it.skipIf(!localDb)("packages date-scoped audit evidence with pseudonymous references, a digest and a download log", async () => {
  const persistence = new PrismaPersistence(), { db } = persistence;
  const actorId = randomUUID(), logId = randomUUID();
  try {
    await db.user.create({ data: { id: actorId, name: "Audit evidence fixture" } });
    await db.auditLog.create({ data: { id: logId, userId: actorId, action: "fixture.document_downloaded", resource: "local-evidence-fixture",
      resourceId: "private@example.test", after: { secret: "Private fixture payload" }, createdAt: new Date("2005-04-03T18:30:00Z"),
    } });
    const bundle = await exportStaffAuditEvidence(db, { from: "2005-04-04", to: "2005-04-04", resource: "local-evidence-fixture" }, actorId, "test-pseudonym-key");
    expect(bundle.evidence).toMatchObject({ interval: { timezone: "Asia/Kolkata" }, eventCount: 1, events: [{ id: logId, actorReference: expect.stringMatching(/^[\da-f]{64}$/), resourceReference: expect.stringMatching(/^[\da-f]{64}$/) }] });
    expect(bundle.sha256).toBe(createHash("sha256").update(JSON.stringify(bundle.evidence)).digest("hex"));
    const serialized = JSON.stringify(bundle);
    for (const privateValue of [actorId, "Private fixture payload", "private@example.test"]) expect(serialized).not.toContain(privateValue);
    expect(await db.auditLog.count({ where: { userId: actorId, action: "audit.evidence_exported" } })).toBe(1);
    expect((await readStaffAudit(db, { resource: "local-evidence-fixture", kind: "EXPORT", page: 1 })).items.some(item => item.id === logId)).toBe(true);
    expect((await readStaffAudit(db, { resource: "local-evidence-fixture", kind: "CHANGE", page: 1 })).items.some(item => item.id === logId)).toBe(false);
  } finally {
    await db.auditLog.deleteMany({ where: { userId: actorId } });
    await db.user.deleteMany({ where: { id: actorId } });
    await persistence.disconnect();
  }
});

it.skipIf(!localDb)("aggregates INR order placement, capture/refund evidence, customer cohorts and status counts in India time", async () => {
  const persistence = new PrismaPersistence();
  const { db } = persistence;
  const tag = `insights-${randomUUID()}`;
  const uid = randomUUID();
  const buyerDate = new Date("2005-03-28T19:15:00Z");
  try {
    await db.user.create({ data: { id: uid, name: "Synthetic buyer", email: `${tag}@example.test`, createdAt: buyerDate } });
    const create = (suffix: string, createdAt: string, kind: "gateway" | "cod" | "unverified" | "failed", refund = false) => db.order.create({ data: {
      number: `${tag}-${suffix}`, idempotencyKey: `${tag}-${suffix}`, userId: uid, createdAt: new Date(createdAt),
      currency: "INR", subtotal: 100, total: 110, discount: 10, tax: 10, shipping: 10, status: kind === "cod" ? "DELIVERED" : kind === "failed" ? "FAILED" : "PAID",
      addressSnapshot: { paymentMethod: kind === "cod" ? "cod" : "cashfree", shipping: { state: "Telangana" } },
      history: { create: kind === "cod" ? [{ source: "SPLIT_FULFILLMENT", fromStatus: "SHIPPED", toStatus: "DELIVERED" }] : [{ source: "CHECKOUT", toStatus: "PAID" }] },
      ...(kind === "gateway" || kind === "unverified" ? { payments: { create: { idempotencyKey: `${tag}-capture-${suffix}`, provider: "cashfree", currency: "INR", status: refund ? "PARTIALLY_REFUNDED" : "CAPTURED", amount: 110,
        gatewayTransactionId: `${tag}-txn-${suffix}`, verifiedAt: kind === "gateway" ? new Date(createdAt) : null,
        ...(refund ? { refunds: { create: { amount: 5.01, status: "SUCCEEDED", idempotencyKey: `${tag}-refund` } } } : {}),
      } } } : {}),
    } });
    await create("before", "2005-03-28T17:00:00Z", "gateway");
    await create("paid", "2005-03-28T18:30:00Z", "gateway", true);
    await create("cod", "2005-03-30T00:00:00Z", "cod");
    await create("unverified", "2005-03-30T00:00:00Z", "unverified");
    await create("failure", "2005-03-30T00:00:00Z", "failed");
    const daily = await readStorePerformance(db, { from: "2005-03-29", to: "2005-03-30", interval: "DAY" });
    expect(daily.totals).toMatchObject({ orders: 2, grossMinor: "20000", discountsMinor: "2000", refundMinor: "501", revenueMinor: "21499", averageOrderMinor: "11000", netMerchandiseMinor: null });
    expect(daily.customers).toMatchObject({ newAccounts: 1, returningBuyers: 1, newBuyers: 0, repeatBasisPoints: 10000 });
    expect(daily.periods).toMatchObject([{ period: "2005-03-29", orders: 1, newAccounts: 1, statuses: { PAID: 1 } }, { period: "2005-03-30", orders: 1, statuses: { DELIVERED: 1, FAILED: 1, PAID: 1 } }]);
    expect(daily.ranks.states[0]).toMatchObject({ name: "Telangana", orders: 2 });
    const weeks = await readStorePerformance(db, { from: "2005-03-29", to: "2005-04-05", interval: "WEEK" });
    expect(weeks.periods.map(row => row.period)).toEqual(["2005-03-28", "2005-04-04"]);
  } finally {
    await db.refund.deleteMany({ where: { payment: { order: { number: { startsWith: tag } } } } });
    await db.payment.deleteMany({ where: { order: { number: { startsWith: tag } } } });
    await db.order.deleteMany({ where: { number: { startsWith: tag } } });
    await db.user.deleteMany({ where: { id: uid } });
    await persistence.disconnect();
  }
});

it.skipIf(!localDb)("records hashed consented browser events once, reports mature abandonment, and isolates dashboard and audit records", async () => {
  const persistence = new PrismaPersistence();
  const { db } = persistence;
  const user = randomUUID(), other = randomUUID(), logId = randomUUID();
  const tokens = Array.from({ length: 3 }, () => ({ visitor: randomUUID(), session: randomUUID() }));
  const key = randomUUID();
  const left = new Date("2005-04-03T10:00:00Z");
  const right = new Date("2005-04-05T10:00:00Z");
  const from = indiaCalendarDate(left), to = indiaCalendarDate(right);
  // Historical date isolates synthetic traffic from the user's local browser data.
  const scope = { day: { gte: new Date(from), lte: new Date(to) } };
  try {
    await recordStoreTraffic(db, key, { ...tokens[0]!, event: "CART" }, left);
    await recordStoreTraffic(db, key, { ...tokens[0]!, event: "CART" }, left);
    await recordStoreTraffic(db, key, { ...tokens[1]!, event: "CHECKOUT" }, left);
    await recordStoreTraffic(db, key, { ...tokens[1]!, event: "PURCHASE" }, right);
    await recordStoreTraffic(db, key, { ...tokens[2]!, event: "NO_RESULTS" }, right);
    expect(await readStoreTraffic(db, { from, to }, right)).toMatchObject({ visitors: 3, sessions: 3, carts: 1, abandonedCarts: 1, abandonedCheckouts: 0, purchases: 1, searches: 1, noResults: 1, conversionBasisPoints: 3333 });
    const rows = await db.storeTrafficEvent.findMany({ where: scope });
    expect(rows).toHaveLength(4);
    expect(JSON.stringify(rows)).not.toContain(tokens[0]!.visitor);
    await saveDashboardLayout(db, user, ["ACTIVITY", "CATALOG"]);
    expect((await readDashboardLayout(db, user)).widgets).toEqual(["ACTIVITY", "CATALOG"]);
    expect((await readDashboardLayout(db, other)).widgets).toContain("SALES");
    expect(await readStoreOperations(db, () => false)).toEqual({ catalog: null, stock: null, orders: null, customers: null, activity: null, alerts: [] });
    const all = await readStoreOperations(db, () => true);
    expect(all).toMatchObject({ catalog: { total: expect.any(Number) }, stock: { low: expect.any(Number), out: expect.any(Number) } });
    await db.auditLog.create({ data: { id: logId, action: "=TEST()", resource: "store-insights-fixture", after: { secret: "Private fixture payload" } } });
    const audit = await readStaffAudit(db, { resource: "store-insights-fixture", page: 1 });
    const csv = staffAuditCsv(audit.items);
    expect(csv).toContain("'=TEST()");
    expect(csv).not.toContain("Private fixture payload");
  } finally {
    await db.storeTrafficEvent.deleteMany({ where: scope });
    await db.auditLog.deleteMany({ where: { id: logId } });
    await db.setting.deleteMany({ where: { key: `admin:dashboard-layout:${user}` } });
    await persistence.disconnect();
  }
});
