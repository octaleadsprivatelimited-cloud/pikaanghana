import { createHash, randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { readLocalCheckoutConfig, savedFixtureCards } from "./local-checkout-payments.js";
import { localCampaignsAllowed } from "./local-campaigns.js";

const planKey = "local-membership:plans";
const memberKey = (sub: string) => `local-membership:member:${sub}`;
const maxPlans = 8;
const day = 86_400_000;
const duePrefix = "local-membership:due:";
const chargePrefix = "local-membership:charge:";
const title = z.string().trim().min(2).max(80).regex(/^[^\p{Cc}]+$/u);
const planBody = z.object({ name: title, description: z.string().trim().min(2).max(250), termDays: z.number().int().min(7).max(365),
  redeemMinimum: z.number().int().min(1).max(10_000), enabled: z.boolean(), recurringMinor: z.number().int().min(0).max(1_000_000).default(0) }).strict();
const plan = planBody.extend({ id: z.uuid(), revision: z.number().int().positive() }).strict();
const cardId = z.enum(["card_debit_fixture", "card_credit_fixture"]);
const billingRecord = z.object({ id: z.uuid(), instrumentId: cardId, priceMinor: z.number().int().positive(), termDays: z.number().int().positive(),
  cycle: z.number().int().positive(), renew: z.boolean(), issue: z.literal("FIXTURE_UNAVAILABLE").nullable() }).strict();
const memberRecord = z.object({ planId: z.uuid(), planName: title, redeemMinimum: z.number().int().min(1).max(10_000),
  start: z.iso.datetime(), end: z.iso.datetime(), endedAt: z.iso.datetime().nullable(), version: z.number().int().positive(), billing: billingRecord.optional() }).strict();
const plansRecord = z.array(plan).max(maxPlans);
export const membershipPlanSave = z.object({ plan: planBody, revision: z.number().int().min(0) }).strict();
export const membershipJoin = z.object({ planId: z.uuid(), version: z.number().int().nonnegative(), confirmed: z.literal(true),
  billing: z.object({ instrumentId: cardId, revision: z.number().int().positive(), priceMinor: z.number().int().positive(), termDays: z.number().int().positive(), autoRenew: z.literal(true) }).strict().optional() }).strict();
export const membershipCancel = z.object({ version: z.number().int().positive(), confirmed: z.literal(true) }).strict();
export const membershipRenewal = z.object({ version: z.number().int().positive(), confirmed: z.literal(true), enabled: z.boolean(), instrumentId: cardId.optional() }).strict();
export const membershipBillingTick = z.object({ confirmed: z.literal(true) }).strict();
const chargeRecord = z.object({ reference: z.string(), subscriptionId: z.uuid(), cycle: z.number().int().positive(), amountMinor: z.number().int().positive(),
  currency: z.literal("INR"), status: z.literal("CAPTURED"), processor: z.literal("LOCAL_TEST"), capturedAt: z.iso.datetime(), from: z.iso.datetime(), through: z.iso.datetime() }).strict();
type Mode = "JOIN" | "CANCEL";
type Db = Prisma.TransactionClient;
type Member = z.infer<typeof memberRecord>;
type Customer = { id: string; email: string | null };
const activeAt = (member: Member | undefined, now: Date) => Boolean(member && !member.endedAt && Date.parse(member.start) <= now.getTime() && Date.parse(member.end) > now.getTime());
const isFixture = (email: string | null) => Boolean(email && /@example\.test$/iu.test(email));
const dueKey = (end: string, userId: string) => `${duePrefix}${end}:${userId}`;
const chargeOwnerKey = (userId: string) => `${chargePrefix}${createHash("sha256").update(userId).digest("hex").slice(0, 20)}:`;

async function listPlans(db: Db) {
  const row = await db.setting.findUnique({ where: { key: planKey }, select: { value: true } });
  return plansRecord.safeParse(row?.value).data ?? [];
}
async function readMember(db: Db, userId: string) {
  const row = await db.setting.findUnique({ where: { key: memberKey(userId) }, select: { value: true } });
  return memberRecord.safeParse(row?.value).data;
}
function write(db: Db, key: string, value: Prisma.InputJsonValue) {
  return db.setting.upsert({ where: { key }, create: { key, value, encrypted: false }, update: { value } });
}
function result(member: Member | undefined, now: Date) {
  return member ? { ...member, status: activeAt(member, now) ? "ACTIVE" as const : member.endedAt ? "CANCELLED" as const : "EXPIRED" as const } : null;
}
export function membershipPlans(db: Db) { return listPlans(db); }
export async function customerMembership(db: Db, userId: string, now = new Date()) {
  const [plans, member, user, charges, simulator] = await Promise.all([listPlans(db), readMember(db, userId), db.user.findUnique({ where: { id: userId }, select: { email: true } }),
    db.setting.findMany({ where: { key: { startsWith: chargeOwnerKey(userId) } }, select: { value: true }, orderBy: { updatedAt: "desc" }, take: 20 }),
    readLocalCheckoutConfig(db),
  ]);
  const cards = isFixture(user?.email ?? null) ? await savedFixtureCards(db, userId) : [];
  return { plans: plans.filter(row => row.enabled && (row.recurringMinor === 0 || isFixture(user?.email ?? null) && simulator.enabled)), member: result(member, now), cards,
    charges: charges.flatMap(row => { const parsed = chargeRecord.safeParse(row.value); return parsed.success ? [parsed.data] : []; }) };
}
export async function localMemberMinimum(db: Db, userId: string, baseMinimum: number, now = new Date()) {
  const member = await readMember(db, userId);
  return member && activeAt(member, now) ? Math.min(baseMinimum, member.redeemMinimum) : baseMinimum;
}
async function lockMember(tx: Db, userId: string) {
  await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${userId} FOR UPDATE`;
  return tx.user.findFirst({ where: { id: userId, role: "CUSTOMER", disabledAt: null, verifiedAt: { not: null } }, select: { id: true, email: true } });
}
async function hasCard(db: Db, customer: Customer, instrumentId: string) {
  return isFixture(customer.email) && (await savedFixtureCards(db, customer.id)).some(card => card.id === instrumentId);
}
async function putDue(tx: Db, userId: string, end: string) {
  await write(tx, dueKey(end, userId), { userId, end });
}
async function removeDue(tx: Db, userId: string, end: string) {
  await tx.setting.deleteMany({ where: { key: dueKey(end, userId) } });
}
async function captureMembership(tx: Db, userId: string, billing: z.infer<typeof billingRecord>, start: string, end: string, now: Date) {
  const reference = `SUB-${billing.id}-${billing.cycle}`;
  await tx.setting.create({ data: { key: `${chargeOwnerKey(userId)}${billing.id}:${billing.cycle}`, encrypted: false,
    value: { reference, subscriptionId: billing.id, cycle: billing.cycle, amountMinor: billing.priceMinor, currency: "INR", status: "CAPTURED", processor: "LOCAL_TEST",
      capturedAt: now.toISOString(), from: start, through: end } } });
  await tx.auditLog.create({ data: { userId, resource: "membership_subscription", resourceId: billing.id, action: "membership.test_charge_captured",
    after: { cycle: billing.cycle, amountMinor: billing.priceMinor, test: true } } });
}
export function saveMembershipPlan(db: PrismaClient, actor: string, input: z.infer<typeof membershipPlanSave>, id?: string) {
  return db.$transaction(async tx => {
    await tx.$executeRaw`INSERT INTO \`Setting\` (\`key\`, \`value\`, \`encrypted\`, \`updatedAt\`) VALUES (${planKey}, '[]', false, NOW(3)) ON DUPLICATE KEY UPDATE \`key\` = \`key\``;
    const plans = await listPlans(tx);
    const existing = id ? plans.find(candidate => candidate.id === id) : undefined;
    if (id && !existing) throw new AppError(404, "MEMBERSHIP_PLAN_MISSING", "The membership plan was not found.");
    if (input.revision !== (existing?.revision ?? 0)) throw new AppError(409, "MEMBERSHIP_PLAN_CHANGED", "Reload the membership plans before saving.");
    if (!existing && plans.length >= maxPlans) throw new AppError(422, "MEMBERSHIP_PLAN_LIMIT", "Edit an existing membership plan to stay within the plan limit.");
    if (plans.some(row => row.id !== id && row.name.toLocaleLowerCase("en-IN") === input.plan.name.toLocaleLowerCase("en-IN")))
      throw new AppError(422, "MEMBERSHIP_PLAN_NAME_USED", "Use a unique membership plan name.");
    const saved = { ...input.plan, id: existing?.id ?? randomUUID(), revision: (existing?.revision ?? 0) + 1 };
    await write(tx, planKey, [...plans.filter(row => row.id !== id), saved]);
    await tx.auditLog.create({ data: { userId: actor, resource: "membership_plan", resourceId: saved.id,
      action: "membership.plan_saved", after: { enabled: saved.enabled, termDays: saved.termDays, redeemMinimum: saved.redeemMinimum, recurringMinor: saved.recurringMinor, revision: saved.revision } } });
    return saved;
  }, { isolationLevel: "ReadCommitted" });
}
export function changeMembership(db: PrismaClient, userId: string, mode: Mode, input: { version: number; planId?: string; billing?: z.infer<typeof membershipJoin>["billing"] }, at?: Date) {
  return db.$transaction(async tx => {
    // The same customer lock protects point redemption while membership changes.
    const active = await lockMember(tx, userId);
    if (!active) throw new AppError(403, "MEMBERSHIP_ACCOUNT_REQUIRED", "Sign in with a verified customer account.");
    const now = at ?? new Date();
    const prior = await readMember(tx, userId);
    if (prior && prior.version === input.version + 1 && ((mode === "JOIN" && prior.planId === input.planId && activeAt(prior, now) &&
      (!prior.billing || (input.billing?.instrumentId === prior.billing.instrumentId && input.billing.priceMinor === prior.billing.priceMinor && input.billing.termDays === prior.billing.termDays))) ||
      (mode === "CANCEL" && (prior.endedAt || prior.billing?.renew === false))))
      return result(prior, now);
    if ((prior?.version ?? 0) !== input.version) throw new AppError(409, "MEMBERSHIP_CHANGED", "Reload your membership before making changes.");
    let next: Member;
    if (mode === "CANCEL") {
      if (!prior || (!activeAt(prior, now) && !prior.billing?.renew)) throw new AppError(409, "MEMBERSHIP_INACTIVE", "There is no active membership to cancel.");
      if (prior.billing) {
        await removeDue(tx, userId, prior.end);
        next = { ...prior, billing: { ...prior.billing, renew: false, issue: null }, version: prior.version + 1 };
      } else next = { ...prior, endedAt: now.toISOString(), version: prior.version + 1 };
    } else {
      if (activeAt(prior, now)) throw new AppError(409, "MEMBERSHIP_ALREADY_ACTIVE", "Your current membership is active until the end of its term.");
      if (prior?.billing?.renew) throw new AppError(409, "MEMBERSHIP_RENEWAL_PENDING", "Manage the existing automatic renewal before starting another plan.");
      await tx.$queryRaw`SELECT \`key\` FROM \`Setting\` WHERE \`key\` = ${planKey} LOCK IN SHARE MODE`;
      const selected = (await listPlans(tx)).find(row => row.id === input.planId && row.enabled);
      if (!selected) throw new AppError(404, "MEMBERSHIP_PLAN_MISSING", "This membership plan is unavailable.");
      next = { planId: selected.id, planName: selected.name, redeemMinimum: selected.redeemMinimum, start: now.toISOString(),
        end: new Date(now.getTime() + selected.termDays * day).toISOString(), endedAt: null, version: input.version + 1 };
      if (selected.recurringMinor) {
        const billing = input.billing;
        if (!billing || billing.priceMinor !== selected.recurringMinor || billing.revision !== selected.revision || billing.termDays !== selected.termDays)
          throw new AppError(409, "MEMBERSHIP_BILLING_TERMS_CHANGED", "Review the current test amount and renewal interval and confirm before joining.");
        if (!(await readLocalCheckoutConfig(tx, true)).enabled || !await hasCard(tx, active, billing.instrumentId))
          throw new AppError(422, "MEMBERSHIP_FIXTURE_REQUIRED", "Enable the simulator and select a saved test card for a verified local test account.");
        next.billing = { id: randomUUID(), instrumentId: billing.instrumentId, priceMinor: billing.priceMinor, termDays: billing.termDays, cycle: 1, renew: true, issue: null };
        await captureMembership(tx, userId, next.billing, next.start, next.end, now);
        await putDue(tx, userId, next.end);
      } else if (input.billing) throw new AppError(422, "MEMBERSHIP_BILLING_TERMS_CHANGED", "This complimentary plan does not require billing terms.");
    }
    await write(tx, memberKey(userId), next);
    await tx.auditLog.create({ data: { userId, resource: "membership", resourceId: next.planId, action: mode === "JOIN" ? "membership.joined" : "membership.cancelled",
      after: { planId: next.planId, version: next.version } } });
    return result(next, now);
  }, { isolationLevel: "ReadCommitted" });
}

export function changeMembershipRenewal(db: PrismaClient, userId: string, input: z.infer<typeof membershipRenewal>, now = new Date()) {
  return db.$transaction(async tx => {
    const customer = await lockMember(tx, userId);
    if (!customer) throw new AppError(403, "MEMBERSHIP_ACCOUNT_REQUIRED", "Sign in with a verified customer account.");
    const old = await readMember(tx, userId);
    if (!old?.billing || old.version !== input.version) throw new AppError(409, "MEMBERSHIP_CHANGED", "Reload your current subscription.");
    if (!input.enabled && !old.billing.renew) return result(old, now);
    const chosen = input.instrumentId ?? old.billing.instrumentId;
    if (input.enabled && (!(await readLocalCheckoutConfig(tx, true)).enabled || !await hasCard(tx, customer, chosen)))
      throw new AppError(422, "MEMBERSHIP_FIXTURE_REQUIRED", "Enable the simulator and choose a saved test card before renewing.");
    const next = { ...old, version: old.version + 1, billing: { ...old.billing, renew: input.enabled, instrumentId: chosen, issue: null } };
    if (input.enabled) await putDue(tx, userId, next.end);
    else await removeDue(tx, userId, old.end);
    await write(tx, memberKey(userId), next);
    await tx.auditLog.create({ data: { userId, resource: "membership_subscription", resourceId: old.billing.id,
      action: input.enabled ? "membership.renewal_enabled" : "membership.renewal_disabled" } });
    return result(next, now);
  }, { isolationLevel: "ReadCommitted" });
}
const dueRecord = z.object({ userId: z.uuid(), end: z.iso.datetime() }).strict();
export async function runDueLocalMemberships(db: PrismaClient, now = new Date()) {
  if (!(await readLocalCheckoutConfig(db)).enabled) return { renewed: 0, issues: 0, paused: true };
  const rows = await db.setting.findMany({ where: { key: { startsWith: duePrefix, lte: `${duePrefix}${now.toISOString()}:\uffff` } }, select: { value: true }, orderBy: { key: "asc" }, take: 100 });
  let renewed = 0, issues = 0;
  for (const row of rows) {
    const parsed = dueRecord.safeParse(row.value);
    if (!parsed.success) { issues++; continue; }
    const due = parsed.data;
    const outcome = await db.$transaction(async tx => {
      const customer = await lockMember(tx, due.userId);
      const old = await readMember(tx, due.userId);
      if (!old?.billing?.renew || old.end !== due.end) { await removeDue(tx, due.userId, due.end); return "skip"; }
      if (Date.parse(old.end) > now.getTime() || !(await readLocalCheckoutConfig(tx, true)).enabled) return "skip";
      await removeDue(tx, due.userId, old.end);
      if (!customer || !await hasCard(tx, customer, old.billing.instrumentId)) {
        await write(tx, memberKey(due.userId), { ...old, version: old.version + 1, billing: { ...old.billing, issue: "FIXTURE_UNAVAILABLE", renew: false } });
        return "issue";
      }
      // A late run starts one new full term on capture, without billing missed periods.
      const start = now.toISOString(), end = new Date(now.getTime() + old.billing.termDays * day).toISOString();
      const next = { ...old, start, end, version: old.version + 1, billing: { ...old.billing, cycle: old.billing.cycle + 1, issue: null } };
      await captureMembership(tx, due.userId, next.billing, start, end, now);
      await write(tx, memberKey(due.userId), next);
      await putDue(tx, due.userId, end);
      return "renewed";
    }, { isolationLevel: "ReadCommitted" });
    if (outcome === "renewed") renewed++;
    if (outcome === "issue") issues++;
  }
  return { renewed, issues, paused: false };
}
export async function eraseLocalMembership(tx: Db, userId: string) {
  const current = await readMember(tx, userId);
  if (current) await removeDue(tx, userId, current.end);
  await tx.setting.deleteMany({ where: { OR: [{ key: memberKey(userId) }, { key: { startsWith: chargeOwnerKey(userId) } }] } });
}
export function startLocalMembershipBilling(db: PrismaClient | undefined, environment: string, databaseUrl: string) {
  if (!db || !localCampaignsAllowed(environment, databaseUrl)) return async () => {};
  let running: Promise<unknown> | undefined;
  const tick = () => {
    if (!running) running = runDueLocalMemberships(db).catch(() => { /* Retry from durable due entries. */ }).finally(() => { running = undefined; });
  };
  const timer = setInterval(tick, 60_000);
  timer.unref();
  tick();
  return async () => { clearInterval(timer); await running; };
}
