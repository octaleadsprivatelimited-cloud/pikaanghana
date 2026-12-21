import { randomUUID } from "node:crypto";
import { once } from "node:events";
import express from "express";
import { PrismaClient } from "@prisma/client";
import { expect, it } from "vitest";
import { errorHandler } from "../src/errors.js";
import { registerLocalAppRoutes, runLocalAppDeliveries, signLocalWebhook } from "../src/local-apps.js";
import { authenticate, SecretVault, signAccessToken } from "../src/security.js";

const key = "synthetic-local-app-platform-test-only-key";
const adminPath = "/api/v1/admin/local-apps";
const apiPath = "/api/v1/headless";

it.skipIf(process.env.RUN_DB_TESTS !== "1")("runs app installation, scopes, quotas, signed delivery retries and revocation against local commerce records", async () => {
  const db = new PrismaClient();
  const app = express();
  app.use(express.json());
  const actor = randomUUID(), customer = randomUUID(), product = randomUUID(), order = randomUUID(), category = randomUUID(), site = randomUUID();
  const fixtureName = "Local app workflow test " + actor;
  const idList: string[] = [];
  const pass: express.RequestHandler = (_req, _res, next) => next();
  const options = { db, environment: "test", databaseUrl: process.env.DATABASE_URL || "", key, auth: authenticate(key),
    limiter: () => pass, exportFinance: async () => "From,To,Amount\r\n2026-01-01,2026-01-02,100\r\n" };
  registerLocalAppRoutes(app, options);
  const live = express();
  registerLocalAppRoutes(live, { ...options, environment: "production" });
  app.use("/live", live);
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const token = (sub: string, role: string, permissions: string[]) => `Bearer ${signAccessToken({ sub, role, permissions }, key)}`;
  const owner = token(actor, "ADMIN", ["*"]);
  const staff = token(customer, "STAFF", ["settings:update"]);
  const req = (path: string, auth?: string, method = "GET", body?: object, origin?: string) => fetch(base + path, {
    method, ...(body && { body: JSON.stringify(body) }),
    headers: { "content-type": "application/json", ...(auth && { authorization: auth }), ...(origin && { origin }) },
  });
  async function read<T>(response: Response, status = 200) {
    expect(response.status).toBe(status);
    return ((await response.json()) as { data: T }).data;
  }
  const vault = new SecretVault(key);

  try {
    await db.user.createMany({ data: [{ id: actor, name: "Test owner", role: "ADMIN" },
      { id: customer, name: "Test customer", role: "CUSTOMER", email: `${customer}@example.test`, verifiedAt: new Date(), marketingConsent: true,
        contactEmail: "private-fixture@example.test" }] });
    await db.product.create({ data: { id: product, status: "ACTIVE", slug: product, name: "Local catalog item", description: "Fixture",
      category: { create: { id: category, name: "Test category", slug: category } }, variants: { create: { id: product, title: "One", sku: product,
        price: 100, mrp: 100, weightGrams: 25, attributes: {}, inventory: { create: { onHand: 8, reserved: 2 } } } } } });
    await db.warehouseSite.create({ data: { id: site, code: site.slice(0, 20), label: "Fixture site", kind: "WAREHOUSE", address: "Synthetic site", stock: { create: { variantId: product, onHand: 5 } } } });
    await db.order.create({ data: { id: order, userId: customer, number: order, idempotencyKey: order, subtotal: 100, total: 100, tax: 0, shipping: 0,
      addressSnapshot: { email: "private-fixture@example.test" } } });

    expect((await req(adminPath)).status).toBe(401);
    expect((await req(adminPath, staff)).status).toBe(403);
    expect((await req(`/live${apiPath}/contract`)).status).toBe(404);
    expect((await req(`${apiPath}/contract`, undefined, "GET", undefined, "https://external.example.test")).status).toBe(404);
    expect(await read<{ name: string }[]>(await req(`${adminPath}/marketplace`, owner))).toEqual(expect.arrayContaining([expect.objectContaining({ name: "Local CRM connector" }), expect.objectContaining({ name: "Local ERP stock connector" })]));

    const catalogScope = { name: fixtureName, scopes: ["CATALOG_READ"], plan: "FREE" };
    const account = await read<{ id: string; revision: number }>(await req(adminPath, owner, "POST", catalogScope), 201);
    idList.push(account.id);
    const path = `${adminPath}/${account.id}`;
    const credential = await read<{ key: string; id: string; suffix: string }>(await req(`${path}/keys`, owner, "POST"), 201);
    const first = `AppKey ${credential.key}`;
    const stored = await db.localAppCredential.findUniqueOrThrow({ where: { id: credential.id } });
    expect(stored.digest).not.toContain(credential.key);
    const catalog = await req(`${apiPath}/catalog?first=1`, first);
    expect(Number(catalog.headers.get("X-App-Requests-Remaining"))).toBe(49);
    expect((await read<{ items: object[] }>(catalog)).items).toHaveLength(1);
    expect((await req(`${apiPath}/orders/${order}`, first)).status).toBe(403);
    expect((await req(`${apiPath}/crm/contacts`, first)).status).toBe(403);
    expect((await req(`${apiPath}/erp/stock`, first)).status).toBe(403);
    const graph = await req(`${apiPath}/graphql`, first, "POST", { query: "query($slug: String!) { product(slug: $slug) { name id } }", variables: { slug: product } });
    expect(graph.status).toBe(200);
    expect(await graph.json()).toMatchObject({ data: { product: { name: "Local catalog item", id: product } } });
    const invalid = await req(`${apiPath}/graphql`, first, "POST", { query: "mutation { impossible }" });
    expect(await invalid.json()).toHaveProperty("errors");

    const config = { ...catalogScope, scopes: ["CATALOG_READ", "WEBHOOKS_READ", "ORDER_STATUS_READ", "FINANCE_EXPORT_READ", "CRM_EXPORT_READ", "ERP_STOCK_READ"], active: true, revision: 0 };
    const saved = await read<{ revision: number }>(await req(path, owner, "PUT", config));
    expect((await req(path, owner, "PUT", config)).status).toBe(409);
    const month = new Date().toISOString().slice(0, 7);
    const invoice = await read(await req(`${path}/billing`, owner, "POST", { month }));
    expect(invoice).toMatchObject({ testOnly: true, currency: "INR", amountMinor: 0 });
    expect(await read(await req(`${path}/billing`, owner, "POST", { month }))).toEqual(invoice);
    expect(await read(await req(`${path}/billing`, owner))).toEqual([invoice]);
    const orderData = await read<Record<string, string>>(await req(`${apiPath}/orders/${order}`, first));
    expect(Object.keys(orderData).sort()).toEqual(["currency", "number", "status", "updatedAt"]);
    const finance = await req(`${apiPath}/finance.csv?from=2026-01-01&to=2026-01-02`, first);
    expect(finance.headers.get("content-disposition")).toContain("pikaanghana-app-finance.csv");
    expect(await finance.text()).toContain("2026-01-02,100");
    const result = async (suffix: string, after: string) => read<{ items: { id: string }[] }>(await req(`${apiPath}/${suffix}?first=30&after=${after}`, first));
    const fixtureStart = (id: string) => id.slice(0, -4) + "0000";
    const contacts = await result("crm/contacts", fixtureStart(customer));
    expect(contacts.items).toContainEqual(expect.objectContaining({ id: customer, email: `${customer}@example.test`, fixture: true }));
    expect(JSON.stringify(contacts)).not.toContain("private-fixture@example.test");
    await db.user.update({ where: { id: customer }, data: { marketingConsent: false } });
    expect((await result("crm/contacts", fixtureStart(customer))).items.some(row => row.id === customer)).toBe(false);
    expect((await result("erp/stock", fixtureStart(product))).items).toContainEqual(expect.objectContaining({ id: product, retailReserved: 2,
      warehouseStock: [{ code: site.slice(0, 20), onHand: 5 }] }));

    const hook = await read<{ id: string; secret: string }>(await req(`${path}/webhooks`, owner, "POST", { event: "ORDER_CONFIRMED", sink: "RETRY_ONCE" }), 201);
    const now = new Date(Date.now() + 500);
    await db.orderHistory.create({ data: { orderId: order, toStatus: "CONFIRMED", source: "CHECKOUT", createdAt: now } });
    expect(await runLocalAppDeliveries(db, vault, now, account.id)).toMatchObject({ queued: expect.any(Number), retrying: expect.any(Number) });
    const delivery = await db.localAppDelivery.findFirstOrThrow({ where: { webhookId: hook.id, orderHistory: { orderId: order } } });
    expect(delivery).toMatchObject({ attempts: 1, state: "PENDING" });
    expect((await read<{ payload: unknown }[]>(await req(`${apiPath}/inbox`, first)))).toHaveLength(0);
    expect(await runLocalAppDeliveries(db, vault, new Date(+now + 16_000), account.id)).toMatchObject({ queued: 0 });
    const inbox = await read<{ id: string; payload: Record<string, unknown>; signature: string }[]>(await req(`${apiPath}/inbox`, first));
    expect(inbox.find(item => item.id === delivery.id)).toMatchObject({ signature: signLocalWebhook(hook.secret, delivery.payload) });
    expect(JSON.stringify(inbox)).not.toContain("private-fixture");
    const history = await db.localAppAttempt.findMany({ where: { deliveryId: delivery.id }, orderBy: { number: "asc" } });
    expect(history.map(item => item.status)).toEqual([503, 202]);

    const day = new Date(new Date().toISOString().slice(0, 10));
    await db.localAppUsage.upsert({ where: { appId_day_route: { appId: account.id, day, route: "fixture-quota" } },
      create: { appId: account.id, day, route: "fixture-quota", total: 50 }, update: {} });
    expect((await req(`${apiPath}/catalog`, first)).status).toBe(429);
    await db.localAppUsage.deleteMany({ where: { appId: account.id, route: "fixture-quota" } });
    const rotated = await read<{ key: string }>(await req(`${path}/keys`, owner, "POST"), 201);
    expect((await req(`${apiPath}/catalog`, first)).status).toBe(401);
    expect((await req(`${apiPath}/catalog`, `AppKey ${rotated.key}`)).status).toBe(200);
    await read(await req(path, owner, "PUT", { ...config, active: false, revision: saved.revision }));
    expect((await req(`${apiPath}/catalog`, `AppKey ${rotated.key}`)).status).toBe(401);
    expect(await db.localAppWebhook.count({ where: { id: hook.id, active: true } })).toBe(0);
    expect(JSON.stringify(await read(await req(adminPath, owner)))).not.toContain(rotated.key);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    for (const id of idList) await db.setting.deleteMany({ where: { key: { startsWith: `local-app-invoice:${id}:` } } });
    await db.localCommerceApp.deleteMany({ where: { id: { in: idList } } });
    await db.auditLog.deleteMany({ where: { OR: [{ userId: actor }, { resourceId: { in: idList } }] } });
    await db.order.deleteMany({ where: { id: order } });
    await db.warehouseStock.deleteMany({ where: { siteId: site } });
    await db.warehouseSite.deleteMany({ where: { id: site } });
    await db.product.deleteMany({ where: { id: product } });
    await db.category.deleteMany({ where: { id: category } });
    await db.user.deleteMany({ where: { id: { in: [actor, customer] } } });
    await db.$disconnect();
  }
});
