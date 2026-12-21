import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { storefrontProductWhere } from "./catalog-publication.js";
import { AppError } from "./errors.js";
import { indiaCalendarDate } from "./store-performance.js";
import { tradeDeferredPolicy, type TradeDeferredPolicy, type TradeDeferredRequest, type TradeQuoteInput } from "./trade-contract.js";

const policyPrefix = "trade-deferred-policy:";
const requestPrefix = "trade-deferred-request:";
const capacityKey = "trade-deferred-policy-capacity";
const indexPrefix = "trade-deferred-index:";
const policyRecord = z.object({ policy: tradeDeferredPolicy, revision: z.number().int().positive() });
const requestRecord = z.object({ id: z.uuid(), buyer: z.uuid(), variantId: z.uuid(), companyId: z.uuid(), locationId: z.uuid(),
  companyName: z.string(), locationLabel: z.string(), productName: z.string(), sku: z.string(), mode: z.enum(["PREORDER", "BACKORDER"]),
  quantity: z.number().int().positive(), state: z.enum(["QUEUED", "READY", "ORDERED", "CANCELLED"]), orderId: z.uuid().optional() });
const indexRecord = z.object({ pendingIds: z.array(z.uuid()).max(1000) });
type DeferredRow = z.infer<typeof requestRecord>;
type Db = Prisma.TransactionClient;
const policyKey = (variantId: string) => `${policyPrefix}${variantId}`;
const requestKey = (id: string) => `${requestPrefix}${id}`;
const indexKey = (variantId: string) => `${indexPrefix}${variantId}`;
const buyerKey = (id: string) => `${requestPrefix}buyer:${createHash("sha256").update(id).digest("hex").slice(0, 32)}:`;
const buyerRecordKey = (buyer: string, id: string) => `${buyerKey(buyer)}${id}`;
const missing = () => new AppError(404, "TRADE_DEFERRED_NOT_FOUND", "The wholesale stock request was not found.");
const conflict = () => new AppError(409, "TRADE_DEFERRED_CHANGED", "The wholesale stock request changed. Refresh the account and try again.");

async function lockSetting(db: Db, key: string) {
  await db.$queryRaw`SELECT \`key\` FROM \`Setting\` WHERE \`key\` = ${key} FOR UPDATE`;
}
async function lockVariant(db: Db, id: string) {
  const [row] = await db.$queryRaw<{ id: string }[]>`SELECT id FROM \`ProductVariant\` WHERE id = ${id} FOR UPDATE`;
  if (!row) throw missing();
}
async function put(db: Db, key: string, value: Prisma.InputJsonObject) {
  await db.setting.upsert({ where: { key }, create: { key, value, encrypted: false }, update: { value } });
}
async function log(db: Db, actor: string, action: string, id: string, data: Prisma.InputJsonObject) {
  await db.auditLog.create({ data: { userId: actor, action: `trade.${action}`, resource: "trade", resourceId: id, after: data } });
}
async function getRequest(db: Db, id: string) {
  const setting = await db.setting.findUnique({ where: { key: requestKey(id) }, select: { value: true } });
  return setting ? requestRecord.parse(setting.value) : undefined;
}
async function writeRequest(db: Db, value: DeferredRow) {
  await put(db, requestKey(value.id), value);
  await put(db, buyerRecordKey(value.buyer, value.id), value);
}
async function readPolicy(db: Db, variantId: string) {
  const existing = await db.setting.findUnique({ where: { key: policyKey(variantId) }, select: { value: true } });
  return existing ? policyRecord.parse(existing.value) : undefined;
}
async function pendingIndex(db: Db, variantId: string) {
  const index = await db.setting.findUnique({ where: { key: indexKey(variantId) }, select: { value: true } });
  return index ? indexRecord.parse(index.value).pendingIds : [];
}
export async function hasTradeDeferredCommitment(db: Db, variantId: string) {
  const policy = await readPolicy(db, variantId);
  return Boolean(policy?.policy.active || (await pendingIndex(db, variantId)).length);
}
async function removePending(db: Db, value: DeferredRow) {
  const pendingIds = (await pendingIndex(db, value.variantId)).filter(id => id !== value.id);
  await put(db, indexKey(value.variantId), { pendingIds });
}

export async function tradeDeferredPolicies(db: Db, variants: string[]) {
  const rows = await db.setting.findMany({ where: { key: { in: variants.map(policyKey) } }, select: { value: true } });
  return new Map(rows.map(row => { const item = policyRecord.parse(row.value); return [item.policy.variantId, item.policy] as const; }));
}
export async function adminTradeDeferred(db: Db) {
  const [policies, requests] = await Promise.all([
    db.setting.findMany({ where: { key: { startsWith: policyPrefix } }, select: { value: true }, orderBy: { updatedAt: "desc" }, take: 100 }),
    db.setting.findMany({ where: { AND: [{ key: { startsWith: requestPrefix } }, { NOT: { key: { startsWith: `${requestPrefix}buyer:` } } }] }, select: { value: true }, orderBy: { updatedAt: "desc" }, take: 100 }),
  ]);
  const parsed = policies.map(row => policyRecord.parse(row.value));
  const variants = await db.productVariant.findMany({ where: { id: { in: parsed.map(row => row.policy.variantId) } }, select: { id: true, sku: true, product: { select: { name: true } } } });
  const option = new Map(variants.map(variant => [variant.id, `${variant.product.name} · ${variant.sku}`]));
  return { policies: parsed.map(row => ({ ...row, optionLabel: option.get(row.policy.variantId) ?? "Unavailable product option" })),
    requests: requests.map(row => requestRecord.parse(row.value)) };
}
export async function customerTradeDeferred(db: Db, userId: string) {
  const requests = await db.setting.findMany({ where: { key: { startsWith: buyerKey(userId) } }, select: { value: true }, orderBy: { updatedAt: "desc" }, take: 50 });
  const policies = await tradeDeferredPolicies(db, requests.map(row => requestRecord.parse(row.value).variantId));
  return requests.map(row => requestRecord.parse(row.value)).filter(row => row.buyer === userId).map(({ buyer: _buyer, ...row }) => ({ ...row, availableOn: policies.get(row.variantId)?.availableOn ?? null }));
}

export function saveTradeDeferredPolicy(db: PrismaClient, actor: string, policy: TradeDeferredPolicy, revision: number) {
  return db.$transaction(async tx => {
    await lockVariant(tx, policy.variantId);
    const existing = await readPolicy(tx, policy.variantId);
    if ((existing?.revision ?? 0) !== revision) throw conflict();
    if (!existing) {
      await tx.$executeRaw`INSERT INTO \`Setting\` (\`key\`, \`value\`, \`encrypted\`, \`updatedAt\`) VALUES (${capacityKey}, '{}', false, NOW(3)) ON DUPLICATE KEY UPDATE \`key\` = \`key\``;
      if (await tx.setting.count({ where: { key: { startsWith: policyPrefix } } }) >= 100)
        throw new AppError(422, "TRADE_DEFERRED_POLICY_LIMIT", "Save up to 100 deferred stock policies in this local preview.");
    }
    const date = new Date(`${policy.availableOn}T00:00:00Z`);
    if (policy.active && (date.getTime() > Date.now() + 366 * 86_400_000 || (!existing && policy.availableOn < indiaCalendarDate(new Date())) ||
      (!existing && policy.mode === "PREORDER" && policy.availableOn === indiaCalendarDate(new Date()))))
      throw new AppError(422, "TRADE_DATE_RANGE", "Use an upcoming preorder release or a backorder date from today, within the next year.");
    if (policy.active) {
      await tx.$queryRaw`SELECT id FROM \`Inventory\` WHERE variantId = ${policy.variantId} FOR UPDATE`;
      if (!await tx.productVariant.findFirst({ where: { id: policy.variantId, active: true, inventory: { is: { tracked: true } }, product: storefrontProductWhere() }, select: { id: true } })) throw missing();
    }
    const state = { policy, revision: revision + 1 };
    await put(tx, policyKey(policy.variantId), state);
    await log(tx, actor, "deferred_policy_saved", policy.variantId, { revision: state.revision, mode: policy.mode, active: policy.active });
    return state;
  }, { isolationLevel: "ReadCommitted" });
}

export async function createDeferredRequest(db: Db, userId: string, input: TradeDeferredRequest, option: {
  companyName: string; locationLabel: string; productName: string; sku: string; stock: number; minimum: number;
}) {
  const id = input.requestId;
  const key = `trade-deferred-lock:${id}`;
  await db.$executeRaw`INSERT INTO \`Setting\` (\`key\`, \`value\`, \`encrypted\`, \`updatedAt\`) VALUES (${key}, '{}', false, NOW(3)) ON DUPLICATE KEY UPDATE \`key\` = \`key\``;
  const prior = await getRequest(db, id);
  if (prior) {
    if (prior.buyer !== userId || prior.companyId !== input.companyId || prior.locationId !== input.locationId || prior.variantId !== input.variantId || prior.quantity !== input.quantity) throw conflict();
    return { request: prior, replayed: true };
  }
  const configured = await readPolicy(db, input.variantId);
  if (!configured?.policy.active) throw missing();
  const { policy } = configured;
  const today = indiaCalendarDate(new Date());
  if (policy.mode === "PREORDER" ? policy.availableOn <= today : option.stock >= input.quantity)
    throw new AppError(422, "TRADE_DEFERRED_NOT_NEEDED", "Place a regular wholesale order for available items.");
  if (input.quantity < option.minimum || input.quantity > policy.maximum)
    throw new AppError(422, "TRADE_DEFERRED_QUANTITY", `Choose from ${option.minimum} to ${policy.maximum} units.`);
  const pendingIds = await pendingIndex(db, input.variantId);
  const settings = await db.setting.findMany({ where: { key: { in: pendingIds.map(requestKey) } }, select: { value: true } });
  const pending = settings.map(row => requestRecord.parse(row.value));
  if (pending.some(row => row.buyer === userId && row.companyId === input.companyId && row.locationId === input.locationId))
    throw new AppError(409, "TRADE_DEFERRED_ALREADY_OPEN", "Cancel or convert your open stock request before creating another for this location.");
  if (pending.reduce((total, row) => total + row.quantity, input.quantity) > policy.maximum)
    throw new AppError(409, "TRADE_DEFERRED_CAPACITY", "The available preorder or backorder allocation has been reached.");
  const request: DeferredRow = { id, buyer: userId, variantId: input.variantId, companyId: input.companyId, locationId: input.locationId,
    companyName: option.companyName, locationLabel: option.locationLabel, productName: option.productName, sku: option.sku,
    mode: policy.mode, quantity: input.quantity, state: "QUEUED" };
  await writeRequest(db, request);
  await put(db, indexKey(input.variantId), { pendingIds: [...pendingIds, id] });
  await log(db, userId, "deferred_requested", id, { mode: policy.mode, quantity: input.quantity });
  return { request, replayed: false };
}

export function updateDeferredRequest(db: PrismaClient, id: string, actor: string, state: "READY" | "CANCELLED", customer: boolean) {
  return db.$transaction(async tx => {
    if (customer && !await tx.user.findFirst({ where: { id: actor, role: "CUSTOMER", verifiedAt: { not: null }, disabledAt: null }, select: { id: true } })) throw missing();
    const initial = await getRequest(tx, id);
    if (!initial || (customer && initial.buyer !== actor)) throw missing();
    await lockVariant(tx, initial.variantId);
    await lockSetting(tx, requestKey(id));
    const current = await getRequest(tx, id);
    if (!current || (customer && current.buyer !== actor)) throw missing();
    if (current.state === state) return current;
    if (current.state === "ORDERED" || current.state === "CANCELLED") throw conflict();
    if (state === "READY") {
      const configured = await readPolicy(tx, current.variantId);
      const inventory = await tx.inventory.findUnique({ where: { variantId: current.variantId } });
      if (!configured?.policy.active || configured.policy.availableOn > indiaCalendarDate(new Date()) || configured.policy.mode !== current.mode)
        throw new AppError(422, "TRADE_DEFERRED_BEFORE_RELEASE", "Enable the original stock policy and wait until the availability date before marking a request ready.");
      if (!inventory?.tracked || inventory.onHand - inventory.reserved < current.quantity)
        throw new AppError(409, "TRADE_INSUFFICIENT_STOCK", "Receive sufficient stock before marking a request ready.");
    }
    const updated = { ...current, state };
    await writeRequest(tx, updated);
    if (state === "CANCELLED") await removePending(tx, current);
    await log(tx, actor, state === "READY" ? "deferred_ready" : "deferred_cancelled", id, { state });
    return updated;
  }, { isolationLevel: "ReadCommitted" });
}

export async function requireDeferredConversion(db: Db, input: TradeQuoteInput, userId: string) {
  if (!input.requestId) return;
  const request = await getRequest(db, input.requestId);
  const line = input.lines[0];
  if (!request || request.buyer !== userId || request.companyId !== input.companyId || request.locationId !== input.locationId) throw missing();
  if (!line || request.variantId !== line.variantId || request.quantity !== line.quantity || request.state !== "READY") throw conflict();
  const configured = await readPolicy(db, request.variantId);
  if (!configured?.policy.active || configured.policy.availableOn > indiaCalendarDate(new Date()) || configured.policy.mode !== request.mode)
    throw new AppError(409, "TRADE_DEFERRED_BEFORE_RELEASE", "This stock request is no longer available for conversion.");
  return request;
}

export async function recordDeferredConversion(db: Db, request: DeferredRow, orderId: string) {
  await writeRequest(db, { ...request, state: "ORDERED", orderId });
  await removePending(db, request);
  await log(db, request.buyer, "deferred_ordered", request.id, { orderId });
}
