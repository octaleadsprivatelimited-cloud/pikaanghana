import crypto from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { reimbursementRecords, manualReimbursementSource } from "./manual-reimbursements.js";
import { deliveryHistorySources } from "./return-deadline.js";
import { capturedPaymentReference, moneyMinor } from "./store-performance.js";
import { localMemberMinimum } from "./local-membership.js";

const configKey = "program:customer-rewards";
const defaultPolicy = { enabled: false, spendPerPointMinor: 10000, pointValueMinor: 100, referralPoints: 25, matureDays: 30, minimumRedemption: 10 };
export const rewardsPolicy = z.object({
  enabled: z.boolean(), spendPerPointMinor: z.number().int().min(100).max(1000000), pointValueMinor: z.number().int().min(1).max(10000),
  referralPoints: z.number().int().min(0).max(10000), matureDays: z.number().int().min(1).max(365), minimumRedemption: z.number().int().min(1).max(10000),
}).strict().refine(policy => policy.pointValueMinor * 5 <= policy.spendPerPointMinor, "Point value may be at most 20% of the spending needed to earn it.");
export const rewardConfig = z.object({ revision: z.number().int().min(0), policy: rewardsPolicy }).strict();
export const referralInput = z.object({ code: z.string().trim().toUpperCase().regex(/^PK[0-9A-F]{20}$/) }).strict();
export const redeemInput = z.object({ points: z.number().int().min(1).max(10000), requestKey: z.string().uuid() }).strict();
type Tx = Prisma.TransactionClient;
const day = 86_400_000;
const freshCode = () => "PK" + crypto.randomBytes(10).toString("hex").toUpperCase();
const moneyStatuses = ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"] as const;
const consumeGiftOutsideProgram = ["gift_card"] as const;
const orderSelect = {
  id: true, userId: true, total: true, shipping: true, currency: true, status: true, createdAt: true, addressSnapshot: true,
  history: { where: { OR: [{ toStatus: "DELIVERED" as const, fromStatus: { in: [...deliveryHistorySources] } }, { source: manualReimbursementSource }] }, orderBy: { createdAt: "asc" as const }, select: { createdAt: true, source: true, toStatus: true, metadata: true } },
  payments: { where: { status: { in: [...moneyStatuses] } }, select: { amount: true, currency: true, provider: true, externalId: true, gatewayTransactionId: true, verifiedAt: true,
    refunds: { where: { status: "SUCCEEDED" }, select: { amount: true } } } },

} satisfies Prisma.OrderSelect;
type RewardOrder = Prisma.OrderGetPayload<{ select: typeof orderSelect }>;

export async function readRewardsPolicy(db: Tx) {
  const row = await db.setting.findUnique({ where: { key: configKey }, select: { value: true } });
  const parsed = rewardConfig.safeParse(row?.value);
  return parsed.success ? parsed.data : { revision: 0, policy: defaultPolicy };
}
export async function saveRewardsPolicy(db: PrismaClient, actor: string, input: z.infer<typeof rewardConfig>) {
  return db.$transaction(async tx => {
    await tx.$executeRaw`INSERT INTO \`Setting\` (\`key\`,value,encrypted,updatedAt) VALUES (${configKey},'{}',false,NOW(3)) ON DUPLICATE KEY UPDATE \`key\` = \`key\``;
    await tx.$queryRaw`SELECT \`key\` FROM \`Setting\` WHERE \`key\` = ${configKey} FOR UPDATE`;
    const current = await readRewardsPolicy(tx);
    if (current.revision !== input.revision) throw new AppError(409, "REWARDS_CHANGED", "Reload the current program before saving.");
    const value = { ...input, revision: current.revision + 1 };
    await tx.setting.update({ where: { key: configKey }, data: { value } });
    await tx.auditLog.create({ data: { userId: actor, resource: "setting", resourceId: configKey, action: "rewards.policy_saved", before: current, after: value } });
    return value;
  });
}
async function lockCustomer(tx: Tx, userId: string) {
  await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${userId} FOR UPDATE`;
  if (!await tx.user.findFirst({ where: { id: userId, role: "CUSTOMER", disabledAt: null, verifiedAt: { not: null } }, select: { id: true } }))
    throw new AppError(403, "REWARDS_VERIFIED_ACCOUNT_REQUIRED", "A verified customer account is required.");
}
export async function enrollRewards(db: PrismaClient, userId: string) {
  return db.$transaction(async tx => {
    await lockCustomer(tx, userId);
    if (!(await readRewardsPolicy(tx)).policy.enabled) throw new AppError(409, "REWARDS_DISABLED", "The rewards program is closed.");
    const existing = await tx.rewardMember.findUnique({ where: { userId } });
    if (existing) return { code: existing.code };
    const member = await tx.rewardMember.create({ data: { userId, code: freshCode() } });
    return { code: member.code };
  }, { isolationLevel: "ReadCommitted" });
}
export async function claimReferral(db: PrismaClient, userId: string, code: string) {
  return db.$transaction(async tx => {
    await lockCustomer(tx, userId);
    if (!(await readRewardsPolicy(tx)).policy.enabled) throw new AppError(409, "REWARDS_DISABLED", "The rewards program is closed.");
    const target = await tx.rewardMember.findFirst({ where: { code, user: { role: "CUSTOMER", disabledAt: null, verifiedAt: { not: null } } } });
    if (!target || target.userId === userId) throw new AppError(422, "REFERRAL_UNAVAILABLE", "This referral code is unavailable.");
    const existing = await tx.referralClaim.findUnique({ where: { userId } });
    if (existing?.referrerId === target.userId) return { claimed: true };
    if (existing || await tx.order.count({ where: { userId } })) throw new AppError(409, "REFERRAL_ALREADY_ASSIGNED", "A referral code can only be applied before your first order.");
    await tx.rewardMember.upsert({ where: { userId }, update: {}, create: { userId, code: freshCode() } });
    await tx.referralClaim.create({ data: { userId, referrerId: target.userId } });
    return { claimed: true };
  }, { isolationLevel: "ReadCommitted" });
}
function deliveredMerchandise(order: RewardOrder) {
  const snapshot = order.addressSnapshot as Record<string, unknown>;
  if (order.currency !== "INR" || !snapshot || snapshot.redacted || ["CANCELLED", "FAILED", "REFUNDED"].includes(order.status) ||
      consumeGiftOutsideProgram.some(provider => provider === snapshot.paymentMethod)) return 0;
  const total = Number(moneyMinor(order.total)), shipping = Number(moneyMinor(order.shipping));
  let returned = 0;
  if (snapshot.paymentMethod === "cod") {
    returned = reimbursementRecords(order.history).reduce((sum, entry) => sum + Math.round(entry.amount * 100), 0);
  } else {
    const captures = order.payments.filter(payment => payment.currency === "INR" && !consumeGiftOutsideProgram.some(provider => provider === payment.provider));
    const references = captures.map(payment => capturedPaymentReference(order.id, payment));
    if (references.some(reference => !reference) || new Set(references).size !== references.length ||
        captures.reduce((sum, payment) => sum + Number(moneyMinor(payment.amount)), 0) !== total) return 0;
    returned = captures.flatMap(payment => payment.refunds).reduce((sum, refund) => sum + Number(moneyMinor(refund.amount)), 0);
  }
  return Math.max(0, total - shipping - returned);
}
export async function refreshRewards(db: PrismaClient, userId: string, now = new Date()) {
  return db.$transaction(async tx => {
    await lockCustomer(tx, userId);
    const [member, config, referrals] = await Promise.all([
      tx.rewardMember.findUnique({ where: { userId } }), readRewardsPolicy(tx),
      tx.referralClaim.findMany({ where: { referrerId: userId }, take: 100, orderBy: { createdAt: "desc" } }),
    ]);
    if (!member || !config.policy.enabled) return { enrolled: Boolean(member), recorded: 0 };
    let recorded = 0;
    const policy = config.policy;
    const candidates = await tx.order.findMany({ where: { userId, createdAt: { gte: member.createdAt }, history: { some: { toStatus: "DELIVERED", fromStatus: { in: [...deliveryHistorySources] }, createdAt: { lte: new Date(now.getTime() - policy.matureDays * day) } } },
      rewardCredits: { none: { kind: "PURCHASE" } } }, select: orderSelect, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 100 });
    const qualifying = (order: RewardOrder) => {
      const snapshot = order.addressSnapshot as Record<string, unknown> | null;
      const maturity = Math.max(policy.matureDays, typeof snapshot?.returnRequestWindowDays === "number" ? snapshot.returnRequestWindowDays : 0);
      return (order.history.find(event => event.toStatus === "DELIVERED")?.createdAt.getTime() ?? Infinity) + maturity * day <= now.getTime() && deliveredMerchandise(order) > 0;
    };
    for (const order of candidates.filter(qualifying)) {
      const points = Math.min(10_000, Math.floor(deliveredMerchandise(order) / policy.spendPerPointMinor));
      const saved = await tx.rewardCredit.createMany({ data: { orderId: order.id, userId, kind: "PURCHASE", points, unitMinor: policy.spendPerPointMinor }, skipDuplicates: true });
      recorded += saved.count;
    }
    for (const claim of referrals) {
      const first = await tx.order.findFirst({ where: { userId: claim.userId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: orderSelect });
      if (!first || first.createdAt < claim.createdAt || !qualifying(first) || !policy.referralPoints) continue;
      const saved = await tx.rewardCredit.createMany({ data: { orderId: first.id, userId, kind: "REFERRAL", points: policy.referralPoints, referralPoints: policy.referralPoints, unitMinor: policy.spendPerPointMinor }, skipDuplicates: true });
      recorded += saved.count;
    }
    return { enrolled: true, recorded };
  }, { isolationLevel: "ReadCommitted", timeout: 20000 });
}
async function balances(tx: Tx, userId: string) {
  const [credits, redeemed] = await Promise.all([
    tx.rewardCredit.findMany({ where: { userId }, select: { kind: true, points: true, unitMinor: true, order: { select: orderSelect } }, take: 10001 }),
    tx.rewardRedemption.aggregate({ where: { userId }, _sum: { points: true } }),
  ]);
  if (credits.length > 10000) throw new AppError(409, "REWARDS_REVIEW_REQUIRED", "Contact the store to review this rewards ledger.");
  let purchase = 0, referral = 0;
  for (const credit of credits) {
    const available = deliveredMerchandise(credit.order);
    if (credit.kind === "REFERRAL") referral += available > 0 ? credit.points : 0;
    else purchase += Math.min(credit.points, Math.floor(available / credit.unitMinor));
  }
  const spent = redeemed._sum.points || 0;
  return { purchase, referral, redeemed: spent, balance: purchase + referral - spent };
}
export async function accountRewards(db: PrismaClient, userId: string, useLocalMembership = false) {
  const [member, claim, config, sums, history] = await Promise.all([
    db.rewardMember.findUnique({ where: { userId }, select: { code: true, createdAt: true } }),
    db.referralClaim.findUnique({ where: { userId }, select: { createdAt: true } }), readRewardsPolicy(db), balances(db, userId),
    db.rewardRedemption.findMany({ where: { userId }, select: { id: true, points: true, valueMinor: true, createdAt: true, card: { select: { suffix: true } } }, orderBy: { createdAt: "desc" }, take: 20 }),
  ]);
  const minimum = useLocalMembership ? await localMemberMinimum(db, userId, config.policy.minimumRedemption) : config.policy.minimumRedemption;
  return { member, claimedAt: claim?.createdAt ?? null, ...sums, history, enabled: config.policy.enabled, valuePerPoint: config.policy.pointValueMinor, minimum };
}
export async function redeemRewards(db: PrismaClient, userId: string, input: z.infer<typeof redeemInput>, useLocalMembership = false) {
  return db.$transaction(async tx => {
    await lockCustomer(tx, userId);
    const previous = await tx.rewardRedemption.findUnique({ where: { userId_requestKey: { userId, requestKey: input.requestKey } }, select: { points: true, valueMinor: true, card: { select: { suffix: true } } } });
    if (previous) {
      if (previous.points !== input.points) throw new AppError(409, "REWARDS_REDEMPTION_CONFLICT", "This request was already used for a different number of points.");
      return previous;
    }
    const { policy } = await readRewardsPolicy(tx);
    const minimum = useLocalMembership ? await localMemberMinimum(tx, userId, policy.minimumRedemption) : policy.minimumRedemption;
    if (!policy.enabled || input.points < minimum) throw new AppError(422, "REWARDS_REDEMPTION_UNAVAILABLE", "Check the current minimum redemption and program status.");
    if ((await balances(tx, userId)).balance < input.points) throw new AppError(409, "REWARDS_BALANCE_LOW", "Your points balance is too low for this redemption.");
    const valueMinor = input.points * policy.pointValueMinor;
    const token = crypto.randomBytes(32).toString("hex");
    const card = await tx.storeGiftCard.create({ data: { userId, suffix: token.slice(-4).toUpperCase(), tokenHash: crypto.createHash("sha256").update(token).digest("hex"),
      amountMinor: valueMinor, balanceMinor: valueMinor, expiresAt: new Date(Date.now() + 365 * day) } });
    await tx.rewardRedemption.create({ data: { giftCardId: card.id, userId, requestKey: input.requestKey, points: input.points, valueMinor } });
    await tx.auditLog.create({ data: { userId, resource: "gift_card", resourceId: card.id, action: "rewards.redeemed", after: { points: input.points, valueMinor } } });
    return { points: input.points, valueMinor, card: { suffix: card.suffix } };
  }, { isolationLevel: "ReadCommitted" });
}
