import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Prisma, type OrderStatus, type PrismaClient } from "@prisma/client";
import { afterAll, expect, it, vi } from "vitest";
import { adminOrderDto } from "../src/admin-orders.js";
import { createApp } from "../src/app.js";
import { runBankPayoutFeed } from "../src/bank-payout-feed.js";
import { codParcelAllocator, legacyCodParcelAmounts } from "../src/cod-parcel-allocation.js";
import { getCodRemittance, reconcileCodRemittance, runCodRemittanceFeed } from "../src/cod-remittance.js";
import type { AppConfig } from "../src/config.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";
import { CommerceStore } from "../src/store.js";

type Fixture = { version: number; currency: string; courier: string; reference: string; bankReference?: string; remittedDate: string; receivedMinor: number; entries: Array<{ awb: string; collectedMinor: number; feeMinor: number }> };
const fixture: Fixture = JSON.parse(await readFile(new URL("./fixtures/cod-remittance-feed.json", import.meta.url), "utf8"));
const path = "/api/v1/admin/payments/cod-remittances";
const marker = "PRIVATE-COD-ORDER-FIXTURE";
const environment = vi.hoisted(() => {
  const previous = process.env.STORE_ADMIN_EMAIL;
  const admin = `cod-remittance-${Math.random().toString(16).slice(2)}@example.test`;
  process.env.STORE_ADMIN_EMAIL = admin;
  return { previous, admin };
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("reconciles one COD allocation per split parcel and keeps delivery independent from financial records", async () => {
  const database = new PrismaPersistence();
  const { db } = database;
  const prefix = `ParcelCOD-${randomUUID()}`;
  const actorId = randomUUID();
  const orderId = randomUUID();
  const productId = randomUUID();
  const categoryId = randomUUID();
  const inbox = await mkdtemp(join(tmpdir(), "pikaanghana-split-cod-"));
  const bankInbox = join(inbox, "bank");
  const localDate = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  const totals = { subtotal: 300, tax: 3.57, discount: 59.48, shipping: 20.02, total: 264.11 };
  const statement = (suffix: string, awb: string, collectedMinor: number) => ({
    ...fixture, reference: `${prefix}-${suffix}`, bankReference: `${prefix}-bank-${suffix}`, remittedDate: localDate(),
    receivedMinor: collectedMinor - 300, entries: [{ awb, collectedMinor, feeMinor: 300 }],
  });
  async function importFixtures(statements: Fixture[]) {
    await Promise.all(statements.map(row => writeFile(join(inbox, `${row.reference}.json`), JSON.stringify(row))));
    expect(await runCodRemittanceFeed(db, inbox)).toMatchObject({ imported: statements.length, failed: 0 });
    if (!(await readdir(inbox)).includes("bank")) await runBankPayoutFeed(db, bankInbox);
    await writeFile(join(bankInbox, `${statements[0]!.reference}.json`), JSON.stringify({ version: 1, transactions: statements.map(row => ({
      reference: row.bankReference, bookedDate: row.remittedDate, amountMinor: row.receivedMinor, currency: "INR",
    })) }));
    expect(await runBankPayoutFeed(db, bankInbox)).toMatchObject({ imported: statements.length, matchedCod: statements.length });
    const rows = await db.codRemittance.findMany({ where: { reference: { in: statements.map(row => row.reference) } }, select: { id: true, reference: true } });
    return statements.map(statement => rows.find(row => row.reference === statement.reference)!.id);
  }

  try {
    await db.user.create({ data: { id: actorId, name: "Split COD fixture", email: `${prefix}@example.test` } });
    const product = await db.product.create({ data: { id: productId, name: "Split COD fixture", slug: prefix.toLowerCase(), description: "",
      category: { create: { id: categoryId, name: prefix, slug: `${prefix.toLowerCase()}-collection` } },
      variants: { create: { price: 100, mrp: 100, sku: prefix, title: "Sample", weightGrams: 100, attributes: {} } },
    }, include: { variants: true } });
    const order = await db.order.create({ data: {
      id: orderId, number: prefix, idempotencyKey: prefix, status: "PACKED", ...totals,
      addressSnapshot: { paymentMethod: "cod", shippingSelection: { provider: "manual" } },
      items: { create: { variantId: product.variants[0]!.id, name: product.name, sku: prefix, unitPrice: 100, quantity: 3, tax: totals.tax, attributes: {} } },
    }, include: { items: true } });
    const firstAwb = `${prefix}-one`, secondAwb = `${prefix}-two`;
    const firstDispatch = await database.recordParcelDispatch(orderId, actorId, randomUUID(), { awb: firstAwb, courier: "Fixture Courier", items: [{ orderItemId: order.items[0]!.id, quantity: 1 }] });
    expect((await db.shipment.findUniqueOrThrow({ where: { id: firstDispatch.shipmentId } })).codExpectedMinor).toBe(8803n);
    await database.recordParcelDelivery(orderId, firstDispatch.shipmentId, actorId, "DELIVERED");
    const firstOrder = await database.refreshOrder(new CommerceStore(), orderId);
    expect(JSON.parse(JSON.stringify(adminOrderDto(firstOrder!))).shipping.parcels).toMatchObject([{ codExpectedMinor: 8803 }]);
    expect(firstOrder?.status).toBe("PACKED");

    const [first, duplicate] = await importFixtures([statement("one", firstAwb, 8803), statement("duplicate", firstAwb, 8803)]);
    expect(await getCodRemittance(db, first!)).toMatchObject({ canReconcile: true, entries: [{ scope: "PARCEL", orderTotalMinor: 26411, shipmentExpectedMinor: 8803, match: "MATCHED" }] });
    await expect(reconcileCodRemittance(db, first!, 0, actorId)).resolves.toMatchObject({ status: "RECONCILED" });
    expect(await getCodRemittance(db, duplicate!)).toMatchObject({ canReconcile: false, entries: [{ match: "ALREADY_RECONCILED" }] });

    const secondDispatch = await database.recordParcelDispatch(orderId, actorId, randomUUID(), { awb: secondAwb, courier: "Fixture Courier", items: [{ orderItemId: order.items[0]!.id, quantity: 2 }] });
    expect((await db.shipment.findUniqueOrThrow({ where: { id: secondDispatch.shipmentId } })).codExpectedMinor).toBe(17608n);
    const [second, wrong] = await importFixtures([statement("two", secondAwb, 17608), statement("wrong", secondAwb, 26411)]);
    expect(await getCodRemittance(db, second!)).toMatchObject({ canReconcile: false, entries: [{ match: "NOT_DELIVERED" }] });
    await database.recordParcelDelivery(orderId, secondDispatch.shipmentId, actorId, "DELIVERED");
    expect(await getCodRemittance(db, wrong!)).toMatchObject({ canReconcile: false, entries: [{ shipmentExpectedMinor: 17608, match: "AMOUNT_MISMATCH" }] });
    await expect(reconcileCodRemittance(db, second!, 0, actorId)).resolves.toMatchObject({ status: "RECONCILED" });
    expect(await db.codRemittanceEntry.count({ where: { orderId } })).toBe(2);
    expect((await db.codRemittanceEntry.aggregate({ where: { orderId }, _sum: { collectedMinor: true } }))._sum.collectedMinor).toBe(26411n);
    expect((await db.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe("DELIVERED");
    expect(await db.payment.count({ where: { orderId } })).toBe(0);
  } finally {
    const rows = await db.codRemittance.findMany({ where: { reference: { startsWith: prefix } }, select: { id: true } });
    const ids = rows.map(row => row.id);
    await db.auditLog.deleteMany({ where: { OR: [{ resourceId: { in: [orderId, ...ids] } }, { userId: actorId }] } });
    await db.bankPayoutMatch.deleteMany({ where: { codRemittanceId: { in: ids } } });
    await db.bankFeedTransaction.deleteMany({ where: { reference: { startsWith: prefix } } });
    await db.codRemittance.deleteMany({ where: { id: { in: ids } } });
    await db.trackingEvent.deleteMany({ where: { shipment: { orderId } } });
    await db.shipment.deleteMany({ where: { orderId } });
    await db.order.deleteMany({ where: { id: orderId } });
    await db.product.deleteMany({ where: { id: productId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.user.deleteMany({ where: { id: actorId } });
    await database.disconnect();
    await rm(inbox, { recursive: true, force: true });
  }
});

afterAll(() => {
  if (environment.previous === undefined) delete process.env.STORE_ADMIN_EMAIL;
  else process.env.STORE_ADMIN_EMAIL = environment.previous;
});

const config: AppConfig = {
  NODE_ENV: "test", PORT: 0, DATABASE_URL: process.env.DATABASE_URL || "mysql://unused", USE_DATABASE: false,
  JWT_SECRET: "test-cod-remittance-access-secret-32-characters",
  JWT_REFRESH_SECRET: "test-cod-remittance-refresh-secret-32-characters",
  INTEGRATION_ENCRYPTION_KEY: "test-cod-remittance-vault-secret-32-characters",
  CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "",
  UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
};

async function openApp(app: Awaited<ReturnType<typeof createApp>>["app"]) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  return { server, base: `http://127.0.0.1:${(server.address() as { port: number }).port}` };
}

const closeServer = (server: Server) => new Promise<void>(resolve => server.close(() => resolve()));
const tokenFor = (user: { id: string; role: string }) => signAccessToken({ sub: user.id, role: user.role, permissions: ["*"] }, config.JWT_SECRET);
function request(base: string, suffix = "", token?: string, body?: unknown) {
  return fetch(`${base}${path}${suffix}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

it("quarantines bad COD fixtures before writing orders, payments, or remittances", async () => {
  const inbox = await mkdtemp(join(tmpdir(), "pikaanghana-cod-invalid-"));
  const save = vi.fn();
  try {
    const entry = fixture.entries[0]!;
    const invalid = [
      { ...fixture, receivedMinor: 12.34 },
      { ...fixture, currency: "USD" },
      { ...fixture, entries: [{ ...entry, feeMinor: entry.collectedMinor + 1 }] },
      { ...fixture, entries: [entry, { ...entry, awb: entry.awb.toLowerCase() }] },
      { ...fixture, entries: [{ ...entry, name: "Private recipient" }] },
      { ...fixture, remittedDate: "9999-01-01" },
    ];
    await Promise.all(invalid.map((data, index) => writeFile(join(inbox, `bad-${index}.json`), JSON.stringify(data))));
    await writeFile(join(inbox, "broken.json"), "{");
    const db = { $transaction: save } as unknown as PrismaClient;
    expect(await runCodRemittanceFeed(db, inbox)).toMatchObject({ files: 7, imported: 0, rejected: 7, failed: 0 });
    expect(save).not.toHaveBeenCalled();
    expect(await readdir(join(inbox, "rejected"))).toHaveLength(7);
  } finally { await rm(inbox, { recursive: true, force: true }); }
});

it("allocates whole paise from immutable order totals, including zero-priced items and equivalent legacy allocations", () => {
  const decimal = (value: number) => new Prisma.Decimal(value);
  const items = [{ id: "a", quantity: 2, unitPrice: decimal(100), tax: decimal(2.53) }, { id: "b", quantity: 1, unitPrice: decimal(50), tax: decimal(1) }];
  const allocator = codParcelAllocator(decimal(237.77), items)!;
  const allocate = (id: string, quantity: number) => [{ orderItemId: id, quantity }];
  const a = allocator.allocate(allocate("a", 1))!;
  expect(allocator.fullyAllocated()).toBe(false);
  expect(allocator.allocate(allocate("a", 2))).toBeNull();
  const b = allocator.allocate(allocate("b", 1))!;
  const c = allocator.allocate(allocate("a", 1))!;
  expect(a + b + c).toBe(23777n);
  expect(allocator.fullyAllocated()).toBe(true);
  const zero = codParcelAllocator(decimal(0.01), [{ id: "a", quantity: 2, unitPrice: decimal(0), tax: decimal(0) }])!;
  expect(zero.allocate(allocate("a", 1))).toBe(0n);
  expect(zero.allocate(allocate("a", 1))).toBe(1n);

  const shipments = [
    { id: "parcel-a", createdAt: new Date(0), idempotencyKey: "parcel:a", codExpectedMinor: null, allocations: allocate("a", 1) },
    { id: "parcel-b", createdAt: new Date(1), idempotencyKey: "parcel:b", codExpectedMinor: b, allocations: allocate("b", 1) },
    { id: "parcel-c", createdAt: new Date(2), idempotencyKey: "parcel:c", codExpectedMinor: c, allocations: allocate("a", 1) },
  ];
  expect(legacyCodParcelAmounts({ total: decimal(237.77), items, shipments: shipments.slice(0, 2) }).size).toBe(0);
  expect(legacyCodParcelAmounts({ total: decimal(237.77), items, shipments }).get("parcel-a")).toBe(a);
});

it("requires payments access and a separate write permission for remittance reconciliation", async () => {
  const { app, store } = await createApp({ config, persistence: null });
  const reader = store.createUser({ name: "Payments reader", email: environment.admin, role: "ADMIN", permissions: ["payments:read"] });
  const customer = store.createUser({ name: "Customer", email: "cod-customer@example.test", role: "CUSTOMER", permissions: ["*"] });
  const suffix = `/${randomUUID()}/reconcile`;
  const { server, base } = await openApp(app);
  try {
    expect((await request(base)).status).toBe(401);
    expect((await request(base, "", tokenFor(customer))).status).toBe(403);
    expect((await request(base, suffix, tokenFor(reader), { revision: 0 })).status).toBe(403);
    expect((await request(base, "?status=invalid", tokenFor(reader))).status).toBe(400);
    expect((await request(base, "/not-an-id", tokenFor(reader))).status).toBe(400);
    reader.permissions.push("settlements:update");
    expect((await request(base, suffix, tokenFor(reader), { revision: -1 })).status).toBe(400);
    const unavailable = await request(base, suffix, tokenFor(reader), { revision: 0 });
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get("cache-control")).toBe("private, no-store");
  } finally { await closeServer(server); }
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("imports COD fixtures, reviews the courier and order amounts, and confirms an allocation once through the admin API", async () => {
  const database = new PrismaPersistence();
  const { db } = database;
  const inbox = await mkdtemp(join(tmpdir(), "pikaanghana-cod-test-"));
  const prefix = `LocalCOD-${randomUUID()}`;
  const actorId = randomUUID();
  const roleId = randomUUID();
  const orderIds: string[] = [];
  let server: Server | undefined;

  async function createShipment(suffix: string, options: { paymentMethod?: string; status?: OrderStatus; shipmentStatus?: string; split?: boolean; payment?: boolean } = {}) {
    const orderId = randomUUID();
    const awb = `${prefix}-${suffix}`;
    const orderNumber = `ORDER-${orderId}`;
    orderIds.push(orderId);
    const order = await db.order.create({ data: {
      id: orderId, number: orderNumber, total: 100, subtotal: 100, shipping: 0, tax: 0,
      currency: "INR", status: options.status ?? "DELIVERED", idempotencyKey: orderId,
      addressSnapshot: { paymentMethod: options.paymentMethod ?? "cod", contact: { email: `${marker}@example.test` } },
      shipments: { create: {
        awb, provider: "manual", courier: "Fixture Courier", status: options.shipmentStatus ?? "DELIVERED",
        idempotencyKey: `${options.split ? "parcel" : "ship"}:${orderId}`,
        events: { create: { providerEventId: awb, status: options.shipmentStatus ?? "DELIVERED", occurredAt: new Date("2025-01-02T17:00:00Z") } },
      } },
      ...(options.payment ? { payments: { create: { provider: "cashfree", status: "CAPTURED", amount: 100, currency: "INR", idempotencyKey: `${prefix}-payment` } } } : {}),
    }, include: { shipments: true } });
    return { orderNumber, orderId, shipmentId: order.shipments[0]!.id, awb };
  }

  async function write(name: string, values: Partial<Fixture> = {}) {
    await writeFile(join(inbox, `${name}.json`), JSON.stringify({ ...fixture, reference: `${prefix}-${name}`, ...values }));
  }

  try {
    await db.user.create({ data: { id: actorId, name: "COD remittance admin", email: environment.admin, role: "ADMIN" } });
    const permission = await db.permission.upsert({ where: { key: "*" }, update: {}, create: { key: "*" } });
    await db.role.create({ data: { id: roleId, name: `COD fixture ${roleId}`, permissions: { create: { permissionId: permission.id } }, assignments: { create: { userId: actorId } } } });

    const eligible = await createShipment("full");
    const returned = await createShipment("returned", { status: "RETURNED", shipmentStatus: "RETURNED" });
    await db.orderHistory.create({ data: { orderId: returned.orderId, fromStatus: "SHIPPED", toStatus: "DELIVERED", source: "fixture", createdAt: new Date("2025-01-02T17:00:00Z") } });
    const prepaid = await createShipment("prepaid", { paymentMethod: "online", payment: true });
    const undelivered = await createShipment("in-transit", { status: "SHIPPED", shipmentStatus: "SHIPPED" });
    const split = await createShipment("split", { split: true });
    const line = (awb: string, collectedMinor = 10000) => ({ awb, collectedMinor, feeMinor: 700 });
    const validEntries = [line(eligible.awb), line(returned.awb)];
    await write("valid", { entries: validEntries, receivedMinor: 18600 });
    await write("competing", { entries: [line(eligible.awb)] });
    await write("exceptions", { entries: [line(prepaid.awb), line(undelivered.awb), line(split.awb), line(eligible.awb.toLowerCase()), line(returned.awb, 10001)], receivedMinor: 45000 });
    await write("early", { entries: [line(eligible.awb)], remittedDate: "2025-01-01" });
    await write("wrong-courier", { entries: [line(eligible.awb)], courier: "Different Courier" });
    expect(await runCodRemittanceFeed(db, inbox)).toMatchObject({ files: 5, imported: 5, failed: 0 });
    await write("valid", { entries: [...validEntries].reverse(), courier: "fixture   courier", receivedMinor: 18600 });
    expect(await runCodRemittanceFeed(db, inbox)).toMatchObject({ files: 1, imported: 0, replayed: 1, conflicts: 0 });
    await write("valid", { entries: validEntries, receivedMinor: 18601 });
    expect(await runCodRemittanceFeed(db, inbox)).toMatchObject({ files: 1, imported: 0, replayed: 0, conflicts: 1 });
    expect(await readdir(join(inbox, "processed"))).toHaveLength(6);
    expect(await readdir(join(inbox, "rejected"))).toHaveLength(1);

    const rows = await db.codRemittance.findMany({ where: { reference: { startsWith: prefix } } });
    const id = (suffix: string) => rows.find(row => row.reference === `${prefix}-${suffix}`)!.id;
    const providerRequest = vi.fn<typeof fetch>(async () => { throw new Error("This fixture requires local records only"); });
    const { app } = await createApp({ config: { ...config, USE_DATABASE: true }, persistence: database, providerRequest });
    const opened = await openApp(app);
    server = opened.server;
    const token = tokenFor({ id: actorId, role: "ADMIN" });
    const get = (suffix: string) => request(opened.base, suffix, token);
    const reconcile = (remittanceId: string, revision = 0) => request(opened.base, `/${remittanceId}/reconcile`, token, { revision });

    const noBank = await reconcile(id("valid"));
    expect(noBank.status).toBe(409);
    expect((await noBank.json()).error.code).toBe("COD_BANK_MATCH_REQUIRED");
    const bankInbox = join(inbox, "bank");
    await runBankPayoutFeed(db, bankInbox);
    await writeFile(join(bankInbox, "credits.json"), JSON.stringify({ version: 1, transactions: [
      { reference: `${prefix}-valid`, bookedDate: fixture.remittedDate, amountMinor: 18600, currency: "INR" },
      { reference: `${prefix}-competing`, bookedDate: fixture.remittedDate, amountMinor: fixture.receivedMinor, currency: "INR" },
    ] }));
    expect(await runBankPayoutFeed(db, bankInbox)).toMatchObject({ imported: 2, matchedCod: 2 });

    const valid = await get(`/${id("valid")}`);
    expect(valid.headers.get("cache-control")).toBe("private, no-store");
    const body = await valid.json();
    expect(body.data).toMatchObject({ status: "REVIEW", canReconcile: true, collectedMinor: 20000, receivedMinor: 18600, feeMinor: 1400, expectedMinor: 18600, differenceMinor: 0,
      bankMatch: { reference: `${prefix}-valid`, amountMinor: 18600 },
    });
    expect(body.data.entries).toEqual(expect.arrayContaining([expect.objectContaining({ awb: returned.awb, match: "MATCHED", orderNumber: returned.orderNumber })]));
    expect(JSON.stringify(body)).not.toContain(marker);
    const exceptions = (await (await get(`/${id("exceptions")}`)).json()).data;
    expect(exceptions).toMatchObject({ status: "REVIEW", canReconcile: false, differenceMinor: -1501 });
    expect(exceptions.entries.map((entry: { match: string }) => entry.match).sort()).toEqual(["AMOUNT_MISMATCH", "AWB_NOT_FOUND", "NOT_COD", "NOT_DELIVERED", "SPLIT_SHIPMENT"]);
    expect((await getCodRemittance(db, id("early"))).entries[0]?.match).toBe("BEFORE_DELIVERY");
    expect((await getCodRemittance(db, id("wrong-courier"))).entries[0]?.match).toBe("COURIER_MISMATCH");
    expect((await reconcile(id("exceptions"))).status).toBe(409);
    expect((await reconcile(id("valid"), 1)).status).toBe(409);

    const results = await Promise.all([reconcile(id("valid")), reconcile(id("competing"))]);
    expect(results.map(response => response.status).sort()).toEqual([200, 409]);
    const [first, second] = results;
    const winner = first?.status === 200 ? id("valid") : id("competing");
    const loser = second?.status === 409 ? id("competing") : id("valid");
    expect((await (await reconcile(winner)).json()).data).toMatchObject({ status: "RECONCILED", revision: 1, canReconcile: false });
    expect((await getCodRemittance(db, loser)).entries).toEqual(expect.arrayContaining([expect.objectContaining({ awb: eligible.awb, match: "ALREADY_RECONCILED" })]));
    expect(await db.codRemittanceEntry.count({ where: { orderId: eligible.orderId, shipmentId: eligible.shipmentId } })).toBe(1);
    expect(await db.auditLog.count({ where: { action: "cod_remittance.feed_imported", resourceId: winner, userId: null } })).toBe(1);
    expect(await db.auditLog.count({ where: { action: "cod_remittance.reconciled", resourceId: winner, userId: actorId } })).toBe(1);
    expect(await db.payment.count({ where: { orderId: { in: orderIds } } })).toBe(1);
    expect(await db.paymentSettlementEntry.count({ where: { payment: { orderId: { in: orderIds } } } })).toBe(0);
    expect(providerRequest).not.toHaveBeenCalled();
  } finally {
    if (server) await closeServer(server);
    const rows = await db.codRemittance.findMany({ where: { reference: { startsWith: prefix } }, select: { id: true } });
    await db.auditLog.deleteMany({ where: { resource: "cod_remittance", resourceId: { in: rows.map(row => row.id) } } });
    await db.bankPayoutMatch.deleteMany({ where: { codRemittanceId: { in: rows.map(row => row.id) } } });
    await db.bankFeedTransaction.deleteMany({ where: { reference: { startsWith: prefix } } });
    await db.codRemittance.deleteMany({ where: { id: { in: rows.map(row => row.id) } } });
    await db.trackingEvent.deleteMany({ where: { shipment: { orderId: { in: orderIds } } } });
    await db.shipment.deleteMany({ where: { orderId: { in: orderIds } } });
    await db.payment.deleteMany({ where: { orderId: { in: orderIds } } });
    await db.order.deleteMany({ where: { id: { in: orderIds } } });
    await db.userRoleAssignment.deleteMany({ where: { userId: actorId } });
    await db.role.deleteMany({ where: { id: roleId } });
    await db.user.deleteMany({ where: { id: actorId } });
    await database.disconnect();
    await rm(inbox, { recursive: true, force: true });
  }
});
