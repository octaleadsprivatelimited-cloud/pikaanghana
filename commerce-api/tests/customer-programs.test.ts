import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { PrismaPersistence } from "../src/persistence.js";
import { accountRewards, claimReferral, enrollRewards, readRewardsPolicy, redeemRewards, refreshRewards, saveRewardsPolicy } from "../src/customer-rewards.js";
import { adminProductQuestions, askProductQuestion, decideProductQuestion, productQuestions, rankedCatalogSearches, recordCatalogSearch } from "../src/storefront-discovery-tools.js";
import { expenseInput, localFinanceCsv, readLocalFinanceSummary, recordOperatingExpense, voidOperatingExpense } from "../src/local-finance-summary.js";

describe.skipIf(process.env.RUN_DB_TESTS !== "1")("local customer programs and operating finance", () => {
  const persistence = new PrismaPersistence(), { db } = persistence;
  const buyer = randomUUID(), referring = randomUUID(), other = randomUUID(), actor = randomUUID(), product = randomUUID(), category = randomUUID();
  const order = randomUUID(), policyKey = "program:customer-rewards";
  const term = "search fixture " + product.slice(0, 5), email = (id: string) => `${id}@example.test`;
  let priorPolicy: Awaited<ReturnType<typeof db.setting.findUnique>>;
  beforeAll(async () => {
    priorPolicy = await db.setting.findUnique({ where: { key: policyKey } });
    await db.user.createMany({ data: [buyer, referring, other, actor].map(id => ({ id, email: email(id), name: "Local test account", verifiedAt: new Date() })) });
    await db.product.create({ data: { id: product, status: "ACTIVE", name: term, slug: product, description: "Synthetic storefront product.",
      category: { create: { id: category, slug: category, name: "Synthetic product questions" } } } });
  });
  afterAll(async () => {
    const owners = [buyer, referring, other, actor];
    const redeemed = await db.rewardRedemption.findMany({ where: { userId: { in: owners } }, select: { giftCardId: true } });
    await db.rewardRedemption.deleteMany({ where: { userId: { in: owners } } });
    await db.storeGiftCard.deleteMany({ where: { id: { in: redeemed.map(item => item.giftCardId) } } });
    await db.rewardCredit.deleteMany({ where: { orderId: order } });
    await db.refund.deleteMany({ where: { payment: { orderId: order } } });
    await db.payment.deleteMany({ where: { orderId: order } });
    await db.order.deleteMany({ where: { id: order } });
    await db.setting.deleteMany({ where: { key: { startsWith: `gst-credit:${order}:` } } });
    await db.auditLog.deleteMany({ where: { userId: { in: owners } } });
    await db.operatingExpense.deleteMany({ where: { reference: `LOCAL-${other.toUpperCase()}` } });
    await db.catalogSearchDay.deleteMany({ where: { term } });
    await db.product.deleteMany({ where: { id: product } });
    await db.category.deleteMany({ where: { id: category } });
    await db.user.deleteMany({ where: { id: { in: owners } } });
    if (priorPolicy) await db.$executeRaw`UPDATE \`Setting\` SET value = ${JSON.stringify(priorPolicy.value)}, encrypted = ${priorPolicy.encrypted}, updatedAt = ${priorPolicy.updatedAt} WHERE \`key\` = ${policyKey}`;
    else await db.setting.deleteMany({ where: { key: policyKey } });
    await persistence.disconnect();
  });

  it("records an anonymous aggregate of known catalog searches without keeping unlisted text", async () => {
    const now = new Date("2003-03-15T12:15:00Z"), visitor = randomUUID();
    expect(await recordCatalogSearch(db, "local-checklist-test-secret", { query: "someone@example.test", visitor }, now)).toBe(false);
    expect(await recordCatalogSearch(db, "local-checklist-test-secret", { query: "Unknown personal name", visitor }, now)).toBe(false);
    for (const id of [visitor, visitor, randomUUID(), randomUUID()]) expect(await recordCatalogSearch(db, "local-checklist-test-secret", { query: term, visitor: id }, now)).toBe(true);
    const rows = await db.catalogSearchDay.findMany({ where: { term } });
    expect(rows).toHaveLength(3);
    expect(rows[0]?.visitorHash).not.toBe(visitor);
    expect((await rankedCatalogSearches(db, now))[0]).toBe(term);
    expect((await rankedCatalogSearches(db, new Date("2003-04-16")))).not.toContain(term);
  });

  it("accepts questions once, publishes only approved text and rejects stale moderation", async () => {
    const input = { question: "Will this local fixture wash well?" };
    const first = await askProductQuestion(db, product, buyer, input);
    expect((await askProductQuestion(db, product, buyer, input)).id).toBe(first.id);
    expect((await productQuestions(db, product, 1)).rows).toEqual([]);
    expect((await adminProductQuestions(db, 1)).rows).toContainEqual(expect.objectContaining({ id: first.id, status: "PENDING" }));
    await decideProductQuestion(db, first.id, actor, { revision: 0, answer: "Wash on a cool cycle.", status: "PUBLISHED" });
    await expect(decideProductQuestion(db, first.id, actor, { revision: 0, answer: "", status: "REJECTED" })).rejects.toMatchObject({ code: "QUESTION_CHANGED" });
    const publicRow = (await productQuestions(db, product, 1)).rows[0];
    expect(publicRow).toMatchObject({ question: input.question, answer: "Wash on a cool cycle." });
    expect(publicRow).not.toHaveProperty("userId");
    await db.product.update({ where: { id: product }, data: { storefrontEnabled: false } });
    expect((await productQuestions(db, product, 1)).rows).toEqual([]);
    await db.product.update({ where: { id: product }, data: { storefrontEnabled: true } });
  });

  it("credits purchases and first-order referrals once and atomically converts points to a gift card", async () => {
    const current = await readRewardsPolicy(db);
    const policy = { enabled: true, spendPerPointMinor: 10000, pointValueMinor: 100, matureDays: 1, referralPoints: 5, minimumRedemption: 2 };
    await saveRewardsPolicy(db, actor, { revision: current.revision, policy });
    const host = await enrollRewards(db, referring);
    await expect(claimReferral(db, referring, host.code)).rejects.toMatchObject({ code: "REFERRAL_UNAVAILABLE" });
    await expect(claimReferral(db, buyer, host.code)).resolves.toEqual({ claimed: true });
    const time = new Date(Date.now() + 60_000);
    await db.order.create({ data: { id: order, number: `LOCAL-${order}`, userId: buyer, currency: "INR", status: "DELIVERED",
      subtotal: 1000, tax: 0, shipping: 50, total: 1050, idempotencyKey: order, addressSnapshot: { paymentMethod: "cod", returnRequestWindowDays: 1 }, createdAt: time,
      history: { create: { fromStatus: "SHIPPED", toStatus: "DELIVERED", source: "ADMIN", createdAt: time } },
    } });
    expect((await refreshRewards(db, buyer, time)).recorded).toBe(0);
    const after = new Date(time.getTime() + 172_800_000);
    expect((await Promise.all([refreshRewards(db, buyer, after), refreshRewards(db, buyer, after)])).map(value => value.recorded).sort()).toEqual([0,1]);
    await refreshRewards(db, referring, after);
    expect(await accountRewards(db, buyer)).toMatchObject({ purchase: 10, referral: 0, balance: 10 });
    expect(await accountRewards(db, referring)).toMatchObject({ referral: 5, balance: 5 });
    const redemption = { points: 4, requestKey: randomUUID() };
    const [first, replay] = await Promise.all([redeemRewards(db, buyer, redemption), redeemRewards(db, buyer, redemption)]);
    expect(first).toMatchObject({ points: 4, valueMinor: 400 });
    expect(replay).toEqual(first);
    expect(await db.storeGiftCard.count({ where: { userId: buyer } })).toBe(1);
    await expect(redeemRewards(db, buyer, { points: 7, requestKey: randomUUID() })).rejects.toMatchObject({ code: "REWARDS_BALANCE_LOW" });
    await db.order.update({ where: { id: order }, data: { status: "REFUNDED" } });
    expect(await accountRewards(db, buyer)).toMatchObject({ purchase: 0, balance: -4 });
    expect(await accountRewards(db, referring)).toMatchObject({ referral: 0, balance: 0 });
  });

  it("records expenses, reports invoice and confirmed refunds on the correct dates, and reverses corrections once", async () => {
    const date = "2002-02-05", reference = `LOCAL-${other.toUpperCase()}`;
    const fixture = new Date(date + "T12:00:00.000Z");
    await db.order.update({ where: { id: order }, data: { status: "REFUNDED", createdAt: fixture, addressSnapshot: { paymentMethod: "card",
      invoiceIdentity: { number: "FIXTURE-GST", issuedAt: fixture.toISOString() }, gst: { cgst: 1250, sgst: 1250, utgst: 0, igst: 0 } } } });
    await db.payment.create({ data: { orderId: order, idempotencyKey: order, externalId: order, gatewayTransactionId: order,
      amount: 1050, currency: "INR", provider: "cashfree", status: "REFUNDED", verifiedAt: fixture,
      refunds: { create: { idempotencyKey: order, amount: 1050, status: "SUCCEEDED", createdAt: new Date("2002-02-04"), completedAt: fixture } },
    } });
    await db.setting.create({ data: { key: `gst-credit:${order}:${randomUUID()}`, value: { cgst: 500, sgst: 500, utgst: 0, igst: 0, issuedAt: fixture.toISOString() } } });
    const input = expenseInput.parse({ date, category: "SOFTWARE", amountMinor: 12500, description: "Synthetic subscription invoice", reference });
    const recorded = await recordOperatingExpense(db, actor, input);
    expect(await recordOperatingExpense(db, actor, input)).toEqual(recorded);
    await expect(recordOperatingExpense(db, actor, { ...input, amountMinor: 1 })).rejects.toMatchObject({ code: "EXPENSE_REFERENCE_EXISTS" });
    const result = await readLocalFinanceSummary(db, { from: date, to: date });
    expect(result).toMatchObject({ operatingMinor: "12500", refundsMinor: "105000", invoiceCount: 1, creditNoteCount: 1,
      taxes: { cgst: { invoiced: "1250", credit: "500", liability: "750" } } });
    expect(localFinanceCsv(result)).toContain("CGST liability movement,750");
    await voidOperatingExpense(db, actor, recorded.id, { revision: 0, reason: "Mistyped synthetic receipt." });
    await expect(voidOperatingExpense(db, actor, recorded.id, { revision: 0, reason: "Another attempt" })).rejects.toMatchObject({ code: "EXPENSE_CHANGED" });
    expect((await readLocalFinanceSummary(db, { from: date, to: date })).operatingMinor).toBe("0");
  });
});
