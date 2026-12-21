import crypto from "node:crypto";
import type express from "express";
import { Prisma, type PrismaClient } from "@prisma/client";
import { buildSchema, execute, GraphQLError, Kind, parse, specifiedRules, validate as checkGraphQL, visit } from "graphql";
import { z } from "zod";
import { AppError } from "./errors.js";
import { authorize, SecretVault } from "./security.js";
import { validate } from "./validate.js";
import { storefrontProductWhere } from "./catalog-publication.js";
import { publicCatalogGst, loadGst } from "./gst.js";
import { auditLocalBusinessFeed, businessFeedPage, readLocalAppCrm, readLocalAppErp } from "./local-app-business-feeds.js";

const loopback = new Set(["localhost", "127.0.0.1", "[::1]", "::1", "::ffff:127.0.0.1"]);
export function localAppsAllowed(environment: string, databaseUrl: string, req?: express.Request) {
  if (environment === "production") return false;
  try {
    const url = new URL(databaseUrl);
    const origin = req?.get("origin");
    return url.protocol === "mysql:" && loopback.has(url.hostname) && (!req ||
      (loopback.has(req.socket.remoteAddress ?? "") && loopback.has(req.hostname) && (!origin || loopback.has(new URL(origin).hostname))));
  } catch { return false; }
}
const scopes = ["CATALOG_READ", "ORDER_STATUS_READ", "WEBHOOKS_READ", "FINANCE_EXPORT_READ", "CRM_EXPORT_READ", "ERP_STOCK_READ"] as const;
const planLimits = { FREE: 50, STANDARD: 500 } as const;
const monthlyPrice = { FREE: 0, STANDARD: 9900 } as const;
const appCatalog = [
  { name: "Catalog connector", scopes: ["CATALOG_READ"], plan: "FREE" },
  { name: "Accounting connector", scopes: ["FINANCE_EXPORT_READ", "ORDER_STATUS_READ"], plan: "STANDARD" },
  { name: "Local CRM connector", scopes: ["CRM_EXPORT_READ"], plan: "FREE" },
  { name: "Local ERP stock connector", scopes: ["ERP_STOCK_READ"], plan: "STANDARD" },
  { name: "Commerce event inbox", scopes: ["WEBHOOKS_READ"], plan: "FREE" },
] as const;
const uuid = z.uuid();
const idPath = z.object({ id: uuid });
const deliveryPath = idPath.extend({ deliveryId: uuid });
const webhookPath = idPath.extend({ webhookId: uuid });
const appInput = z.object({ name: z.string().trim().min(3).max(80), scopes: z.array(z.enum(scopes)).min(1).max(scopes.length),
  plan: z.enum(["FREE", "STANDARD"]) }).strict().refine(input => new Set(input.scopes).size === input.scopes.length);
const appUpdate = z.object({ name: z.string().trim().min(3).max(80), scopes: z.array(z.enum(scopes)).min(1).max(scopes.length),
  plan: z.enum(["FREE", "STANDARD"]), revision: z.number().int().nonnegative(), active: z.boolean() }).strict()
  .refine(input => new Set(input.scopes).size === input.scopes.length);
const since = z.object({ page: z.coerce.number().int().positive().max(200).default(1) });
const auditEvents = {
  PRODUCT_CHANGE: { resource: "product", actions: ["product.saved"] },
  PAYMENT_REFUND: { resource: "refund", actions: ["payment.refunded"] },
  STOCK_CHANGE: { resource: "variant", actions: ["inventory.adjusted", "inventory.stock_counted"] },
} as const;
const eventMappings = ["ORDER_CONFIRMED", "ORDER_STATE", "PRODUCT_CHANGE", "PAYMENT_REFUND", "STOCK_CHANGE"] as const;
const subscription = z.object({ event: z.enum(eventMappings), sink: z.enum(["INBOX", "RETRY_ONCE"]) }).strict();
const queryBody = z.object({ query: z.string().min(1).max(4096), variables: z.record(z.string().max(80), z.unknown()).optional(), operationName: z.string().max(80).optional() }).strict();
const catalogQuery = z.object({ after: uuid.optional(), first: z.coerce.number().int().min(1).max(30).default(15) });
const orderRef = z.object({ number: z.string().trim().regex(/^[A-Za-z0-9-]{3,40}$/) });
const eventSelect = { id: true, createdAt: true } as const;
const appSummary = { id: true, name: true, status: true, scopes: true, plan: true, monthlyMinor: true, revision: true, createdAt: true } as const;
const maskedCredential = { id: true, suffix: true, createdAt: true, revokedAt: true } as const;
const webhookSummary = { id: true, event: true, sink: true, active: true, createdAt: true } as const;
const monthQuery = z.object({ month: z.string().regex(/^20\d{2}-(?:0[1-9]|1[0-2])$/) }).strict();
const localInvoice = z.object({ from: z.iso.date(), to: z.iso.date() }).strict().refine(({ from, to }) => from <= to && Date.parse(to) - Date.parse(from) < 93 * 86_400_000);
const keyHash = (key: string) => crypto.createHash("sha256").update(key).digest("hex");
const noApp = () => new AppError(404, "LOCAL_APP_UNAVAILABLE", "This local app is unavailable.");
const cap = (plan: string) => plan === "STANDARD" ? planLimits.STANDARD : planLimits.FREE;
const ownerOnly: express.RequestHandler = (req, _res, next) => {
  if (req.principal?.role !== "ADMIN" || !req.principal.permissions.includes("*"))
    return next(new AppError(403, "APP_OWNER_REQUIRED", "Only the store owner can manage local apps."));
  next();
};
const ok = (res: express.Response, data: unknown, status = 200) => res.status(status).json({ success: true, data });
const datePart = (time: Date) => new Date(time.toISOString().slice(0, 10));
type Tx = Prisma.TransactionClient;
type Scope = (typeof scopes)[number];

function scopeList(data: unknown): Scope[] {
  return z.array(z.enum(scopes)).parse(data);
}
const dayCount = (tx: Tx, appId: string, day: Date) => tx.localAppUsage.aggregate({ where: { appId, day }, _sum: { total: true } });
async function authenticateApp(db: PrismaClient, header: string | undefined, required: Scope, route: string, now = new Date()) {
  const token = header?.match(/^AppKey (pk_test_[a-f0-9]{64})$/)?.[1];
  if (!token) throw new AppError(401, "APP_KEY_REQUIRED", "Provide a valid local app key.");
  return db.$transaction(async tx => {
    const credential = await tx.localAppCredential.findUnique({ where: { digest: keyHash(token) }, select: { id: true, appId: true } });
    if (!credential) throw new AppError(401, "APP_KEY_INVALID", "The local app key is invalid.");
    await tx.$queryRaw`SELECT id FROM \`LocalCommerceApp\` WHERE id = ${credential.appId} FOR UPDATE`;
    const active = await tx.localAppCredential.findFirst({ where: { id: credential.id, revokedAt: null, app: { status: "ACTIVE" } }, select: { app: { select: appSummary } } });
    if (!active) throw new AppError(401, "APP_KEY_INVALID", "The local app key is invalid.");
    if (!scopeList(active.app.scopes).includes(required)) throw new AppError(403, "APP_SCOPE_REQUIRED", "This app key lacks the required permission.");
    const day = datePart(now);
    const used = (await dayCount(tx, active.app.id, day))._sum.total ?? 0;
    if (used >= cap(active.app.plan)) throw new AppError(429, "APP_USAGE_LIMIT", "This app has used its daily request allowance.");
    await tx.localAppUsage.upsert({ where: { appId_day_route: { appId: active.app.id, day, route } },
      create: { appId: active.app.id, day, route, total: 1 }, update: { total: { increment: 1 } } });
    return { ...active.app, remaining: cap(active.app.plan) - used - 1 };
  }, { isolationLevel: "ReadCommitted" });
}
async function appAudit(tx: Tx, actor: string, appId: string, action: string, after: Prisma.InputJsonObject = {}) {
  await tx.auditLog.create({ data: { userId: actor, action: "local_app." + action, resource: "local_app", resourceId: appId, after } });
}
async function createApp(db: PrismaClient, actor: string, input: z.infer<typeof appInput>) {
  return db.$transaction(async tx => {
    const row = await tx.localCommerceApp.create({ data: { ...input, monthlyMinor: monthlyPrice[input.plan] }, select: appSummary });
    await appAudit(tx, actor, row.id, "installed", { plan: row.plan, scopes: input.scopes });
    return row;
  });
}
async function updateApp(db: PrismaClient, actor: string, id: string, input: z.infer<typeof appUpdate>) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`LocalCommerceApp\` WHERE id = ${id} FOR UPDATE`;
    const changed = await tx.localCommerceApp.updateMany({ where: { id, revision: input.revision }, data: {
      status: input.active ? "ACTIVE" : "REMOVED", name: input.name, plan: input.plan, monthlyMinor: monthlyPrice[input.plan], scopes: input.scopes, revision: { increment: 1 },
    } });
    if (!changed.count) throw new AppError(409, "LOCAL_APP_CHANGED", "Reload the app before updating it.");
    if (!input.active) {
      await tx.localAppCredential.updateMany({ where: { appId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.localAppWebhook.updateMany({ where: { appId: id }, data: { active: false } });
    }
    await appAudit(tx, actor, id, input.active ? "configured" : "uninstalled", { plan: input.plan, scopes: input.scopes });
    return tx.localCommerceApp.findUniqueOrThrow({ where: { id }, select: appSummary });
  }, { isolationLevel: "ReadCommitted" });
}
async function issueLocalAppInvoice(db: PrismaClient, actorId: string, id: string, month: string) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`LocalCommerceApp\` WHERE id = ${id} FOR UPDATE`;
    const account = await tx.localCommerceApp.findFirst({ where: { id, status: "ACTIVE" }, select: appSummary });
    if (!account) throw noApp();
    const currentMonth = new Date().toISOString().slice(0, 7);
    if (month !== currentMonth || month < account.createdAt.toISOString().slice(0, 7))
      throw new AppError(422, "APP_BILLING_MONTH", "Choose the current test billing month.");
    const key = `local-app-invoice:${id}:${month}`;
    const saved = await tx.setting.findUnique({ where: { key }, select: { value: true } });
    if (saved) return saved.value;
    const invoice = { month, currency: "INR", status: "TEST_ISSUED", testOnly: true, name: account.name,
      plan: account.plan, amountMinor: account.monthlyMinor, issuedAt: new Date().toISOString() };
    await tx.setting.create({ data: { key, value: invoice } });
    await appAudit(tx, actorId, id, "test_invoice_issued", { month, amountMinor: invoice.amountMinor, plan: invoice.plan });
    return invoice;
  }, { isolationLevel: "ReadCommitted" });
}
async function changeCredential(db: PrismaClient, actor: string, id: string, rotate: boolean) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`LocalCommerceApp\` WHERE id = ${id} FOR UPDATE`;
    if (!await tx.localCommerceApp.findFirst({ where: { id, status: "ACTIVE" }, select: { id: true } })) throw noApp();
    await tx.localAppCredential.updateMany({ where: { appId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!rotate) { await appAudit(tx, actor, id, "keys_revoked"); return { revoked: true }; }
    const key = "pk_test_" + crypto.randomBytes(32).toString("hex");
    const credential = await tx.localAppCredential.create({ data: { appId: id, suffix: key.slice(-6), digest: keyHash(key) }, select: maskedCredential });
    await appAudit(tx, actor, id, "key_rotated", { suffix: credential.suffix });
    return { ...credential, key };
  }, { isolationLevel: "ReadCommitted" });
}
async function subscribe(db: PrismaClient, vault: SecretVault, actor: string, appId: string, input: z.infer<typeof subscription>) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`LocalCommerceApp\` WHERE id = ${appId} FOR UPDATE`;
    if (!await tx.localCommerceApp.findFirst({ where: { id: appId, status: "ACTIVE" }, select: { id: true } })) throw noApp();
    if (await tx.localAppWebhook.count({ where: { appId, active: true } }) >= 20) throw new AppError(409, "SUBSCRIPTION_LIMIT", "Disable another subscription first.");
    const secret = crypto.randomBytes(32).toString("hex");
    const row = await tx.localAppWebhook.create({ data: { appId, ...input, encryptedSecret: vault.encrypt(secret) }, select: webhookSummary });
    await appAudit(tx, actor, appId, "webhook_subscribed", { event: row.event, subscriptionId: row.id });
    return { ...row, secret };
  }, { isolationLevel: "ReadCommitted" });
}
export async function runLocalAppDeliveries(db: PrismaClient, vault: SecretVault, now = new Date(), appId?: string, after?: string) {
  const subscriptions = await db.localAppWebhook.findMany({ where: {
    ...(appId && { appId }), ...(after && { id: { gt: after } }), active: true, app: { status: "ACTIVE" },
  }, select: webhookSummary, orderBy: { id: "asc" }, take: 150 });
  let queued = 0;
  for (const item of subscriptions) {
    const kind = eventMappings.find(check => item.event === check);
    if (!kind) continue;
    const window = { gte: new Date(Math.max(item.createdAt.getTime(), now.getTime() - 7 * 86_400_000)), lte: now };
    const orderEvidence = kind === "ORDER_CONFIRMED" || kind === "ORDER_STATE";
    const evidence = orderEvidence ? await db.orderHistory.findMany({
      where: { createdAt: window, ...(kind === "ORDER_CONFIRMED"
        ? { toStatus: { in: ["PAID", "CONFIRMED"] } }
        : { fromStatus: { not: null } }), localAppDeliveries: { none: { webhookId: item.id } } },
      select: eventSelect, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 40,
    }) : await db.auditLog.findMany({
      where: { resource: auditEvents[kind].resource, action: { in: [...auditEvents[kind].actions] },
        createdAt: window, localAppDeliveries: { none: { webhookId: item.id } } },
      select: eventSelect, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 40,
    });
    if (!evidence.length) continue;
    const result = await db.localAppDelivery.createMany({ skipDuplicates: true, data: evidence.map(row => ({
      webhookId: item.id, eventId: row.id, nextAt: now, payload: {
        id: row.id, type: kind, resource: orderEvidence ? "order" : auditEvents[kind].resource, occurredAt: row.createdAt.toISOString(),
      }, ...(orderEvidence ? { orderHistoryId: row.id } : { auditLogId: row.id }),
    })) });
    queued += result.count;
  }
  const available = await db.localAppDelivery.findMany({ where: { state: "PENDING", nextAt: { lte: now }, webhook: { ...(appId && { appId }), active: true, app: { status: "ACTIVE" } } },
    select: { id: true, webhook: { select: { appId: true } } }, orderBy: [{ nextAt: "asc" }, { id: "asc" }], take: 75 });
  let delivered = 0, retrying = 0;
  for (const target of available) {
    const result = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM \`LocalCommerceApp\` WHERE id = ${target.webhook.appId} FOR UPDATE`;
      const row = await tx.localAppDelivery.findFirst({ where: { id: target.id, state: "PENDING", nextAt: { lte: now },
        webhook: { active: true, app: { status: "ACTIVE" } } }, include: { webhook: true } });
      if (!row) return null;
      const attempt = row.attempts + 1;
      // These built-in sinks write receipts to the local database. They do not make network requests.
      const rejected = row.webhook.sink === "RETRY_ONCE" && attempt === 1;
      const signature = signLocalWebhook(vault.decrypt<string>(row.webhook.encryptedSecret), row.payload);
      await tx.localAppDelivery.update({ where: { id: row.id }, data: { attempts: attempt, state: rejected ? "PENDING" : "DELIVERED",
        nextAt: new Date(now.getTime() + 15_000), ...(!rejected && { signature, receivedAt: now }) } });
      await tx.localAppAttempt.create({ data: { deliveryId: row.id, number: attempt, status: rejected ? 503 : 202, createdAt: now } });
      return rejected;
    }, { isolationLevel: "ReadCommitted" });
    if (result === true) retrying++;
    if (result === false) delivered++;
  }
  return { queued, delivered, retrying, next: subscriptions.length === 150 ? subscriptions.at(-1)?.id : undefined };
}
export function startLocalAppWorker(db: PrismaClient | undefined, environment: string, databaseUrl: string, key: string, previousKey?: string) {
  if (!db || !localAppsAllowed(environment, databaseUrl)) return async () => {};
  const vault = new SecretVault(key, previousKey);
  let running: Promise<unknown> | undefined, after: string | undefined;
  const timer = setInterval(() => {
    if (running) return;
    running = runLocalAppDeliveries(db, vault, new Date(), undefined, after)
      .then(result => { after = result.next; })
      .catch(() => console.warn("Local app delivery processing failed. The queue will be retried."))
      .finally(() => { running = undefined; });
  }, 15_000);
  timer.unref();
  return async () => { clearInterval(timer); await running; };
}

export function signLocalWebhook(secret: string, body: unknown) {
  const canonical = JSON.stringify(Object.fromEntries(Object.entries(body as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))));
  return crypto.createHmac("sha256", secret).update(canonical).digest("hex");
}
const catalogSelect = {
  id: true, slug: true, name: true, description: true, hsnCode: true, taxRate: true, category: { select: { name: true } },
  variants: { where: { active: true }, orderBy: { id: "asc" as const }, take: 100,
    select: { id: true, title: true, sku: true, price: true, inventory: { select: { onHand: true, reserved: true, tracked: true } } } },
} satisfies Prisma.ProductSelect;
type CatalogProduct = Prisma.ProductGetPayload<{ select: typeof catalogSelect }>;
function useCatalogDto(row: CatalogProduct, policy: Awaited<ReturnType<typeof loadGst>>["policy"]) {
  const gst = publicCatalogGst(policy, { hsnCode: row.hsnCode, taxRate: Number(row.taxRate) });
  return { id: row.id, slug: row.slug, name: row.name, description: row.description, category: row.category.name, currency: "INR",
    priceIncludesTax: gst.priceIncludesTax, taxRate: gst.rate,
    variants: row.variants.map(item => ({ id: item.id, title: item.title, sku: item.sku, unitPrice: Number(item.price),
      available: Math.max(0, (item.inventory?.onHand ?? 0) - (item.inventory?.reserved ?? 0)), inventoryTracked: item.inventory?.tracked !== false })) };
}
async function readProducts(db: PrismaClient, input: { first: number; after?: string }, host: string) {
  const [policy, rows] = await Promise.all([loadGst(db, host), db.product.findMany({ where: { ...storefrontProductWhere(),
    ...(input.after && { id: { gt: input.after } }) }, orderBy: { id: "asc" }, take: input.first + 1, select: catalogSelect })]);
  const products = rows.slice(0, input.first);
  return { items: products.map(row => useCatalogDto(row, policy.policy)), next: rows.length > input.first ? products.at(-1)?.id ?? null : null };
}
const gql = buildSchema(`
  type Variant { id: ID! title: String! sku: String! unitPrice: Float! available: Int! inventoryTracked: Boolean! }
  type Product { id: ID! slug: String! name: String! description: String! category: String! currency: String! priceIncludesTax: Boolean! taxRate: Float! variants: [Variant!]! }
  type CatalogPage { items: [Product!]! next: ID }
  type Query { catalog(first: Int = 15, after: ID): CatalogPage! product(slug: String!): Product }
`);
const publicContract = {
  version: "2026-12-local", prefix: "/api/v1/headless", auth: "Authorization: AppKey <key>", quota: { mode: "UTC day", ...planLimits },
  routes: [
    { method: "GET", path: "/catalog", scope: "CATALOG_READ", query: { first: "1–30", after: "Last product UUID"} },
    { method: "POST", path: "/graphql", scope: "CATALOG_READ", query: "{ catalog(first: 5) { items { name slug variants { unitPrice available } } next } }" },
    { method: "GET", path: "/orders/:number", scope: "ORDER_STATUS_READ", response: "Number, status, currency and updated date" },
    { method: "GET", path: "/inbox", scope: "WEBHOOKS_READ", response: "Signed locally delivered events and receipt timestamps" },
    { method: "GET", path: "/finance.csv", scope: "FINANCE_EXPORT_READ", query: { from: "YYYY-MM-DD", to: "YYYY-MM-DD" } },
    { method: "GET", path: "/crm/contacts", scope: "CRM_EXPORT_READ", response: "Consenting synthetic contacts, sorted by ID with a cursor" },
    { method: "GET", path: "/erp/stock", scope: "ERP_STOCK_READ", response: "Retail availability and warehouse stock by SKU" },
  ],
};
async function executeCatalogQuery(db: PrismaClient, host: string, body: z.infer<typeof queryBody>) {
  let document;
  try { document = parse(body.query, { maxTokens: 260 }); }
  catch { return { errors: [{ message: "Invalid GraphQL document." }] }; }
  const operations = document.definitions.filter(node => node.kind === Kind.OPERATION_DEFINITION);
  let fields = 0;
  visit(document, { Field: () => { fields++; } });
  if (operations.length !== 1 || operations[0]?.operation !== "query" || fields > 24 ||
      document.definitions.some(node => node.kind === Kind.FRAGMENT_DEFINITION)) {
    return { errors: [{ message: "Use a single catalog query with up to 24 fields and no fragments." }] };
  }
  const errors = checkGraphQL(gql, document, specifiedRules, { maxErrors: 8 });
  if (errors.length) return { errors: errors.map(error => ({ message: error.message, locations: error.locations })) };
  const rootValue = {
    catalog: (input: Record<string, unknown>) => {
      const parsed = catalogQuery.safeParse(Object.fromEntries(Object.entries(input).filter(([, value]) => value != null)));
      if (!parsed.success) throw new GraphQLError("Choose 1–30 items and a valid cursor.");
      return readProducts(db, parsed.data, host);
    },
    product: async ({ slug }: { slug: string }) => {
      if (!/^[a-z0-9][a-z0-9-]{0,99}$/.test(slug)) return null;
      const row = await db.product.findFirst({ where: { slug, ...storefrontProductWhere() }, select: catalogSelect });
      return row ? useCatalogDto(row, (await loadGst(db, host)).policy) : null;
    },
  };
  const result = await execute({ schema: gql, document, rootValue, variableValues: body.variables, operationName: body.operationName });
  return { ...result, ...(result.errors && { errors: result.errors.map(error => ({ message:
    error.originalError && !(error.originalError instanceof GraphQLError) ? "Catalog data is temporarily unavailable." : error.message, path: error.path })) }) };
}
type Options = { db?: PrismaClient; environment: string; databaseUrl: string; key: string; previousKey?: string; auth: express.RequestHandler;
  limiter: (count: number, windowMs: number) => express.RequestHandler; exportFinance: (db: PrismaClient, range: { from: string; to: string }) => Promise<string>;
};
export function registerLocalAppRoutes(app: express.Express, options: Options) {
  const { auth, limiter } = options, vault = new SecretVault(options.key, options.previousKey);
  const owner = [auth, authorize("settings:update"), ownerOnly] as const;
  const admin = "/api/v1/admin/local-apps";
  const service = "/api/v1/headless";
  const dbFor = (req: express.Request) => {
    if (!options.db || !localAppsAllowed(options.environment, options.databaseUrl, req)) throw noApp();
    return options.db;
  };
  const signed = async (req: express.Request, res: express.Response, scope: Scope, route: string) => {
    const db = dbFor(req);
    const identity = await authenticateApp(db, req.get("authorization"), scope, route);
    res.set("X-App-Requests-Remaining", String(identity.remaining));
    return { db, identity };
  };
  app.get(`${service}/contract`, limiter(20, 60_000), (req, res) => { dbFor(req); return ok(res, publicContract); });
  app.get(`${admin}/marketplace`, ...owner, limiter(20, 60_000), (req, res) => { dbFor(req); return ok(res, appCatalog); });
  app.get(admin, ...owner, limiter(30, 60_000), async (req, res) => ok(res, await dbFor(req).localCommerceApp.findMany({ select: {
    ...appSummary, credentials: { select: maskedCredential, where: { revokedAt: null }, take: 1 },
    webhooks: { select: webhookSummary, where: { active: true }, take: 20 },
  }, orderBy: { createdAt: "desc" }, take: 100 })));
  app.post(admin, ...owner, limiter(8, 60_000), validate(appInput), async (req, res) => ok(res, await createApp(dbFor(req), req.principal!.sub, req.body), 201));
  app.put(`${admin}/:id`, ...owner, limiter(12, 60_000), validate(idPath, "params"), validate(appUpdate), async (req, res) =>
    ok(res, await updateApp(dbFor(req), req.principal!.sub, String(req.params.id), req.body)));
  app.get(`${admin}/:id/billing`, ...owner, limiter(20, 60_000), validate(idPath, "params"), async (req, res) => {
    const rows = await dbFor(req).setting.findMany({ where: { key: { startsWith: `local-app-invoice:${req.params.id}:` } },
      select: { value: true }, orderBy: { key: "desc" }, take: 24 });
    return ok(res, rows.map(row => row.value));
  });
  app.post(`${admin}/:id/billing`, ...owner, limiter(8, 60_000), validate(idPath, "params"), validate(monthQuery), async (req, res) =>
    ok(res, await issueLocalAppInvoice(dbFor(req), req.principal!.sub, String(req.params.id), req.body.month)));
  app.post(`${admin}/:id/keys`, ...owner, limiter(8, 60_000), validate(idPath, "params"), async (req, res) =>
    ok(res, await changeCredential(dbFor(req), req.principal!.sub, String(req.params.id), true), 201));
  app.delete(`${admin}/:id/keys`, ...owner, limiter(8, 60_000), validate(idPath, "params"), async (req, res) =>
    ok(res, await changeCredential(dbFor(req), req.principal!.sub, String(req.params.id), false)));
  app.get(`${admin}/:id/usage`, ...owner, limiter(20, 60_000), validate(idPath, "params"), async (req, res) =>
    ok(res, await dbFor(req).localAppUsage.findMany({ where: { appId: String(req.params.id) }, select: { day: true, route: true, total: true }, orderBy: { day: "desc" }, take: 100 })));
  app.post(`${admin}/:id/webhooks`, ...owner, limiter(8, 60_000), validate(idPath, "params"), validate(subscription), async (req, res) =>
    ok(res, await subscribe(dbFor(req), vault, req.principal!.sub, String(req.params.id), req.body), 201));
  app.delete(`${admin}/:id/webhooks/:webhookId`, ...owner, limiter(10, 60_000), validate(webhookPath, "params"), async (req, res) => {
    const id = String(req.params.id), webhookId = String(req.params.webhookId);
    await dbFor(req).$transaction(async tx => {
      const changed = await tx.localAppWebhook.updateMany({ where: { id: webhookId, appId: id, active: true }, data: { active: false } });
      if (!changed.count) throw noApp();
      await appAudit(tx, req.principal!.sub, id, "webhook_disabled", { subscriptionId: webhookId });
    });
    return ok(res, { disabled: true });
  });
  app.post(`${admin}/:id/scan`, ...owner, limiter(6, 60_000), validate(idPath, "params"), async (req, res) => {
    const db = dbFor(req), id = String(req.params.id);
    const result = await runLocalAppDeliveries(db, vault, new Date(), id);
    await appAudit(db, req.principal!.sub, id, "scanned", result);
    return ok(res, result);
  });
  app.get(`${admin}/:id/deliveries`, ...owner, limiter(20, 60_000), validate(idPath, "params"), validate(since, "query"), async (req, res) =>
    ok(res, await dbFor(req).localAppDelivery.findMany({ where: { webhook: { appId: String(req.params.id) } }, select: {
      id: true, state: true, attempts: true, nextAt: true, receivedAt: true, payload: true, history: { select: { number: true, status: true, createdAt: true } },
    }, orderBy: { createdAt: "desc" }, skip: (since.parse(req.query).page - 1) * 25, take: 25 })));
  app.post(`${admin}/:id/deliveries/:deliveryId/retry`, ...owner, limiter(12, 60_000), validate(deliveryPath, "params"), async (req, res) => {
    const db = dbFor(req), id = String(req.params.id);
    const changed = await db.localAppDelivery.updateMany({ where: { id: String(req.params.deliveryId), state: "PENDING", attempts: { lt: 3 },
      webhook: { appId: id, active: true, app: { status: "ACTIVE" } } }, data: { nextAt: new Date() } });
    if (!changed.count) throw new AppError(409, "DELIVERY_NOT_RETRYABLE", "This delivery was already received or is inactive.");
    await appAudit(db, req.principal!.sub, id, "delivery_requeued", { deliveryId: String(req.params.deliveryId) });
    return ok(res, { requeued: true });
  });
  app.get(`${service}/catalog`, limiter(60, 60_000), validate(catalogQuery, "query"), async (req, res) => {
    const { db } = await signed(req, res, "CATALOG_READ", "catalog");
    return ok(res, await readProducts(db, catalogQuery.parse(req.query), req.hostname));
  });
  app.post(`${service}/graphql`, limiter(40, 60_000), validate(queryBody), async (req, res) => {
    const { db } = await signed(req, res, "CATALOG_READ", "graphql");
    return res.json(await executeCatalogQuery(db, req.hostname, req.body));
  });
  app.get(`${service}/orders/:number`, limiter(40, 60_000), validate(orderRef, "params"), async (req, res) => {
    const { db } = await signed(req, res, "ORDER_STATUS_READ", "order_status");
    const order = await db.order.findUnique({ where: { number: String(req.params.number) }, select: { number: true, status: true, currency: true, updatedAt: true } });
    if (!order) throw new AppError(404, "APP_ORDER_UNAVAILABLE", "No order matches that number.");
    return ok(res, order);
  });
  app.get(`${service}/inbox`, limiter(50, 60_000), validate(since, "query"), async (req, res) => {
    const { db, identity } = await signed(req, res, "WEBHOOKS_READ", "inbox");
    return ok(res, await db.localAppDelivery.findMany({ where: { state: "DELIVERED", webhook: { appId: identity.id } },
      select: { id: true, payload: true, signature: true, receivedAt: true }, orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
      take: 25, skip: (since.parse(req.query).page - 1) * 25 }));
  });
  app.get(`${service}/finance.csv`, limiter(15, 60_000), validate(localInvoice, "query"), async (req, res) => {
    const { db, identity } = await signed(req, res, "FINANCE_EXPORT_READ", "finance_export");
    const range = localInvoice.parse(req.query);
    const content = await options.exportFinance(db, range);
    await db.auditLog.create({ data: { action: "local_app.finance_exported", resource: "local_app", resourceId: identity.id, after: range } });
    return res.attachment("pikaanghana-app-finance.csv").type("text/csv").send(content);
  });
  app.get(`${service}/crm/contacts`, limiter(20, 60_000), validate(businessFeedPage, "query"), async (req, res) => {
    const { db, identity } = await signed(req, res, "CRM_EXPORT_READ", "crm_contacts");
    const result = await readLocalAppCrm(db, businessFeedPage.parse(req.query));
    await auditLocalBusinessFeed(db, identity.id, "crm", result.items.length);
    return ok(res, result);
  });
  app.get(`${service}/erp/stock`, limiter(20, 60_000), validate(businessFeedPage, "query"), async (req, res) => {
    const { db, identity } = await signed(req, res, "ERP_STOCK_READ", "erp_stock");
    const result = await readLocalAppErp(db, businessFeedPage.parse(req.query));
    await auditLocalBusinessFeed(db, identity.id, "erp", result.items.length);
    return ok(res, result);
  });
}
