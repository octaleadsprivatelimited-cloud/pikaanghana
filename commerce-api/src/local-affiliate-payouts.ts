import type express from "express";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { campaignSpecSchema } from "./local-campaigns.js";
import { AppError } from "./errors.js";
import { localCheckoutRequest } from "./local-checkout-payments.js";
import { simulatedPaymentMethod } from "./local-checkout-payment-contract.js";
import { manualReimbursementSource, reimbursementRecords } from "./manual-reimbursements.js";
import { settlementReferencePattern } from "./payment-settlement-contract.js";
import { deliveryHistorySources, returnDeadline } from "./return-deadline.js";
import { authorize } from "./security.js";
import { capturedPaymentReference, indiaCalendarDate, moneyMinor } from "./store-performance.js";
import { validate } from "./validate.js";

const prefix = "/api/v1/admin/affiliate-payouts";
const day = 86_400_000;
const maximum = 50;
const policySchema = z.object({ revision: z.number().int().nonnegative(), enabled: z.boolean(), rateBps: z.number().int().min(1).max(3000), earnedFrom: z.iso.date() }).strict();
const campaignParam = z.object({ id: z.uuid() });
const payoutInput = z.object({ bankReference: z.string().trim().regex(settlementReferencePattern),
  orders: z.array(z.uuid()).min(1).max(maximum), confirmed: z.literal(true) }).strict().refine(input => new Set(input.orders).size === input.orders.length);
const configInclude = { affiliatePolicy: true } as const;
type Db = Prisma.TransactionClient;
const missing = () => new AppError(404, "AFFILIATE_NOT_FOUND", "Choose a tracked affiliate campaign.");
const cash = (value: Prisma.Decimal) => moneyMinor(value);
const orderSelection = {
  id: true, number: true, status: true, currency: true, createdAt: true, addressSnapshot: true, subtotal: true, discount: true, total: true, tax: true,
  history: { where: { OR: [{ toStatus: "DELIVERED" as const, fromStatus: { in: [...deliveryHistorySources] } }, { source: manualReimbursementSource }] }, select: { createdAt: true, toStatus: true, source: true, metadata: true }, orderBy: { createdAt: "asc" as const } },
  returns: { select: { status: true } },
  payments: { select: { status: true, provider: true, externalId: true, gatewayTransactionId: true, amount: true, currency: true, verifiedAt: true,
    refunds: { select: { status: true, amount: true } } } },
  shipments: { select: { codRemittanceEntry: { select: { collectedMinor: true, remittance: { select: { reconciledAt: true } } } } } },
} satisfies Prisma.OrderSelect;
type EligibleOrder = Prisma.OrderGetPayload<{ select: typeof orderSelection }>;
const eligibleStates = ["DELIVERED", "RETURN_REQUESTED", "RETURN_APPROVED", "RETURNED", "REFUND_PENDING", "REFUNDED"] as const;
function evidenceFor(order: EligibleOrder, campaignId: string, partner: string, earnedFrom: Date, now: Date) {
  const snapshot = order.addressSnapshot as { paymentMethod?: string; redacted?: boolean; returnRequestWindowDays?: number;
    gst?: { includedTaxMinor?: number }; campaign?: { id?: string; partner?: string } } | null;
  const delivered = order.history.find(event => event.toStatus === "DELIVERED")?.createdAt;
  if (!snapshot || snapshot.redacted || snapshot.campaign?.id !== campaignId || snapshot.campaign.partner !== partner ||
    !eligibleStates.some(state => state === order.status) || order.currency !== "INR" || !delivered || order.createdAt < earnedFrom ||
    delivered.getTime() + 7 * day > now.getTime() || order.returns.some(request => ["REQUESTED", "APPROVED", "RECEIVED"].includes(request.status))) return null;
  const deadline = returnDeadline(snapshot.returnRequestWindowDays, delivered.toISOString(), now.getTime());
  if (deadline.throughDate && !deadline.needsReview) return null;
  const method = snapshot.paymentMethod || "";
  if (simulatedPaymentMethod(method) || ["local_pos", "gift_card", "development"].includes(method)) return null;
  let refunds = 0n;
  if (method === "cod") {
    const collection = order.shipments.reduce((sum, parcel) => sum + (parcel.codRemittanceEntry?.remittance.reconciledAt ? parcel.codRemittanceEntry.collectedMinor : 0n), 0n);
    if (order.payments.length || collection !== cash(order.total)) return null;
    refunds = reimbursementRecords(order.history).reduce((sum, entry) => sum + BigInt(Math.round(entry.amount * 100)), 0n);
  } else {
    const paid = order.payments.filter(payment => ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"].includes(payment.status));
    const verified = paid.map(payment => capturedPaymentReference(order.id, payment));
    if (!paid.length || paid.some(payment => payment.currency !== "INR" || simulatedPaymentMethod(payment.provider) || ["local_pos", "development", "gift_card"].includes(payment.provider)) ||
      verified.some(reference => !reference) || new Set(verified).size !== verified.length || paid.reduce((sum, payment) => sum + cash(payment.amount), 0n) !== cash(order.total) ||
      paid.some(payment => payment.refunds.some(refund => refund.status === "PENDING"))) return null;
    refunds = paid.flatMap(payment => payment.refunds).filter(refund => refund.status === "SUCCEEDED").reduce((sum, refund) => sum + cash(refund.amount), 0n);
  }
  const included = snapshot.gst?.includedTaxMinor;
  const includedTax = Number.isSafeInteger(included) && included! >= 0 ? BigInt(included!) : 0n;
  const basis = cash(order.subtotal) - cash(order.discount) - includedTax - refunds;
  if (basis <= 0n || refunds > cash(order.total)) return null;
  const eligibleDay = deadline.throughDate ? Date.parse(`${deadline.throughDate}T00:00:00+05:30`) + day : 0;
  return { basis, earnedAt: new Date(Math.max(delivered.getTime() + 7 * day, eligibleDay)) };
}
const share = (amount: bigint, rate: number) => (amount * BigInt(rate) + 5_000n) / 10_000n;
function affiliateConfig(row: Prisma.CampaignPlanGetPayload<{ include: typeof configInclude }> | null) {
  const parsed = campaignSpecSchema.safeParse(row?.spec);
  if (!row || !parsed.success || parsed.data.kind !== "AFFILIATE" || !parsed.data.partner) throw missing();
  return { ...row, name: parsed.data.name, partner: parsed.data.partner };
}
async function findConfig(db: Db, id: string) {
  return affiliateConfig(await db.campaignPlan.findUnique({ where: { id }, include: configInclude }));
}
function presentPolicy(row: Awaited<ReturnType<typeof findConfig>>) {
  return { id: row.id, name: row.name, partner: row.partner, revision: row.affiliatePolicy?.revision ?? 0, enabled: row.affiliatePolicy?.enabled ?? false,
    rateBps: row.affiliatePolicy?.rateBps ?? 500, earnedFrom: row.affiliatePolicy?.earnedFrom.toISOString().slice(0, 10) ?? indiaCalendarDate(new Date()) };
}
const campaignScope = (campaignId: string) => ({ addressSnapshot: { path: "$.campaign.id", equals: campaignId } } as const);
export async function listAffiliatePolicies(db: Db) {
  const records = await db.campaignPlan.findMany({ where: { spec: { path: "$.kind", equals: "AFFILIATE" } }, include: configInclude, orderBy: { updatedAt: "desc" }, take: 100 });
  return records.map(row => presentPolicy(affiliateConfig(row)));
}
export function saveAffiliatePolicy(db: PrismaClient, id: string, actor: string, input: z.infer<typeof policySchema>) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`CampaignPlan\` WHERE id = ${id} FOR UPDATE`;
    const config = await findConfig(tx, id);
    const current = config.affiliatePolicy;
    if ((current?.revision ?? 0) !== input.revision) throw new AppError(409, "AFFILIATE_POLICY_CHANGED", "Reload this affiliate policy before saving.");
    if (input.earnedFrom < "2000-01-01" || input.earnedFrom > indiaCalendarDate(new Date()))
      throw new AppError(422, "AFFILIATE_POLICY_DATE", "Choose a valid effective date on or before today.");
    const data = { enabled: input.enabled, rateBps: input.rateBps, earnedFrom: new Date(`${input.earnedFrom}T00:00:00Z`), revision: input.revision + 1 };
    const policy = await tx.affiliatePolicy.upsert({ where: { campaignId: id }, create: { campaignId: id, ...data }, update: data });
    await tx.auditLog.create({ data: { userId: actor, resource: "campaign", resourceId: id, action: "affiliate.commission_policy_saved", after: { ...input, revision: data.revision } } });
    return presentPolicy({ ...config, affiliatePolicy: policy });
  }, { isolationLevel: "ReadCommitted" });
}
export function accrueAffiliateCommission(db: PrismaClient, id: string, actor: string, now = new Date()) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`CampaignPlan\` WHERE id = ${id} FOR UPDATE`;
    const config = await findConfig(tx, id);
    const policy = config.affiliatePolicy;
    if (!policy?.enabled) throw new AppError(409, "AFFILIATE_POLICY_DISABLED", "Enable commission for this campaign before accruing orders.");
    const orders = await tx.order.findMany({ where: { ...campaignScope(id), createdAt: { gte: policy.earnedFrom },
      OR: [{ affiliateCommission: { is: null } }, { affiliateCommission: { payoutId: null } }],
      status: { in: [...eligibleStates] } }, select: orderSelection, orderBy: { createdAt: "desc" }, take: 1001 });
    if (orders.length > 1000) throw new AppError(422, "AFFILIATE_ACCRUAL_LIMIT", "Resolve this campaign in smaller periods by advancing its commission start date.");
    const existing = new Map((await tx.affiliateCommission.findMany({ where: { campaignId: id, payoutId: null }, select: { orderId: true, amountMinor: true, rateBps: true, partner: true } })).map(row => [row.orderId, row]));
    const entries = orders.flatMap(order => {
      const prior = existing.get(order.id);
      if (prior && prior.partner !== config.partner) return [];
      const evidence = evidenceFor(order, id, config.partner, policy.earnedFrom, now);
      if (!evidence) return [];
      const rateBps = prior?.rateBps ?? policy.rateBps;
      const amountMinor = share(evidence.basis, rateBps);
      return amountMinor > 0n ? [{ orderId: order.id, campaignId: id, partner: config.partner, rateBps,
        basisMinor: evidence.basis, amountMinor, earnedAt: evidence.earnedAt }] : [];
    });
    const added = entries.filter(entry => !existing.has(entry.orderId));
    const changed = entries.filter(entry => {
      const prior = existing.get(entry.orderId);
      return prior && prior.amountMinor !== entry.amountMinor;
    });
    const refreshed = new Set(entries.map(entry => entry.orderId));
    const zeroes = orders.filter(order => existing.has(order.id) && !refreshed.has(order.id)).map(order => order.id);
    await tx.affiliateCommission.createMany({ data: added, skipDuplicates: true });
    for (const entry of changed) await tx.affiliateCommission.update({ where: { orderId: entry.orderId }, data: { basisMinor: entry.basisMinor, amountMinor: entry.amountMinor } });
    await tx.affiliateCommission.updateMany({ where: { orderId: { in: zeroes }, payoutId: null }, data: { basisMinor: 0, amountMinor: 0 } });
    await tx.auditLog.create({ data: { userId: actor, resource: "campaign", resourceId: id, action: "affiliate.commissions_accrued", after: { count: added.length, adjusted: changed.length + zeroes.length, revision: policy.revision } } });
    return { accrued: added.length, adjusted: changed.length + zeroes.length };
  }, { isolationLevel: "ReadCommitted", timeout: 15_000 });
}
export async function affiliateLedger(db: Db, id: string) {
  const config = await findConfig(db, id);
  const [commissions, payouts] = await Promise.all([
    db.affiliateCommission.findMany({ where: { campaignId: id }, orderBy: [{ payoutId: "asc" }, { earnedAt: "desc" }], take: 150,
      include: { order: { select: { number: true } } } }),
    db.affiliatePayout.findMany({ where: { campaignId: id }, orderBy: { createdAt: "desc" }, take: 30,
      include: { transaction: { select: { reference: true, bookedDate: true } }, _count: { select: { commissions: true } } } }),
  ]);
  return { config: presentPolicy(config), commissions: commissions.map(row => ({ orderId: row.orderId, number: row.order.number,
    partner: row.partner, basisMinor: row.basisMinor.toString(), amountMinor: row.amountMinor.toString(), earnedAt: row.earnedAt.toISOString().slice(0, 10), paid: Boolean(row.payoutId) })),
    payouts: payouts.map(row => ({ id: row.id, amountMinor: row.amountMinor.toString(), reference: row.transaction.reference, bookedDate: row.transaction.bookedDate.toISOString().slice(0, 10), orders: row._count.commissions })) };
}
export function recordAffiliatePayout(db: PrismaClient, campaignId: string, actor: string, input: z.infer<typeof payoutInput>, now = new Date()) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`BankFeedTransaction\` WHERE reference = ${input.bankReference} FOR UPDATE`;
    const bank = await tx.bankFeedTransaction.findUnique({ where: { reference: input.bankReference }, include: { match: true, manualReceipt: true,
      affiliatePayout: { include: { commissions: { select: { orderId: true } } } } } });
    if (!bank || input.bankReference !== bank.reference || bank.currency !== "INR" || bank.amountMinor >= 0n ||
      bank.bookedDate.toISOString().slice(0, 10) > indiaCalendarDate(now))
      throw new AppError(422, "AFFILIATE_BANK_DEBIT_REQUIRED", "Use the exact reference for an imported INR bank debit.");
    const prior = bank.affiliatePayout;
    if (prior?.campaignId === campaignId && prior.commissions.length === input.orders.length && prior.commissions.every(item => input.orders.includes(item.orderId)))
      return { id: prior.id, amountMinor: prior.amountMinor.toString(), replayed: true };
    if (bank.match || bank.manualReceipt || prior) throw new AppError(409, "AFFILIATE_BANK_MOVEMENT_USED", "This bank transaction is already allocated.");
    await tx.$queryRaw`SELECT id FROM \`CampaignPlan\` WHERE id = ${campaignId} FOR UPDATE`;
    await findConfig(tx, campaignId);
    const ids = input.orders.sort();
    await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
    const entries = await tx.affiliateCommission.findMany({ where: { orderId: { in: ids }, campaignId, payoutId: null }, include: { order: { select: orderSelection } } });
    if (entries.length !== ids.length || new Set(entries.map(row => row.partner)).size !== 1)
      throw new AppError(409, "AFFILIATE_ORDERS_CHANGED", "Choose unpaid earnings for one campaign partner.");
    let sum = 0n;
    for (const entry of entries) {
      const verified = evidenceFor(entry.order, campaignId, entry.partner, new Date(0), now);
      if (!verified || bank.bookedDate.toISOString().slice(0, 10) < indiaCalendarDate(verified.earnedAt))
        throw new AppError(409, "AFFILIATE_EVIDENCE_CHANGED", `Verify the current order and payout dates for ${entry.order.number}.`);
      const earned = share(verified.basis, entry.rateBps);
      if (earned <= 0n) throw new AppError(409, "AFFILIATE_EVIDENCE_CHANGED", "A commission no longer has payable earnings.");
      if (entry.amountMinor !== earned || entry.basisMinor !== verified.basis)
        throw new AppError(409, "AFFILIATE_EVIDENCE_CHANGED", `The earnings for ${entry.order.number} changed. Refresh the commission ledger before paying.`);
      sum += earned;
    }
    if (bank.amountMinor !== -sum) throw new AppError(422, "AFFILIATE_PAYOUT_AMOUNT", "The bank debit must exactly equal the selected commissions.");
    const payout = await tx.affiliatePayout.create({ data: { transactionId: bank.id, campaignId, amountMinor: sum } });
    const updated = await tx.affiliateCommission.updateMany({ where: { orderId: { in: ids }, payoutId: null }, data: { payoutId: payout.id } });
    if (updated.count !== ids.length) throw new AppError(409, "AFFILIATE_ORDERS_CHANGED", "The chosen earnings changed. Reload the ledger.");
    await tx.auditLog.create({ data: { userId: actor, resource: "affiliate_payout", resourceId: payout.id, action: "affiliate.payout_recorded", after: { campaignId, bankId: bank.id, orderIds: ids, amountMinor: sum.toString() } } });
    return { id: payout.id, amountMinor: sum.toString(), replayed: false };
  }, { isolationLevel: "ReadCommitted", timeout: 15_000 });
}

type RouteSettings = { db?: PrismaClient; environment: string; databaseUrl: string; auth: express.RequestHandler; limiter: (limit: number, duration: number) => express.RequestHandler };
export function registerAffiliatePayoutRoutes(app: express.Express, { db, environment, databaseUrl, auth, limiter }: RouteSettings) {
  const local: express.RequestHandler = (request, response, next) => {
    response.set("Cache-Control", "private, no-store");
    if (!db || !localCheckoutRequest(environment, databaseUrl, request)) throw missing();
    next();
  };
  const marketing = authorize("marketing:update");
  const out = (response: express.Response, data: unknown) => response.json({ success: true, data });
  const id = (request: express.Request) => campaignParam.parse(request.params).id;
  app.get(prefix, local, auth, marketing, limiter(40, 60_000), async (_req, response) => out(response, await listAffiliatePolicies(db!)));
  app.get(`${prefix}/:id`, local, auth, marketing, limiter(40, 60_000), validate(campaignParam, "params"), async (request, response) => out(response, await affiliateLedger(db!, id(request))));
  app.put(`${prefix}/:id/policy`, local, auth, marketing, limiter(15, 60_000), validate(campaignParam, "params"), validate(policySchema), async (request, response) => out(response, await saveAffiliatePolicy(db!, id(request), request.principal!.sub, request.body)));
  app.post(`${prefix}/:id/accrue`, local, auth, marketing, limiter(10, 60_000), validate(campaignParam, "params"), async (request, response) => out(response, await accrueAffiliateCommission(db!, id(request), request.principal!.sub)));
  app.post(`${prefix}/:id/payout`, local, auth, authorize("marketing:update", "payments:read", "settlements:update"), limiter(10, 60_000), validate(campaignParam, "params"), validate(payoutInput), async (request, response) => out(response, await recordAffiliatePayout(db!, id(request), request.principal!.sub, request.body)));
}
