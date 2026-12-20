import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { afterAll, expect, it, vi } from "vitest";
import { settlementReportExportQuery, settlementReportQuery } from "../src/admin-settlement-report.js";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { PrismaPersistence } from "../src/persistence.js";
import { settlementReportMoney } from "../src/settlement-report-contract.js";
import { signAccessToken } from "../src/security.js";

const environment = vi.hoisted(() => {
  const previous = process.env.STORE_ADMIN_EMAIL;
  const admin = `settlement-report-${Math.random().toString(16).slice(2)}@example.test`;
  process.env.STORE_ADMIN_EMAIL = admin;
  return { previous, admin };
});
afterAll(() => {
  if (environment.previous === undefined) delete process.env.STORE_ADMIN_EMAIL;
  else process.env.STORE_ADMIN_EMAIL = environment.previous;
});

const config: AppConfig = {
  NODE_ENV: "test", PORT: 0, DATABASE_URL: process.env.DATABASE_URL || "mysql://unused", USE_DATABASE: false,
  JWT_SECRET: "test-settlement-report-secret-at-least-32-characters", JWT_REFRESH_SECRET: "test-settlement-report-refresh-at-least-32-characters",
  INTEGRATION_ENCRYPTION_KEY: "test-settlement-report-vault-at-least-32-characters", CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "",
  UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
};
const date = "2046-01-05";
const dates = `from=${date}&to=${date}`;
const statementDate = new Date(date);
const path = "/api/v1/admin/payments/settlement-report";
async function openApp(app: Awaited<ReturnType<typeof createApp>>["app"]) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  return { server, base: `http://127.0.0.1:${(server.address() as { port: number }).port}` };
}
const close = (server: Server) => new Promise<void>(resolve => server.close(() => resolve()));

it("validates bounded inclusive report filters and formats exact signed paise", () => {
  expect(settlementReportQuery.parse({ from: date, to: date })).toEqual({ from: date, to: date, page: 1 });
  for (const query of [{ to: "2046-01-04" }, { to: "2046-04-09" }, { kind: "OTHER" }, { status: "APPROVED" }, { page: "201" }]) {
    expect(settlementReportQuery.safeParse({ from: date, to: date, ...query }).success).toBe(false);
  }
  expect(settlementReportExportQuery.safeParse({ from: date, to: date, page: "1" }).success).toBe(false);
  expect(settlementReportMoney("-9007199254740993")).toBe("-90071992547409.93");
  expect(settlementReportMoney("-9")).toBe("-0.09");
});

it("requires payment access, independent export permission and durable reporting storage", async () => {
  const { app, store } = await createApp({ config, persistence: null });
  const user = store.createUser({ name: "Settlement report admin", email: environment.admin, role: "ADMIN", permissions: ["payments:read"] });
  const token = signAccessToken({ sub: user.id, role: "ADMIN", permissions: ["*"] }, config.JWT_SECRET);
  const { server, base } = await openApp(app);
  try {
    const read = (suffix: string, query = dates, authenticated = true) => fetch(`${base}${path}${suffix}?${query}`, {
      headers: authenticated ? { authorization: `Bearer ${token}` } : {},
    });
    expect((await read("", dates, false)).status).toBe(401);
    expect((await read("/export")).status).toBe(403);
    expect((await read("", `${dates}&status=OTHER`)).status).toBe(400);
    const unavailable = await read("");
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get("cache-control")).toBe("private, no-store");
  } finally { await close(server); }
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("reports both ledgers, exact differences, historical bank evidence and all filtered rows in CSV", async () => {
  const persistence = new PrismaPersistence();
  const { db } = persistence;
  const actorId = randomUUID(), roleId = randomUUID();
  const marker = `settlement-report-${randomUUID()}`;
  const ids = { gateway: [] as string[], cod: [] as string[], bank: [] as string[] };
  let server: Server | undefined;
  try {
    await db.user.create({ data: { id: actorId, name: "Settlement report fixture", email: environment.admin, role: "ADMIN" } });
    const permission = await db.permission.upsert({ where: { key: "*" }, update: {}, create: { key: "*" } });
    await db.role.create({ data: { id: roleId, name: marker, permissions: { create: { permissionId: permission.id } }, assignments: { create: { userId: actorId } } } });

    const gateway = await db.paymentSettlement.create({ data: {
      provider: "cashfree", reference: `${marker}-gateway`, payoutDate: statementDate, bankMinor: -70n, feeMinor: 20n,
      requestHash: "g".repeat(64), requestKey: actorId, importedFromFeed: true, reconciledAt: statementDate,
      entries: { create: [
        { kind: "CAPTURE", position: 0, amountMinor: 100n, reference: "SENSITIVE-PAYMENT-FIXTURE" },
        { kind: "REFUND", position: 1, amountMinor: 150n, reference: "SENSITIVE-REFUND-FIXTURE" },
      ] },
    } });
    ids.gateway.push(gateway.id);
    const bank = await db.bankFeedTransaction.create({ data: { reference: gateway.reference, bookedDate: statementDate, amountMinor: -70n, currency: "INR" } });
    ids.bank.push(bank.id);
    await db.bankPayoutMatch.create({ data: { transactionId: bank.id, settlementId: gateway.id } });

    const addCod = async (suffix: string, net: bigint, historical = false, remittedDate = statementDate) => {
      const courier = suffix === "short" ? `=Fixture "courier" ${marker}` : "Local courier";
      const item = await db.codRemittance.create({ data: {
        courier, courierKey: courier.toLowerCase(), reference: `${marker}-${suffix}`, remittedDate, receivedMinor: net,
        sourceHash: "c".repeat(64), requiresBankMatch: !historical, reconciledAt: historical ? statementDate : null,
        entries: { create: { awb: "SENSITIVE-COD-AWB-FIXTURE", position: 0, collectedMinor: 10_000n, feeMinor: 400n } },
      } });
      ids.cod.push(item.id);
      return item;
    };
    const short = await addCod("short", 9100n);
    const excess = await addCod("excess", 10100n);
    const historical = await addCod("historical", 9600n, true);
    await addCod("outside-date", 9600n, false, new Date("2046-01-06"));
    const codCredit = await db.bankFeedTransaction.create({ data: { reference: excess.reference, bookedDate: statementDate, amountMinor: 10100n, currency: "INR" } });
    ids.bank.push(codCredit.id);
    await db.bankPayoutMatch.create({ data: { transactionId: codCredit.id, codRemittanceId: excess.id } });
    for (let index = 0; index < 24; index++) await addCod(`page-${index}`, 9600n);

    const { app } = await createApp({ config: { ...config, USE_DATABASE: true }, persistence });
    const opened = await openApp(app);
    server = opened.server;
    const token = signAccessToken({ sub: actorId, role: "ADMIN", permissions: [] }, config.JWT_SECRET);
    const request = (query = dates, exportCsv = false) => fetch(`${opened.base}${path}${exportCsv ? "/export" : ""}?${query}`, { headers: { authorization: `Bearer ${token}` } });

    const preview = await request();
    expect(preview.status).toBe(200);
    const { data } = await preview.json();
    expect(data).toMatchObject({ page: 1, pages: 2, total: 28, currency: "INR", totals: {
      GATEWAY: { count: 1, reconciledCount: 1, matchedCount: 1, bankConfirmedMinor: "-70", reportedMinor: "-70", reconciledMinor: "-70" },
      COD: { count: 27, matchedCount: 1, manualCount: 1, awaitingBankCount: 25, reviewCount: 26, discrepancyCount: 2, shortfallMinor: "500", excessMinor: "500", bankConfirmedMinor: "10100" },
    } });
    expect(data.rows).toHaveLength(25);
    const secondPage = (await (await request(`${dates}&page=2`)).json()).data;
    expect(secondPage.rows).toHaveLength(3);
    expect(secondPage.totals).toEqual(data.totals);
    const rows = [...data.rows, ...secondPage.rows];
    expect(rows.find(row => row.id === short.id)).toMatchObject({ differenceMinor: "-500", bankStatus: "AWAITING", bankConfirmedMinor: null });
    expect(rows.find(row => row.id === historical.id)).toMatchObject({ status: "RECONCILED", bankStatus: "MANUAL" });
    expect(rows.find(row => row.id === excess.id)).toMatchObject({ differenceMinor: "500", bankStatus: "MATCHED", bankConfirmedMinor: "10100" });
    expect(rows.find(row => row.id === gateway.id)).toMatchObject({ differenceMinor: "0", status: "RECONCILED", bankStatus: "MATCHED" });
    const filtered = await request(`${dates}&kind=COD&status=RECONCILED`);
    expect((await filtered.json()).data).toMatchObject({ total: 1, rows: [{ id: historical.id }] });

    const exported = await request(`${dates}&kind=COD&status=REVIEW`, true);
    expect(exported.status).toBe(200);
    expect(exported.headers.get("content-disposition")).toContain("pikaanghana-settlement-report.csv");
    const csv = await exported.text();
    expect(csv.trimEnd().split("\r\n")).toHaveLength(27);
    expect(csv).toContain(`"'=Fixture ""courier"" ${marker}"`);
    expect(csv).toContain(",91.00,,-5.00");
    expect(csv).not.toContain("SENSITIVE-");
    expect(csv).not.toContain(historical.reference);
    expect(await db.auditLog.count({ where: { userId: actorId, action: "settlements.report_exported" } })).toBe(1);
  } finally {
    if (server) await close(server);
    await db.bankPayoutMatch.deleteMany({ where: { transactionId: { in: ids.bank } } });
    await db.bankFeedTransaction.deleteMany({ where: { id: { in: ids.bank } } });
    await db.paymentSettlement.deleteMany({ where: { id: { in: ids.gateway } } });
    await db.codRemittance.deleteMany({ where: { id: { in: ids.cod } } });
    await db.auditLog.deleteMany({ where: { userId: actorId } });
    await db.userRoleAssignment.deleteMany({ where: { userId: actorId } });
    await db.role.deleteMany({ where: { id: roleId } });
    await db.user.deleteMany({ where: { id: actorId } });
    await persistence.disconnect();
  }
});
