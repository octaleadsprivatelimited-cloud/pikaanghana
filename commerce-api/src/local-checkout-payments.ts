import { createHash } from "node:crypto";
import type express from "express";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { fixtureInstruments, simulatedPaymentMethod, simulatedPaymentMethods, type FixturePaymentOrder } from "./local-checkout-payment-contract.js";
import { queueOrderConfirmation } from "./order-confirmation.js";
import { localCampaignsAllowed } from "./local-campaigns.js";
import { authorize } from "./security.js";
import { validate } from "./validate.js";

const prefix = "fixture-checkout:";
const configKey = `${prefix}settings`;
const defaults = { enabled: false, mode: "AUTO" as const, revision: 0 };
const settingSchema = z.object({ enabled: z.boolean(), mode: z.enum(["AUTO", "MANUAL"]), revision: z.number().int().nonnegative() }).strict();
const fixtureInput = z.object({ instrumentId: z.string().regex(/^[a-z_]{3,32}$/) }).strict();
const orderId = z.object({ id: z.uuid() });
const captureGuard = z.object({ confirmed: z.literal(true) }).strict();
const fixtureState = z.object({ mode: z.enum(["AUTO", "MANUAL"]), instrumentId: z.string() });
const activeCustomer = { role: "CUSTOMER", disabledAt: null, verifiedAt: { not: null } } as const;
const testHost = (value: string) => ["localhost", "127.0.0.1", "::1", "[::1]"].includes(value);
const localPeer = (value?: string) => ["127.0.0.1", "::ffff:127.0.0.1", "::1"].some(host => host === value);
const modeFrom = (reference: string | null) => /^test_pay_fixture_(AUTO|MANUAL)_[a-f0-9]{24}$/.exec(reference || "")?.[1] as "AUTO" | "MANUAL" | undefined;
const onlyFixture = () => new AppError(404, "FIXTURE_PAYMENT_NOT_FOUND", "The local test payment was not found.");
const unavailable = () => new AppError(404, "FIXTURE_CHECKOUT_UNAVAILABLE", "Local payment simulation is unavailable.");
const lookupFixture = (id: string) => fixtureInstruments.find(row => row.id === id);
type Db = Prisma.TransactionClient;
const aliasKey = (userId: string) => `${prefix}aliases:${userId}`;
const paymentKey = (orderId: string) => `${prefix}order:${orderId}`;

export function localCheckoutRequest(environment: string, databaseUrl: string, request?: express.Request) {
  if (!request || !localCampaignsAllowed(environment, databaseUrl, request.hostname) || !localPeer(request.socket.remoteAddress) || request.get("Sec-Fetch-Site") === "cross-site") return false;
  const origin = request.get("Origin");
  if (!origin) return true;
  try { const url = new URL(origin); return testHost(url.hostname) && ["https:", "http:"].includes(url.protocol); }
  catch { return false; }
}
export async function readLocalCheckoutConfig(db: Db, lock = false) {
  if (lock) await db.$queryRaw`SELECT \`key\` FROM \`Setting\` WHERE \`key\` = ${configKey} LOCK IN SHARE MODE`;
  const row = await db.setting.findUnique({ where: { key: configKey }, select: { value: true } });
  return settingSchema.safeParse(row?.value).data ?? defaults;
}
export async function localCheckoutOption(request: express.Request, db: PrismaClient | undefined, environment: string, databaseUrl: string) {
  if (!db || request.principal?.role !== "CUSTOMER" || !localCheckoutRequest(environment, databaseUrl, request)) return null;
  const customer = await db.user.findFirst({ where: { id: request.principal.sub, ...activeCustomer }, select: { id: true } });
  if (!customer) return null;
  const setting = await readLocalCheckoutConfig(db);
  return setting.enabled ? { mode: setting.mode } : null;
}
export function createFixtureCheckoutOrder(checkoutKey: string, mode: "AUTO" | "MANUAL") {
  return { externalId: `test_pay_fixture_${mode}_${createHash("sha256").update(checkoutKey).digest("hex").slice(0, 24)}` };
}
export function assertFixtureChoice(value: string, option: { mode: "AUTO" | "MANUAL" } | null) {
  const method = simulatedPaymentMethod(value);
  if (value.toLowerCase().startsWith("local_") && (!method || !option)) throw unavailable();
  return method;
}
function lockSetting(db: Db, key: string) {
  return db.$executeRaw`INSERT INTO \`Setting\` (\`key\`, \`value\`, \`encrypted\`, \`updatedAt\`) VALUES (${key}, '{}', false, NOW(3)) ON DUPLICATE KEY UPDATE \`key\` = \`key\``;
}
function putSetting(db: Db, key: string, value: Prisma.InputJsonValue) {
  return db.setting.upsert({ where: { key }, update: { value }, create: { key, value, encrypted: false } });
}
function saveConfig(db: PrismaClient, input: z.infer<typeof settingSchema>, actorId: string) {
  return db.$transaction(async tx => {
    await lockSetting(tx, configKey);
    const current = await readLocalCheckoutConfig(tx);
    if (current.revision !== input.revision) throw new AppError(409, "FIXTURE_SETTINGS_CHANGED", "Refresh payment simulation settings before saving.");
    const next = { ...input, revision: input.revision + 1 };
    await putSetting(tx, configKey, next);
    await tx.auditLog.create({ data: { userId: actorId, action: "fixture_checkout.settings_saved", resource: "setting", resourceId: configKey, before: current, after: next } });
    return next;
  }, { isolationLevel: "ReadCommitted" });
}
async function listAliases(db: Db, userId: string) {
  const stored = await db.setting.findUnique({ where: { key: aliasKey(userId) }, select: { value: true } });
  const ids = z.array(z.string()).safeParse(stored?.value).data ?? [];
  return { saved: fixtureInstruments.filter(row => ids.includes(row.id)), available: fixtureInstruments };
}
export async function savedFixtureCards(db: Db, userId: string) {
  return (await listAliases(db, userId)).saved.filter(row => row.method === "local_card");
}
function changeAlias(db: PrismaClient, userId: string, instrumentId: string, remove: boolean) {
  const instrument = lookupFixture(instrumentId);
  if (!instrument) throw new AppError(422, "FIXTURE_INSTRUMENT_UNKNOWN", "Choose a supplied test instrument.");
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${userId} FOR UPDATE`;
    const key = aliasKey(userId);
    await lockSetting(tx, key);
    const { saved } = await listAliases(tx, userId);
    const ids = new Set(saved.map(row => row.id));
    if (remove) ids.delete(instrumentId);
    else ids.add(instrumentId);
    await putSetting(tx, key, [...ids]);
    return listAliases(tx, userId);
  }, { isolationLevel: "ReadCommitted" });
}
const paymentSelection = { id: true, status: true, provider: true, externalId: true, currency: true, amount: true } as const;
const orderSelection = { id: true, number: true, status: true, userId: true, total: true, currency: true, addressSnapshot: true, payments: { select: paymentSelection, take: 2 } } as const;
type FixtureOrder = Prisma.OrderGetPayload<{ select: typeof orderSelection }>;
function details(order: FixtureOrder | null, userId?: string) {
  const payment = order?.payments[0];
  const method = payment && simulatedPaymentMethod(payment.provider);
  const mode = modeFrom(payment?.externalId ?? null);
  const snapshot = order?.addressSnapshot as { paymentMethod?: string; redacted?: boolean } | null;
  if (!order || order.payments.length !== 1 || !payment || !method || !mode || (userId && order.userId !== userId) || snapshot?.redacted ||
    snapshot?.paymentMethod !== method || order.currency !== "INR" || payment.currency !== "INR" || !order.total.equals(payment.amount)) throw onlyFixture();
  const dto: FixturePaymentOrder = { id: order.id, number: order.number, status: order.status, method, mode, total: Number(order.total), paid: payment.status === "CAPTURED", paymentStatus: payment.status };
  return { dto, payment, order };
}
export async function localFixtureOrders(db: Db, userId?: string) {
  const orders = await db.order.findMany({ where: { ...(userId && { userId }), payments: { some: { provider: { in: Object.keys(simulatedPaymentMethods) }, externalId: { startsWith: "test_pay_fixture_" } } } },
    select: orderSelection, orderBy: { createdAt: "desc" }, take: 25 });
  return orders.flatMap(order => {
    try { return [details(order, userId).dto]; }
    catch (error) { if (!(error instanceof AppError && error.code === "FIXTURE_PAYMENT_NOT_FOUND")) throw error; return []; }
  });
}

export function executeFixturePayment(db: PrismaClient, orderId: string, actorId: string, action: { kind: "AUTHORIZE"; instrumentId: string } | { kind: "CAPTURE" }) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${orderId} FOR UPDATE`;
    const ownerId = action.kind === "AUTHORIZE" ? actorId : undefined;
    const { dto, payment } = details(await tx.order.findUnique({ where: { id: orderId }, select: orderSelection }), ownerId);
    if (dto.paid) return dto;
    if (dto.status !== "PAYMENT_PENDING" || !["CREATED", "AUTHORIZED"].includes(payment.status))
      throw new AppError(409, "FIXTURE_ORDER_CLOSED", "This order is no longer awaiting local test payment.");
    const config = await readLocalCheckoutConfig(tx);
    if (!config.enabled) throw unavailable();
    const key = paymentKey(orderId);
    if (action.kind === "AUTHORIZE") {
      const instrument = lookupFixture(action.instrumentId);
      if (instrument?.method !== dto.method) throw new AppError(422, "FIXTURE_INSTRUMENT_WRONG_METHOD", "Choose a test instrument for this payment method.");
      const stored = fixtureState.safeParse((await tx.setting.findUnique({ where: { key }, select: { value: true } }))?.value).data;
      if (stored && stored.instrumentId !== instrument.id) throw new AppError(409, "FIXTURE_INSTRUMENT_CHANGED", "The order already used another test instrument.");
      if (!stored) await putSetting(tx, key, { instrumentId: instrument.id, mode: dto.mode });
      if (payment.status !== "AUTHORIZED") {
        await tx.payment.update({ where: { id: payment.id }, data: { status: "AUTHORIZED" } });
        await tx.paymentTransaction.create({ data: { paymentId: payment.id, providerEventId: `fixture:${payment.id}:authorization`, kind: "AUTHORIZED", amount: payment.amount,
          safePayload: { source: "LOCAL_FIXTURE", method: dto.method } } });
      }
      if (dto.mode === "MANUAL") return { ...dto, paymentStatus: "AUTHORIZED" };
    } else if (dto.mode !== "MANUAL" || payment.status !== "AUTHORIZED") {
      throw new AppError(409, "FIXTURE_AUTHORIZATION_REQUIRED", "The buyer must authorize a manual test payment first.");
    }
    if (!await tx.orderItem.count({ where: { orderId } })) throw new AppError(409, "FIXTURE_EMPTY_ORDER", "The order no longer contains items.");
    const items = await tx.orderItem.groupBy({ where: { orderId, inventoryTracked: true }, by: ["variantId"], _sum: { quantity: true }, orderBy: { variantId: "asc" } });
    for (const item of items) {
      const quantity = item._sum.quantity!;
      const changed = await tx.$executeRaw`UPDATE \`Inventory\` SET onHand = onHand - ${quantity}, reserved = reserved - ${quantity}, version = version + 1
        WHERE variantId = ${item.variantId} AND onHand >= ${quantity} AND reserved >= ${quantity}`;
      if (changed !== 1) throw new AppError(409, "INVENTORY_CONFLICT", "Reserved inventory could not be committed.");
      const inventory = await tx.inventory.findUniqueOrThrow({ where: { variantId: item.variantId }, select: { id: true } });
      await tx.inventoryMovement.create({ data: { inventoryId: inventory.id, referenceId: orderId, quantity: -quantity, reason: "ORDER_COMMITTED" } });
    }
    await tx.payment.update({ where: { id: payment.id }, data: { status: "CAPTURED", gatewayTransactionId: `fixture-${payment.id}`, verifiedAt: new Date() } });
    await tx.paymentTransaction.create({ data: { paymentId: payment.id, providerEventId: `fixture:${payment.id}:capture`, kind: "CAPTURED", amount: payment.amount,
      safePayload: { source: "LOCAL_FIXTURE", method: dto.method, mode: dto.mode } } });
    await tx.order.update({ where: { id: orderId }, data: { status: "PAID", workspaceRevision: { increment: 1 } } });
    await tx.orderHistory.create({ data: { orderId, fromStatus: "PAYMENT_PENDING", toStatus: "PAID", source: "LOCAL_FIXTURE_PAYMENT", actorId } });
    await tx.auditLog.create({ data: { userId: actorId, action: "fixture_checkout.captured", resource: "order", resourceId: orderId, after: { method: dto.method, mode: dto.mode } } });
    await queueOrderConfirmation(tx, orderId);
    return { ...dto, status: "PAID", paymentStatus: "CAPTURED", paid: true };
  }, { isolationLevel: "ReadCommitted" });
}

type RouteSettings = { db?: PrismaClient; environment: string; databaseUrl: string; auth: express.RequestHandler; limiter: (limit: number, duration: number) => express.RequestHandler };
export function registerLocalCheckoutPayments(app: express.Express, { db, environment, databaseUrl, auth, limiter }: RouteSettings) {
  const admin = "/api/v1/admin/payments/simulator";
  const account = "/api/v1/account/test-payments";
  const local: express.RequestHandler = (request, response, next) => {
    response.set("Cache-Control", "private, no-store");
    if (!db || !localCheckoutRequest(environment, databaseUrl, request)) throw unavailable();
    next();
  };
  const customer: express.RequestHandler = async (request, _response, next) => {
    if (request.principal?.role !== "CUSTOMER" || !await db!.user.findFirst({ where: { id: request.principal.sub, ...activeCustomer }, select: { id: true } }))
      throw new AppError(403, "FIXTURE_CUSTOMER_REQUIRED", "Sign in with a verified customer account.");
    next();
  };
  const read = authorize("payments:read");
  const update = authorize("payments:read", "payments:review");
  const out = (response: express.Response, data: unknown) => response.json({ success: true, data });
  app.get(admin, local, auth, read, limiter(40, 60_000), async (_request, response) => out(response, {
    settings: await readLocalCheckoutConfig(db!), orders: await localFixtureOrders(db!),
  }));
  app.put(admin, local, auth, update, limiter(12, 60_000), validate(settingSchema), async (request, response) => out(response, await saveConfig(db!, request.body, request.principal!.sub)));
  app.post(`${admin}/:id/capture`, local, auth, update, limiter(12, 60_000), validate(orderId, "params"), validate(captureGuard), async (request, response) =>
    out(response, await executeFixturePayment(db!, orderId.parse(request.params).id, request.principal!.sub, { kind: "CAPTURE" })));
  app.get(account, local, auth, customer, limiter(40, 60_000), async (request, response) => {
    const sub = request.principal!.sub;
    return out(response, { settings: { enabled: (await readLocalCheckoutConfig(db!)).enabled }, orders: await localFixtureOrders(db!, sub), ...await listAliases(db!, sub) });
  });
  app.get(`${account}/:id`, local, auth, customer, limiter(40, 60_000), validate(orderId, "params"), async (request, response) => {
    const order = await db!.order.findUnique({ where: { id: orderId.parse(request.params).id }, select: orderSelection });
    return out(response, details(order, request.principal!.sub).dto);
  });
  app.post(`${account}/:id/authorize`, local, auth, customer, limiter(16, 60_000), validate(orderId, "params"), validate(fixtureInput), async (request, response) =>
    out(response, await executeFixturePayment(db!, orderId.parse(request.params).id, request.principal!.sub, { kind: "AUTHORIZE", instrumentId: request.body.instrumentId })));
  app.post(`${account}/saved`, local, auth, customer, limiter(15, 60_000), validate(fixtureInput), async (request, response) =>
    out(response, await changeAlias(db!, request.principal!.sub, request.body.instrumentId, false)));
  app.delete(`${account}/saved/:instrumentId`, local, auth, customer, limiter(15, 60_000), validate(fixtureInput, "params"), async (request, response) =>
    out(response, await changeAlias(db!, request.principal!.sub, fixtureInput.parse(request.params).instrumentId, true)));
}
