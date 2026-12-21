import { randomUUID } from "node:crypto";
import { once } from "node:events";
import express from "express";
import { PrismaClient } from "@prisma/client";
import { expect, it } from "vitest";
import { errorHandler } from "../src/errors.js";
import { marketPaths } from "../src/local-market-contract.js";
import { registerLocalMarkets } from "../src/local-markets.js";
import { authenticate, signAccessToken } from "../src/security.js";

const key = "local-storefront-markets-v1";
const secret = "synthetic-market-permission-fixture";
const limiter = () => (_req: express.Request, _res: express.Response, next: express.NextFunction) => next();

it.skipIf(process.env.RUN_DB_TESTS !== "1")("persists owner-created country profiles and publishes only enabled presentation data", async () => {
  const db = new PrismaClient(), original = await db.setting.findUnique({ where: { key } });
  const id = randomUUID(), app = express();
  app.use(express.json());
  registerLocalMarkets(app, { db, environment: "test", databaseUrl: process.env.DATABASE_URL || "", auth: authenticate(secret), limiter });
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const staff = signAccessToken({ sub: id, role: "STAFF", permissions: ["settings:read", "settings:update"] }, secret);
  const owner = signAccessToken({ sub: id, role: "ADMIN", permissions: ["*"] }, secret);
  const request = (path: string, options?: RequestInit) => fetch(base + path, options);
  const write = (data: unknown, token = owner) => request(marketPaths.admin, {
    method: "PUT", headers: { "content-type": "application/json", authorization: "Bearer " + token }, body: JSON.stringify(data),
  });
  const read = async () => (await (await request(marketPaths.storefront)).json()).data;
  const sample = { country: "GB", name: "Synthetic UK market", language: "hi", currency: "GBP", enabled: false };
  try {
    await db.user.create({ data: { id, role: "ADMIN", name: "Synthetic market owner" } });
    await db.setting.deleteMany({ where: { key } });
    expect((await request(marketPaths.admin)).status).toBe(401);
    expect((await write({ revision: 0, action: "CREATE", market: sample }, staff)).status).toBe(403);
    expect(await read()).toEqual([]);
    expect((await write({ revision: 0, action: "CREATE", market: { ...sample, country: "QQ" } })).status).toBe(400);
    expect((await write({ revision: 0, action: "CREATE", market: { ...sample, currency: "CAD" } })).status).toBe(400);
    expect((await write({ revision: 0, action: "CREATE", market: { ...sample, enabled: false } })).status).toBe(200);
    expect(await read()).toEqual([]);
    expect((await write({ revision: 1, action: "CREATE", market: sample })).status).toBe(409);
    const save = { revision: 1, action: "UPDATE", market: { ...sample, enabled: true } };
    const concurrent = await Promise.all([write(save), write(save)]);
    expect(concurrent.map(result => result.status).sort()).toEqual([200, 409]);
    expect(await read()).toEqual([{ country: "GB", name: sample.name, language: "hi", currency: "GBP" }]);
    const invalidSource = await request(marketPaths.storefront, { headers: { "Sec-Fetch-Site": "cross-site" } });
    expect(invalidSource.status).toBe(404);
    const independent = new PrismaClient();
    try {
      expect((await independent.setting.findUnique({ where: { key } }))?.value).toMatchObject({ revision: 2, markets: [{ ...sample, enabled: true }] });
    } finally { await independent.$disconnect(); }
    expect((await write({ revision: 2, action: "UPDATE", market: sample })).status).toBe(200);
    expect(await read()).toEqual([]);
    expect(await db.auditLog.count({ where: { userId: id, action: "store.market_saved" } })).toBe(3);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await db.setting.deleteMany({ where: { key } });
    if (original) {
      await db.$executeRaw`INSERT INTO Setting (\`key\`, value, encrypted, updatedAt) VALUES (${key}, ${JSON.stringify(original.value)}, ${original.encrypted}, ${original.updatedAt})`;
    }
    await db.auditLog.deleteMany({ where: { userId: id } });
    await db.user.deleteMany({ where: { id } });
    await db.$disconnect();
  }
});
