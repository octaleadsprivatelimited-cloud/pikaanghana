import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { bankMatchReason, listBankPayouts, matchBankPayouts } from "../src/bank-payout-feed.js";
import { loadConfig } from "../src/config.js";
import { createLocalSettlementSync, localSettlementActivityKey, localSettlementFeedOptions, localSettlementStatusKey } from "../src/local-settlement-sync.js";
import { getPaymentSettlement, reconcilePaymentSettlement } from "../src/payment-settlements.js";
import { PrismaPersistence } from "../src/persistence.js";

const payoutDate = "2025-01-03";
const bookedDate = "2025-01-06";
const bankAmount = 9500;

it("enables automatic fixture processing only for a loopback development database", () => {
  const local = { NODE_ENV: "development" as const, DATABASE_URL: "mysql://localhost/db", LOCAL_SETTLEMENT_INBOX: ".data/settlement-feeds" };
  expect(localSettlementFeedOptions(local)).toMatchObject({ intervalMs: 30_000 });
  expect(localSettlementFeedOptions({ ...local, DATABASE_URL: "mysql://localhost@db.example.test/db" })).toBeNull();
  expect(localSettlementFeedOptions({ ...local, DATABASE_URL: "mysql://[::1]/db" })).toBeTruthy();
  expect(localSettlementFeedOptions({ ...local, NODE_ENV: "production" })).toBeNull();
  expect(localSettlementFeedOptions({ ...local, LOCAL_SETTLEMENT_INBOX: undefined })).toBeNull();
});

it("requires an exact bank reference, signed paise and an inclusive three-day booking window", () => {
  const payout = { reference: "Payout-A", feedBankReference: "Bank-A", payoutDate: new Date(payoutDate), bankMinor: -155n };
  const bank = { reference: "Bank-A", bookedDate: new Date(bookedDate), amountMinor: -155n, currency: "INR" };
  expect(bankMatchReason(bank, payout)).toBe("MATCHED");
  for (const ref of ["bank-a", "Payout-A"]) expect(bankMatchReason({ ...bank, reference: ref }, payout)).toBe("REFERENCE_MISMATCH");
  expect(bankMatchReason({ ...bank, amountMinor: 155n }, payout)).toBe("AMOUNT_MISMATCH");
  for (const date of ["2025-01-02", "2025-01-07"]) expect(bankMatchReason({ ...bank, bookedDate: new Date(date) }, payout)).toBe("DATE_MISMATCH");
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("automatically imports fixtures, matches late payouts and preserves evidence across retries", async () => {
  const folder = await mkdtemp(join(tmpdir(), "pikaanghana-local-feeds-"));
  const backend = new PrismaPersistence();
  const { db } = backend;
  const tag = `bank-${randomUUID()}`;
  const actorId = randomUUID();
  const orderId = randomUUID();
  const statusKeys = [localSettlementStatusKey, localSettlementActivityKey];
  const previousStatuses = await db.setting.findMany({ where: { key: { in: statusKeys } } });
  const bank = (key: string) => ({ reference: `${tag}-${key}`, bookedDate, currency: "INR", amountMinor: bankAmount });
  const statement = (key: string, reference = key) => ({ provider: "cashfree", reference: `${tag}-payout-${key}`, payoutDate, bankMinor: bankAmount,
    bankReference: bank(reference).reference, feeMinor: 500, entries: [{ kind: "CAPTURE", reference: `${tag}-capture`, amountMinor: 10000 }],
  });
  const cod = (key: string, reference = key) => ({ version: 1, currency: "INR", courier: "Synthetic courier", reference: `${tag}-cod-${key}`,
    remittedDate: payoutDate, bankReference: bank(reference).reference, receivedMinor: bankAmount, entries: [{ awb: `${tag}-awb`, collectedMinor: 10000, feeMinor: 500 }],
  });
  const write = async (kind: "bank" | "gateway" | "cod", name: string, value: object) => writeFile(join(folder, kind, `${name}.json`), JSON.stringify(value));
  const run = createLocalSettlementSync(db, loadConfig({ ...process.env, NODE_ENV: "development", LOCAL_SETTLEMENT_INBOX: folder, LOCAL_SETTLEMENT_POLL_SECONDS: "5" }));
  let stop: (() => Promise<void>) | undefined;
  try {
    await mkdir(join(folder, "gateway"));
    await mkdir(join(folder, "bank"));
    await mkdir(join(folder, "cod"));
    await db.user.create({ data: { id: actorId, name: "Local bank fixture", email: `${tag}@example.test` } });
    await db.order.create({ data: { id: orderId, number: tag, currency: "INR", subtotal: 100, shipping: 0, tax: 0, total: 100, status: "PAID", addressSnapshot: {}, idempotencyKey: tag } });
    await db.payment.create({ data: { orderId, provider: "cashfree", status: "CAPTURED", currency: "INR", amount: 100, gatewayTransactionId: `${tag}-capture`,
      externalId: `${tag}-provider-order`, idempotencyKey: tag, verifiedAt: new Date("2025-01-02"), createdAt: new Date("2025-01-02"),
    } });
    await write("bank", "01-first", { version: 1, transactions: [bank("late")] });
    stop = run.start();
    await expect.poll(async () => {
      const result = await db.bankFeedTransaction.findUnique({ where: { reference: bank("late").reference } });
      return result?.reference;
    }, { timeout: 5000 }).toBe(bank("late").reference);
    await stop();
    stop = undefined;

    await write("gateway", "01-payouts", { version: 1, statements: [statement("late"), statement("wrong-total"), statement("wrong-date"), statement("ambiguous-a", "ambiguous"), statement("ambiguous-b", "ambiguous"), statement("wait"), statement("cross-kind")] });
    await write("cod", "01-exact", cod("cod-exact"));
    await write("cod", "02-collision", cod("cross-kind"));
    await write("bank", "02-review", { version: 1, transactions: [{ ...bank("wrong-total"), amountMinor: bankAmount + 1 }, { ...bank("wrong-date"), bookedDate: "2025-01-07" }, bank("ambiguous"), bank("cross-kind"), bank("cod-exact")] });
    await write("bank", "03-invalid", { version: 1, transactions: [{ ...bank("invalid"), amountMinor: 12.5 }] });
    const nextSync = run.sync();
    expect(run.sync()).toBe(nextSync);
    await expect(nextSync).resolves.toMatchObject({ gateway: { imported: 7, failed: 0 }, cod: { imported: 2, failed: 0 },
      bank: { imported: 5, rejected: 1, matched: 2, matchedGateway: 1, matchedCod: 1, failed: 0 },
    });
    const bankRows = (await listBankPayouts(db, { page: 1 })).items.filter(row => row.reference.startsWith(tag));
    expect(Object.fromEntries(bankRows.map(row => [row.reference, row.reason]))).toMatchObject({
      [bank("late").reference]: "MATCHED", [bank("wrong-total").reference]: "AMOUNT_MISMATCH",
      [bank("wrong-date").reference]: "DATE_MISMATCH", [bank("ambiguous").reference]: "AMBIGUOUS_REFERENCE",
      [bank("cross-kind").reference]: "AMBIGUOUS_REFERENCE", [bank("cod-exact").reference]: "MATCHED",
    });
    expect(bankRows.find(row => row.reference === bank("cod-exact").reference)).toMatchObject({ remittance: { reference: cod("cod-exact").reference } });
    expect(await readdir(join(folder, "bank", "rejected"))).toHaveLength(1);

    const payouts = await db.paymentSettlement.findMany({ where: { reference: { startsWith: tag } } });
    const late = payouts.find(row => row.reference === statement("late").reference)!;
    const waiting = payouts.find(row => row.reference === statement("wait").reference)!;
    const matchedCod = await db.codRemittance.findFirstOrThrow({ where: { reference: cod("cod-exact").reference }, include: { bankMatch: true } });
    expect(matchedCod.bankMatch).toMatchObject({ codRemittanceId: matchedCod.id, settlementId: null });
    expect(matchedCod.reconciledAt).toBeNull();
    expect(await db.auditLog.count({ where: { resourceId: matchedCod.id, action: "cod_remittance.bank_feed_matched" } })).toBe(1);
    await expect(matchBankPayouts(db)).resolves.toEqual({ matched: 0, matchedGateway: 0, matchedCod: 0 });
    await expect(reconcilePaymentSettlement(db, waiting.id, 0, actorId)).rejects.toMatchObject({ code: "SETTLEMENT_BANK_MATCH_REQUIRED" });
    expect(await getPaymentSettlement(db, late.id)).toMatchObject({ canReconcile: true, status: "REVIEW", bankMatch: { reference: bank("late").reference, bookedDate } });
    await expect(reconcilePaymentSettlement(db, late.id, 0, actorId)).resolves.toMatchObject({ status: "RECONCILED" });

    await write("bank", "04-replay", { version: 1, transactions: [bank("late")] });
    await write("bank", "05-conflict", { version: 1, transactions: [{ ...bank("late"), amountMinor: 10 }] });
    await expect(run.sync()).resolves.toMatchObject({ bank: { imported: 0, replayed: 1, conflicts: 1, matched: 0 } });
    await expect(run.sync()).resolves.toMatchObject({ bank: { files: 0 } });
    expect(await run.status()).toMatchObject({ lastRun: { bank: { files: 0 } }, lastActivity: { bank: { replayed: 1, conflicts: 1 } } });
    expect(await db.bankFeedTransaction.findUnique({ where: { reference: bank("late").reference } })).toMatchObject({ amountMinor: BigInt(bankAmount) });
    expect(await db.auditLog.count({ where: { resourceId: late.id, action: "payment_settlement.bank_feed_matched" } })).toBe(1);
    expect(await db.payment.findUnique({ where: { idempotencyKey: tag }, select: { status: true } })).toEqual({ status: "CAPTURED" });
  } finally {
    await stop?.();
    const payouts = await db.paymentSettlement.findMany({ where: { reference: { startsWith: tag } }, select: { id: true } });
    const remittances = await db.codRemittance.findMany({ where: { reference: { startsWith: tag } }, select: { id: true } });
    await db.auditLog.deleteMany({ where: { resourceId: { in: [...payouts, ...remittances].map(row => row.id) } } });
    await db.bankPayoutMatch.deleteMany({ where: { OR: [{ settlementId: { in: payouts.map(payout => payout.id) } }, { codRemittanceId: { in: remittances.map(row => row.id) } }] } });
    await db.codRemittance.deleteMany({ where: { reference: { startsWith: tag } } });
    await db.paymentSettlement.deleteMany({ where: { reference: { startsWith: tag } } });
    await db.bankFeedTransaction.deleteMany({ where: { reference: { startsWith: tag } } });
    await db.payment.deleteMany({ where: { orderId } });
    await db.order.deleteMany({ where: { id: orderId } });
    await db.user.deleteMany({ where: { id: actorId } });
    await db.setting.deleteMany({ where: { key: { in: statusKeys } } });
    for (const previous of previousStatuses) await db.setting.create({ data: { key: previous.key, value: previous.value as NonNullable<typeof previous.value> } });
    await backend.disconnect();
    await rm(folder, { recursive: true, force: true });
  }
});
