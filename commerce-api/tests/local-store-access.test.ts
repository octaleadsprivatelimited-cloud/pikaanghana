import { once } from "node:events";
import { randomUUID } from "node:crypto";
import express from "express";
import { PrismaClient } from "@prisma/client";
import { expect, it } from "vitest";
import { errorHandler } from "../src/errors.js";
import { registerLocalStoreAccess } from "../src/local-store-access.js";
import { authenticate, signAccessToken } from "../src/security.js";

const key = "synthetic-test-store-access-fixture-security-key";
const setting = "store:local-access";
const admin = "/api/v1/admin/local-store-access";
const access = "/api/v1/storefront/access";

it.skipIf(process.env.RUN_DB_TESTS !== "1")("enforces the test storefront gate, expires old grants and allows owner recovery", async () => {
  const db = new PrismaClient(), actor = randomUUID();
  const original = await db.setting.findUnique({ where: { key: setting } });
  const app = express();
  app.use(express.json());
  registerLocalStoreAccess(app, { db, environment: "test", databaseUrl: process.env.DATABASE_URL || "", secret: key,
    auth: authenticate(key), limiter: () => (_req, _res, next) => next(),
  });
  app.get("/api/v1/products", (_req, res) => res.json(["private preview item"]));
  app.post("/api/v1/checkout", (_req, res) => res.sendStatus(201));
  app.post("/api/v1/account/trade/orders", (_req, res) => res.sendStatus(201));
  app.post("/api/v1/account/trade/orders/old/cancel", (_req, res) => res.sendStatus(200));
  app.get("/api/v1/account/orders", (_req, res) => res.sendStatus(200));
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const authorization = "Bearer " + signAccessToken({ sub: actor, role: "ADMIN", permissions: ["*"] }, key);
  const update = (mode: string, revision: number, password?: string) => fetch(base + admin, {
    method: "PUT", body: JSON.stringify({ mode, revision, ...(password && { password }) }),
    headers: { authorization, "content-type": "application/json" },
  });
  const verify = (password: string) => fetch(base + access, { method: "POST", redirect: "manual",
    body: new URLSearchParams({ password }) });

  try {
    await db.user.create({ data: { id: actor, name: "Store access test owner", role: "ADMIN" } });
    await db.setting.deleteMany({ where: { key: setting } });
    expect((await fetch(base + admin)).status).toBe(401);
    expect((await update("PASSWORD", 0)).status).toBe(422);
    const changed = await update("PASSWORD", 0, "fixture-store-passphrase");
    expect(changed.status).toBe(200);
    expect(await changed.json()).toMatchObject({ data: { mode: "PASSWORD", revision: 1 } });
    expect((await fetch(base + "/api/v1/products")).status).toBe(401);
    expect((await fetch(base + "/api/v1/products", { headers: { host: "untrusted.test" } })).status).toBe(401);
    expect((await verify("wrong-password")).headers.get("location")).toBe("/?access=denied");
    const granted = await verify("fixture-store-passphrase");
    const cookie = granted.headers.get("set-cookie") || "";
    expect(granted.headers.get("location")).toBe("/");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    const cookieHeader = cookie.split(";")[0]!;
    expect((await fetch(base + "/api/v1/products", { headers: { cookie: cookieHeader } })).status).toBe(200);
    expect((await update("MAINTENANCE", 0)).status).toBe(409);
    expect((await update("MAINTENANCE", 1)).status).toBe(200);
    expect((await fetch(base + "/api/v1/checkout", { method: "POST", headers: { cookie: cookieHeader } })).status).toBe(503);
    expect((await fetch(base + "/api/v1/account/orders")).status).toBe(200);
    expect((await fetch(base + "/api/v1/ACCOUNT/TRADE/ORDERS", { method: "POST" })).status).toBe(503);
    expect((await fetch(base + "/api/v1/account/trade/orders/old/cancel", { method: "POST" })).status).toBe(200);
    expect((await update("CLOSED", 2)).status).toBe(200);
    expect((await fetch(base + "/api/v1/products")).status).toBe(503);
    expect((await update("PASSWORD", 3, "replacement-store-passphrase")).status).toBe(200);
    expect((await fetch(base + "/api/v1/products", { headers: { cookie: cookieHeader } })).status).toBe(401);
    expect((await update("OPEN", 4)).status).toBe(200);
    expect((await fetch(base + "/api/v1/products")).status).toBe(200);
    const changes = await db.auditLog.findMany({ where: { userId: actor, action: "store.access_changed" } });
    expect(changes).toHaveLength(5);
    expect(JSON.stringify(changes)).not.toContain("passphrase");
    expect(JSON.stringify(changes)).not.toContain("proof");
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await db.setting.deleteMany({ where: { key: setting } });
    if (original) await db.$executeRaw`INSERT INTO \`Setting\` (\`key\`, value, encrypted, updatedAt) VALUES (${setting}, ${JSON.stringify(original.value)}, ${original.encrypted}, ${original.updatedAt})`;
    await db.auditLog.deleteMany({ where: { userId: actor } });
    await db.user.deleteMany({ where: { id: actor } });
    await db.$disconnect();
  }
});
