import express from "express";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { expect, it } from "vitest";
import { registerLocalCustomData } from "../src/local-custom-data.js";
import { errorHandler } from "../src/errors.js";
import { authenticate, signAccessToken } from "../src/security.js";

const key = "synthetic-test-custom-data-access-key";

it.skipIf(process.env.RUN_DB_TESTS !== "1")("validates custom definitions and publishes only opted-in values for visible products", async () => {
  const db = new PrismaClient(), actor = randomUUID(), item = randomUUID(), category = randomUUID();
  const schema = "test_" + item.replaceAll("-", "").slice(0, 12);
  const app = express();
  app.use(express.json());
  registerLocalCustomData(app, { db, environment: "test", databaseUrl: process.env.DATABASE_URL || "", auth: authenticate(key),
    limiter: () => (_req, _res, next) => next() });
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const token = "Bearer " + signAccessToken({ sub: actor, role: "ADMIN", permissions: ["*"] }, key);
  const admin = "/api/v1/admin/custom-data", productRead = `/api/v1/storefront/custom-data/products/${item}`;
  const req = (path: string, method = "GET", body?: object, auth = token) => fetch(origin + path, { method, ...(body && { body: JSON.stringify(body) }),
    headers: { authorization: auth, "content-type": "application/json" } });
  const definition = { namespace: "product", key: schema, label: "Care", public: false, revision: 0, fields: [
    { key: "hand_wash", label: "Hand wash", type: "BOOLEAN", required: true }, { key: "care_date", label: "Care date", type: "DATE", required: true },
  ] };
  try {
    await db.user.create({ data: { id: actor, name: "Local shop owner fixture", role: "ADMIN" } });
    await db.product.create({ data: { id: item, slug: item, status: "ACTIVE", name: "Custom care test product", description: "Fixture",
      category: { create: { id: category, name: "Custom care fixture", slug: category } } } });
    expect((await req(admin, "PUT", definition, "")).status).toBe(401);
    expect((await req(admin, "PUT", definition)).status).toBe(200);
    const entry = `${admin}/product/${schema}/${item}`;
    expect((await req(entry, "PUT", { revision: 0, values: { hand_wash: false, care_date: "2026-02-30" } })).status).toBe(422);
    expect((await req(entry, "PUT", { revision: 0, values: { hand_wash: "yes", care_date: "2026-12-10" } })).status).toBe(422);
    expect((await req(entry, "PUT", { revision: 0, values: { hand_wash: false, care_date: "2026-12-10", extra: "ignore" } })).status).toBe(422);
    expect((await req(entry, "PUT", { revision: 0, values: { hand_wash: false, care_date: "2026-12-10" } })).status).toBe(200);
    expect((await req(`${productRead}/${schema}`, "GET", undefined, "")).status).toBe(404);
    expect((await req(admin, "PUT", { ...definition, revision: 1, fields: [{ key: "required", label: "New field", type: "TEXT", required: true }] })).status).toBe(422);
    expect((await req(admin, "PUT", { ...definition, public: true, revision: 1 })).status).toBe(200);
    expect((await (await req(productRead, "GET", undefined, "")).json()).data).toContainEqual({ key: schema, label: "Care", entries: [
      { key: "hand_wash", label: "Hand wash", value: false }, { key: "care_date", label: "Care date", value: "2026-12-10" },
    ] });
    await db.product.update({ where: { id: item }, data: { storefrontEnabled: false } });
    expect((await req(productRead, "GET", undefined, "")).status).toBe(404);
    expect((await req(`${entry}?revision=2`, "DELETE")).status).toBe(409);
    expect((await req(`${entry}?revision=1`, "DELETE")).status).toBe(200);
    const record = { ...definition, namespace: "record", public: false, fields: [{ key: "quantity", label: "Quantity", type: "INTEGER", required: true }] };
    expect((await req(admin, "PUT", record)).status).toBe(200);
    expect((await req(`${admin}/record/${schema}/first`, "PUT", { revision: 0, values: { quantity: 7 } })).status).toBe(200);
    const listing = await req(`${admin}/record/${schema}`);
    expect((await listing.json()).data.entries).toEqual([{ id: "first", revision: 1, values: { quantity: 7 } }]);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await db.setting.deleteMany({ where: { key: { startsWith: "local-custom:", contains: schema } } });
    await db.auditLog.deleteMany({ where: { userId: actor } });
    await db.product.deleteMany({ where: { id: item } });
    await db.category.deleteMany({ where: { id: category } });
    await db.user.deleteMany({ where: { id: actor } });
    await db.$disconnect();
  }
});
