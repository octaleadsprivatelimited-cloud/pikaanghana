import { randomUUID } from "node:crypto";
import { once } from "node:events";
import express from "express";
import { PrismaClient } from "@prisma/client";
import { expect, it } from "vitest";
import { listBankPayouts } from "../src/bank-payout-feed.js";
import { errorHandler } from "../src/errors.js";
import { registerAffiliatePayoutRoutes } from "../src/local-affiliate-payouts.js";
import { registerCampaignVisit, resolveCampaignAttribution } from "../src/local-campaigns.js";
import { authenticate, signAccessToken } from "../src/security.js";

it.skipIf(process.env.RUN_DB_TESTS !== "1")("accrues attributed delivered sales and verifies one exact bank debit for an affiliate payout", async () => {
  const db = new PrismaClient();
  const [campaignId, adminId, orderA, orderB, orderC, bankId, wrongBankId] = Array.from({ length: 7 }, randomUUID) as [string, string, string, string, string, string, string];
  const prefix = `aff-test-${campaignId.slice(0, 10)}`;
  const paymentIds: string[] = [];
  const orderIds = [orderA, orderB, orderC];
  const secret = "affiliate-payout-local-fixture-secret-001";
  const day = 86_400_000;
  const now = new Date();
  const yesterday = new Date(now.getTime() - day * 12);
  const iso = (date: Date) => date.toISOString().slice(0, 10);
  const spec = { name: prefix, kind: "AFFILIATE", audience: "ALL_OPTED_IN", subject: "Synthetic affiliate", body: "Synthetic payout test", callToAction: "Browse",
    destination: "/shop", source: "affiliate", medium: "partner", tag: prefix, partner: "Synthetic Partner", startsAt: new Date(now.getTime() - 20 * day).toISOString(), endsAt: new Date(now.getTime() + day).toISOString() };
  const app = express();
  app.use(express.json());
  registerAffiliatePayoutRoutes(app, { db, environment: "test", databaseUrl: process.env.DATABASE_URL ?? "", auth: authenticate(secret), limiter: () => (_req, _res, next) => next() });
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const endpoint = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1/admin/affiliate-payouts`;
  const send = async (suffix: string, method = "GET", body?: object, permissions = ["*"]) => {
    const response = await fetch(`${endpoint}${suffix}`, { method, headers: { "content-type": "application/json",
      authorization: `Bearer ${signAccessToken({ sub: adminId, role: "ADMIN", permissions }, secret)}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, json: await response.json() };
  };
  try {
    await db.user.create({ data: { id: adminId, name: "Affiliate fixture owner", role: "ADMIN", email: `${prefix}@example.test` } });
    await db.campaignPlan.create({ data: { id: campaignId, state: "ACTIVE", spec } });
    const visit = await registerCampaignVisit(db, secret, { campaignId, visitorId: randomUUID(), source: spec.source, medium: spec.medium, tag: spec.tag });
    const attribution = await resolveCampaignAttribution(db, secret, visit.token!);
    expect(attribution).toMatchObject({ id: campaignId, partner: "Synthetic Partner" });
    for (const [index, id] of orderIds.entries()) {
      const createdAt = new Date(yesterday.getTime() - day);
      const deliveredAt = index === 2 ? now : yesterday;
      const provider = index === 1 ? "local_card" : "manual_bank";
      const record = await db.order.create({ data: { id, number: `${prefix}-${index}`, idempotencyKey: id, status: "DELIVERED", createdAt, subtotal: 200, discount: 20, shipping: 30,
        tax: 20, total: 230, addressSnapshot: { paymentMethod: provider, campaign: attribution, returnRequestWindowDays: 8 },
        history: { create: { fromStatus: "SHIPPED", toStatus: "DELIVERED", createdAt: deliveredAt, source: "fixture" } },
        payments: { create: { provider, status: "CAPTURED", amount: 230, currency: "INR", verifiedAt: createdAt, idempotencyKey: `${prefix}-pay-${index}`,
          gatewayTransactionId: `${prefix}-manual-capture-${index}` } },
      }, include: { payments: true } });
      paymentIds.push(record.payments[0]!.id);
    }
    const cfg = await send(`/${campaignId}/policy`, "PUT", { enabled: true, rateBps: 1000, earnedFrom: iso(new Date(now.getTime() - day * 16)), revision: 0 });
    expect(cfg.status, JSON.stringify(cfg.json)).toBe(200);
    const accrue = () => send(`/${campaignId}/accrue`, "POST", {});
    expect((await accrue()).json.data).toEqual({ accrued: 1, adjusted: 0 });
    expect((await accrue()).json.data).toEqual({ accrued: 0, adjusted: 0 });
    expect((await send(`/${campaignId}`)).json.data.commissions).toMatchObject([{ orderId: orderA, paid: false, amountMinor: "1800" }]);
    await db.refund.create({ data: { paymentId: paymentIds[0]!, amount: 30, status: "SUCCEEDED", idempotencyKey: `${prefix}-refund` } });
    expect((await accrue()).json.data).toEqual({ accrued: 0, adjusted: 1 });
    expect((await send(`/${campaignId}`)).json.data.commissions).toMatchObject([{ orderId: orderA, paid: false, amountMinor: "1500" }]);
    await db.bankFeedTransaction.createMany({ data: [{ id: bankId, reference: `${prefix}-bank`, amountMinor: -1500n, currency: "INR", bookedDate: new Date(iso(now)) },
      { id: wrongBankId, reference: `${prefix}-wrong`, amountMinor: -1501n, currency: "INR", bookedDate: new Date(iso(now)) }] });
    const transaction = (bankReference: string, permissions?: string[]) => send(`/${campaignId}/payout`, "POST", { bankReference, orders: [orderA], confirmed: true }, permissions);
    expect((await transaction(`${prefix}-bank`, ["marketing:update", "payments:read"])).status).toBe(403);
    expect((await transaction(`${prefix}-wrong`)).json.error.code).toBe("AFFILIATE_PAYOUT_AMOUNT");
    const paid = await Promise.all([transaction(`${prefix}-bank`), transaction(`${prefix}-bank`)]);
    expect(paid.map(result => result.status), JSON.stringify(paid)).toEqual([200, 200]);
    expect(paid.map(row => row.json.data.replayed).sort()).toEqual([false, true]);
    expect((await send(`/${campaignId}`)).json.data).toMatchObject({ commissions: [{ orderId: orderA, paid: true, amountMinor: "1500" }], payouts: [{ amountMinor: "1500", orders: 1 }] });
    expect((await listBankPayouts(db, { page: 1, status: "MATCHED" })).items.find(row => row.id === bankId)).toMatchObject({ reason: "AFFILIATE_PAYOUT", amountMinor: -1500 });
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await db.auditLog.deleteMany({ where: { userId: adminId } });
    await db.affiliateCommission.deleteMany({ where: { campaignId } });
    await db.affiliatePayout.deleteMany({ where: { campaignId } });
    await db.affiliatePolicy.deleteMany({ where: { campaignId } });
    await db.campaignVisit.deleteMany({ where: { campaignId } });
    await db.campaignPlan.deleteMany({ where: { id: campaignId } });
    await db.bankFeedTransaction.deleteMany({ where: { id: { in: [bankId, wrongBankId] } } });
    await db.refund.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await db.payment.deleteMany({ where: { id: { in: paymentIds } } });
    await db.order.deleteMany({ where: { id: { in: orderIds } } });
    await db.user.deleteMany({ where: { id: adminId } });
    await db.$disconnect();
  }
}, 20_000);
