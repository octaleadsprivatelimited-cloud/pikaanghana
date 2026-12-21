import { randomUUID } from "node:crypto";
import { once } from "node:events";
import express from "express";
import { PrismaClient } from "@prisma/client";
import { expect, it } from "vitest";
import { errorHandler } from "../src/errors.js";
import { registerLocalFinanceSnapshots } from "../src/local-finance-snapshots.js";
import { authenticate, signAccessToken } from "../src/security.js";

const key = "synthetic-finance-snapshot-test-key";
const path = "/api/v1/admin/payments/local-snapshots";

it.skipIf(process.env.RUN_DB_TESTS !== "1")("writes historical settlement and outstanding CSVs and keeps the original evidence after live data changes", async () => {
  const db = new PrismaClient(), actor = randomUUID(), gateway = randomUUID();
  const date = "2020-02-14", snapshots: string[] = [];
  const app = express();
  app.use(express.json());
  registerLocalFinanceSnapshots(app, { db, environment: "test", databaseUrl: process.env.DATABASE_URL || "", auth: authenticate(key),
    limiter: () => (_req, _res, next) => next() });
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const token = (permissions: string[]) => "Bearer " + signAccessToken({ sub: actor, role: "FINANCE", permissions }, key);
  const allowed = token(["payments:read", "payments:export"]), listOnly = token(["payments:read"]);
  const request = (suffix: string, auth: string, body?: object) => fetch(`${base}${path}${suffix}`, { method: body ? "POST" : "GET",
    headers: { authorization: auth, "content-type": "application/json" }, ...(body && { body: JSON.stringify(body) }) });
  const from = date, to = date;

  try {
    await db.user.create({ data: { id: actor, name: "Finance snapshot test operator", role: "ADMIN" } });
    await db.paymentSettlement.create({ data: { id: gateway, provider: "cashfree", reference: `snapshot-${gateway}`, requestKey: gateway,
      requestHash: "a".repeat(64), payoutDate: new Date(date), bankMinor: 1000n, feeMinor: 0n,
      entries: { create: { position: 0, kind: "CAPTURE", reference: "private-reference", amountMinor: 1000n } },
    } });
    expect((await request("", listOnly, { from, to, report: "SETTLEMENTS" })).status).toBe(403);
    const created = await request("", allowed, { from, to, report: "SETTLEMENTS" });
    expect(created.status).toBe(201);
    const saved = (await created.json()).data;
    snapshots.push(saved.id);
    expect(saved.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(saved).not.toHaveProperty("csv");
    await db.paymentSettlement.update({ where: { id: gateway }, data: { bankMinor: 200_000n } });
    const response = await request(`/${saved.id}/download`, allowed);
    expect(response.status).toBe(200);
    const csv = await response.text();
    expect(csv).toContain(`snapshot-${gateway}`);
    expect(csv).not.toContain("private-reference");
    expect(csv).not.toContain("2000.00");
    expect((await request(`/${saved.id}/download`, listOnly)).status).toBe(403);
    const outstanding = await request("", allowed, { from, to, report: "OUTSTANDING" });
    expect(outstanding.status).toBe(201);
    snapshots.push((await outstanding.json()).data.id);
    const list = await request("", listOnly);
    expect((await list.json()).data.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: saved.id, report: "SETTLEMENTS" })]));
    await db.setting.update({ where: { key: `finance:local-snapshot:${saved.id}:csv` }, data: { value: "changed" } });
    expect((await request(`/${saved.id}/download`, allowed)).status).toBe(404);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await db.setting.deleteMany({ where: { key: { in: snapshots.flatMap(id => [`finance:local-snapshot:${id}`, `finance:local-snapshot:${id}:csv`]) } } });
    await db.auditLog.deleteMany({ where: { userId: actor } });
    await db.paymentSettlement.deleteMany({ where: { id: gateway } });
    await db.user.deleteMany({ where: { id: actor } });
    await db.$disconnect();
  }
});
