import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { PrismaClient } from "@prisma/client";
import express from "express";
import { expect, it } from "vitest";
import { readAdminSettlementReport } from "../src/admin-settlement-report.js";
import { listBankPayouts, manuallyMatchLocalPayout, matchBankPayouts } from "../src/bank-payout-feed.js";
import { getCodRemittance, reconcileCodRemittance } from "../src/cod-remittance.js";
import { errorHandler } from "../src/errors.js";
import { registerGroupedCodRoutes } from "../src/grouped-cod-bank.js";
import { authenticate, signAccessToken } from "../src/security.js";

it.skipIf(process.env.RUN_DB_TESTS !== "1")("allocates one independently imported COD deposit to multiple verified statements without double-counting", async () => {
  const databaseUrl = process.env.DATABASE_URL ?? "";
  const db = new PrismaClient();
  const [userId, orderA, orderB, bankId, firstId, secondId] = Array.from({ length: 6 }, randomUUID) as [string, string, string, string, string, string];
  const orders = [orderA, orderB];
  const references = [firstId, secondId];
  const prefix = `CODGROUP-${randomUUID().slice(0, 10)}`;
  const reference = `${prefix}-BANK`;
  const today = new Date().toISOString().slice(0, 10);
  const bookedDate = new Date(`${today}T00:00:00Z`);
  const key = "local-grouped-cod-bank-fixture-key-0000001";
  const actor = (permission: string[]) => signAccessToken({ sub: userId, role: "ADMIN", permissions: permission }, key);
  const app = express();
  app.use(express.json());
  registerGroupedCodRoutes(app, { db, databaseUrl, environment: "test", auth: authenticate(key), limiter: () => (_req, _res, next) => next() });
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const endpoint = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1/admin/payments/cod-bank-groups`;
  const call = async (input?: object, permissions?: string[]) => {
    const response = await fetch(input ? endpoint : `${endpoint}?${new URLSearchParams({ reference })}`, {
      method: input ? "POST" : "GET", headers: { "content-type": "application/json", ...(permissions && { authorization: `Bearer ${actor(permissions)}` }) },
      body: input ? JSON.stringify(input) : undefined,
    });
    return { status: response.status, body: await response.json() };
  };
  const totals = [1_000, 2_000];
  try {
    await db.user.create({ data: { id: userId, name: "COD group test", role: "ADMIN", email: `${prefix}@example.test` } });
    for (const [index, id] of orders.entries()) {
      const total = totals[index]!;
      await db.order.create({ data: { id, number: `${prefix}-${index}`, idempotencyKey: id, status: "DELIVERED", subtotal: total / 100, tax: 0, shipping: 0, total: total / 100,
        addressSnapshot: { paymentMethod: "cod" }, shipments: { create: { courier: "Fixture COD Group", provider: "manual", awb: `${prefix}-AWB${index}`, status: "DELIVERED",
          idempotencyKey: `ship:${id}`, events: { create: { providerEventId: `delivery:${id}`, status: "DELIVERED", occurredAt: new Date(`${today}T00:00:01Z`) } } } } } });
      await db.codRemittance.create({ data: { id: references[index]!, courier: "Fixture COD Group", courierKey: "fixture cod group", reference: `${prefix}-STATEMENT${index}`,
        bankReference: reference, remittedDate: bookedDate, receivedMinor: BigInt(total - 100), sourceHash: "c".repeat(64), requiresBankMatch: true,
        entries: { create: { position: 0, awb: `${prefix}-AWB${index}`, collectedMinor: BigInt(total), feeMinor: 100n } } } });
    }
    await db.bankFeedTransaction.create({ data: { id: bankId, reference, amountMinor: 2600n, currency: "INR", bookedDate } });
    const body = { reference, confirmed: true, remittances: references.map(id => ({ id, revision: 0 })) };
    expect((await call()).status).toBe(401);
    expect((await call(body, ["payments:read"])).status).toBe(403);
    expect((await call(undefined, ["payments:read"])).body.data).toMatchObject({ amountMinor: "2600", allocatedMinor: "2800", differenceMinor: "-200", matched: false });
    expect((await call(body, ["*"])).body.error.code).toBe("COD_GROUP_AMOUNT_MISMATCH");
    expect(await db.bankPayoutMatch.count({ where: { transactionId: bankId } })).toBe(0);
    await db.bankFeedTransaction.update({ where: { id: bankId }, data: { amountMinor: 2800n } });
    await matchBankPayouts(db);
    expect(await db.bankPayoutMatch.count({ where: { transactionId: bankId } })).toBe(0);
    const result = await Promise.all([call(body, ["*"]), call(body, ["*"])]);
    expect(result.map(row => row.status), JSON.stringify(result)).toEqual([200, 200]);
    expect(result[0]?.body.data).toMatchObject({ amountMinor: "2800", allocatedMinor: "2800", differenceMinor: "0", matched: true });
    expect(await db.codBankAllocation.count({ where: { transactionId: bankId } })).toBe(2);
    expect(await db.auditLog.count({ where: { action: "cod_remittance.group_bank_matched", resourceId: bankId } })).toBe(1);
    await expect(manuallyMatchLocalPayout(db, bankId, { statementId: firstId, kind: "COD", reasonCode: "REFERENCE_TRUNCATED", confirmed: true }, userId)).rejects.toMatchObject({ code: "BANK_TRANSACTION_ALLOCATED" });
    const bankList = await listBankPayouts(db, { status: "MATCHED", page: 1 });
    expect(bankList.items.find(item => item.id === bankId)).toMatchObject({ status: "MATCHED", groupedRemittances: expect.arrayContaining([{ id: firstId, courier: "Fixture COD Group", reference: `${prefix}-STATEMENT0` }]) });
    for (const [index, id] of references.entries()) {
      expect(await getCodRemittance(db, id)).toMatchObject({ canReconcile: true, revision: 1, bankMatch: { reference, grouped: true, amountMinor: totals[index]! - 100 } });
      expect(await reconcileCodRemittance(db, id, 1, userId)).toMatchObject({ status: "RECONCILED", canReconcile: false });
    }
    const report = await readAdminSettlementReport(db, { from: today, to: today, kind: "COD", page: 1, status: "RECONCILED" });
    const evidence = report.rows.filter(row => references.includes(row.id));
    expect(evidence).toHaveLength(2);
    expect(evidence.reduce((sum, row) => sum + Number(row.bankConfirmedMinor), 0)).toBe(2800);
    expect(await db.order.count({ where: { id: { in: orders }, status: "DELIVERED" } })).toBe(2);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await db.auditLog.deleteMany({ where: { OR: [{ userId }, { resourceId: bankId }] } });
    await db.codBankAllocation.deleteMany({ where: { transactionId: bankId } });
    await db.bankPayoutMatch.deleteMany({ where: { transactionId: bankId } });
    await db.bankFeedTransaction.deleteMany({ where: { id: bankId } });
    await db.codRemittance.deleteMany({ where: { id: { in: references } } });
    await db.trackingEvent.deleteMany({ where: { shipment: { orderId: { in: orders } } } });
    await db.shipment.deleteMany({ where: { orderId: { in: orders } } });
    await db.order.deleteMany({ where: { id: { in: orders } } });
    await db.user.deleteMany({ where: { id: userId } });
    await db.$disconnect();
  }
}, 20_000);
