import { randomUUID } from "node:crypto";
import { once } from "node:events";
import express from "express";
import { PrismaClient } from "@prisma/client";
import { expect, it } from "vitest";
import { accountRewards, redeemRewards } from "../src/customer-rewards.js";
import { errorHandler } from "../src/errors.js";
import { registerLocalMembershipRoutes } from "../src/local-membership-routes.js";
import { customerMembership, localMemberMinimum } from "../src/local-membership.js";
import { authenticate, signAccessToken } from "../src/security.js";

it.skipIf(process.env.RUN_DB_TESTS !== "1")("enforces a complimentary membership benefit in the existing loyalty ledger across join, cancel and expiry", async () => {
  const db = new PrismaClient();
  const [owner, member, other, pastOrder] = Array.from({ length: 4 }, randomUUID) as [string, string, string, string];
  const key = "local-membership-fixture-signing-key-00001";
  const rewardPolicyKey = `local-membership-fixture:rewards:${owner}`;
  const settingKeys = ["local-membership:plans", rewardPolicyKey];
  const rewardsFixtureDb = db.$extends({ query: { setting: { findUnique({ args, query }) {
    return query(args.where.key === "program:customer-rewards" ? { ...args, where: { ...args.where, key: rewardPolicyKey } } : args);
  } } } }) as unknown as PrismaClient;
  const previous = await db.setting.findMany({ where: { key: { in: settingKeys } } });
  const users = [owner, member, other];
  const app = express();
  app.use(express.json());
  registerLocalMembershipRoutes(app, { db, environment: "test", databaseUrl: process.env.DATABASE_URL ?? "", auth: authenticate(key), limiter: () => (_req, _res, next) => next() });
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;
  const call = async (url: string, sub: string, verb = "GET", body?: object) => {
    const response = await fetch(base + url, { method: verb, headers: { "content-type": "application/json", authorization: `Bearer ${signAccessToken({ sub, role: sub === owner ? "ADMIN" : "CUSTOMER", permissions: sub === owner ? ["*"] : [] }, key)}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  try {
    await db.user.createMany({ data: users.map((id, index) => ({ id, name: `Membership fixture ${index}`, role: index === 0 ? "ADMIN" : "CUSTOMER", email: `${id}@example.test`, verifiedAt: new Date() })) });
    await db.setting.upsert({ where: { key: settingKeys[1]! }, create: { key: settingKeys[1]!, value: { revision: 1, policy: { enabled: true, spendPerPointMinor: 1000, pointValueMinor: 100, referralPoints: 0, matureDays: 1, minimumRedemption: 10 } }, encrypted: false },
      update: { value: { revision: 1, policy: { enabled: true, spendPerPointMinor: 1000, pointValueMinor: 100, referralPoints: 0, matureDays: 1, minimumRedemption: 10 } } } });
    await db.order.create({ data: { id: pastOrder, number: `MEMBER-${pastOrder}`, idempotencyKey: pastOrder, userId: member, status: "DELIVERED", subtotal: 100, tax: 0, shipping: 0, total: 100,
      addressSnapshot: { paymentMethod: "cod" } } });
    await db.rewardCredit.create({ data: { userId: member, orderId: pastOrder, kind: "PURCHASE", points: 8, unitMinor: 1000 } });
    const plan = { name: `Complimentary fixture ${owner}`, description: "Synthetic membership test plan", termDays: 30, redeemMinimum: 3, enabled: true };
    const policy = { revision: 0, plan };
    expect((await call("/admin/memberships", member, "POST", policy)).status).toBe(403);
    const created = await call("/admin/memberships", owner, "POST", policy);
    expect(created.status, JSON.stringify(created.data)).toBe(201);
    const id = created.data.data.id;
    const join = (version: number) => call("/account/membership/join", member, "POST", { planId: id, version, confirmed: true });
    expect((await accountRewards(rewardsFixtureDb, member, true)).minimum).toBe(10);
    const redemption = { points: 3, requestKey: randomUUID() };
    await expect(redeemRewards(rewardsFixtureDb, member, redemption, true)).rejects.toMatchObject({ code: "REWARDS_REDEMPTION_UNAVAILABLE" });
    const results = await Promise.all([join(0), join(0)]);
    expect(results.map(row => row.status), JSON.stringify(results)).toEqual([200, 200]);
    expect(results[0]?.data.data).toMatchObject({ planId: id, status: "ACTIVE", version: 1, redeemMinimum: 3 });
    expect((await accountRewards(rewardsFixtureDb, member, true)).minimum).toBe(3);
    expect((await accountRewards(rewardsFixtureDb, member)).minimum).toBe(10);
    expect((await accountRewards(rewardsFixtureDb, other, true)).minimum).toBe(10);
    expect((await call("/account/membership", other)).data.data.member).toBeNull();
    await expect(redeemRewards(rewardsFixtureDb, member, redemption, true)).resolves.toMatchObject({ points: 3, valueMinor: 300 });
    expect((await db.rewardRedemption.findMany({ where: { userId: member } })).length).toBe(1);
    expect(await localMemberMinimum(db, member, 10, new Date(Date.now() + 31 * 86_400_000))).toBe(10);
    expect((await customerMembership(db, member, new Date(Date.now() + 31 * 86_400_000))).member?.status).toBe("EXPIRED");
    const patched = await call(`/admin/memberships/${id}`, owner, "PUT", { revision: 1, plan: { ...plan, redeemMinimum: 4 } });
    expect(patched.status, JSON.stringify(patched.data)).toBe(200);
    expect((await accountRewards(rewardsFixtureDb, member, true)).minimum).toBe(3);
    const cancelled = await call("/account/membership/cancel", member, "POST", { version: 1, confirmed: true });
    expect(cancelled.data.data).toMatchObject({ status: "CANCELLED", version: 2 });
    expect((await accountRewards(rewardsFixtureDb, member, true)).minimum).toBe(10);
    expect((await join(2)).data.data).toMatchObject({ status: "ACTIVE", redeemMinimum: 4, version: 3 });
    expect(await db.auditLog.count({ where: { userId: member, action: "membership.joined" } })).toBe(2);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    const cards = await db.storeGiftCard.findMany({ where: { userId: member }, select: { id: true } });
    await db.rewardRedemption.deleteMany({ where: { userId: member } });
    await db.storeGiftCard.deleteMany({ where: { id: { in: cards.map(row => row.id) } } });
    await db.rewardCredit.deleteMany({ where: { userId: member } });
    await db.order.deleteMany({ where: { id: pastOrder } });
    await db.auditLog.deleteMany({ where: { userId: { in: users } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.setting.deleteMany({ where: { key: { in: [...settingKeys, ...users.map(id => `local-membership:member:${id}`)] } } });
    for (const setting of previous) await db.setting.create({ data: { ...setting, value: setting.value as never } });
    await db.$disconnect();
  }
}, 45_000);
