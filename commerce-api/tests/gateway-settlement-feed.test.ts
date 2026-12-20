import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { loadGatewaySettlementFeed, runGatewaySettlementFeed } from "../src/gateway-settlement-feed.js";
import { createPaymentSettlement, editPaymentSettlement, getPaymentSettlement, importGatewayPaymentSettlement, reconcilePaymentSettlement } from "../src/payment-settlements.js";
import { PrismaPersistence } from "../src/persistence.js";

const fixture = await readFile(new URL("./fixtures/gateway-settlement-feed.json", import.meta.url), "utf8");

it("validates only local normalized gateway payouts in whole paise and rejects duplicates in the file", () => {
  const entries = loadGatewaySettlementFeed(fixture)!;
  expect(entries).toHaveLength(2);
  expect(entries.map(entry => entry.provider)).toEqual(["cashfree", "razorpay"]);
  expect(entries[0]?.bankReference).toBe("LOCAL-BANK-CREDIT-0001");
  expect(entries[1]?.bankReference).toBeUndefined();
  expect(loadGatewaySettlementFeed("not JSON")).toBeNull();
  expect(loadGatewaySettlementFeed(JSON.stringify({ version: 2, statements: entries }))).toBeNull();
  expect(loadGatewaySettlementFeed(JSON.stringify({ version: 1, statements: [entries[0], { ...entries[0], reference: entries[0]!.reference.toLowerCase() }] }))).toBeNull();
  expect(loadGatewaySettlementFeed(JSON.stringify({ version: 1, statements: [{ ...entries[0], bankMinor: 1.5 }] }))).toBeNull();
  expect(loadGatewaySettlementFeed(JSON.stringify({ version: 1, statements: [{ ...entries[0], contact: { email: "buyer@example.test" } }] }))).toBeNull();
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("imports immutable gateway payout evidence once and leaves unmatched captures for review", async () => {
  const persistence = new PrismaPersistence();
  const prefix = `LocalGatewayFeed-${randomUUID()}`;
  const run = await mkdtemp(join(tmpdir(), "pikaanghana-gateway-inbox-"));
  const actorId = randomUUID();
  const fixtureStatement = loadGatewaySettlementFeed(fixture)![0]!;
  const statement = { ...fixtureStatement, reference: `${prefix}-payout`, bankReference: `${prefix}-bank`,
    entries: fixtureStatement.entries.map(entry => ({ ...entry, reference: `${prefix}-${entry.kind}` })) };
  const otherProvider = { ...statement, provider: "razorpay" as const, reference: `${prefix}-razorpay` };
  const manual = { ...statement, reference: `${prefix}-manual` };
  const readerPath = join(run, "01.json");
  try {
    await writeFile(readerPath, JSON.stringify({ version: 1, statements: [otherProvider] }));
    await writeFile(join(run, "02.json"), JSON.stringify({ version: 1, statements: [{ ...otherProvider, amountMinor: 50 }] }));
    const summary = await runGatewaySettlementFeed(persistence.db, run);
    expect(summary).toMatchObject({ files: 2, imported: 1, replayed: 0, conflicts: 0, failed: 0, rejected: 1 });
    expect(await readdir(join(run, "processed"))).toHaveLength(1);
    expect(await readdir(join(run, "rejected"))).toHaveLength(1);
    await writeFile(readerPath, JSON.stringify({ version: 1, statements: [otherProvider] }));
    expect(await runGatewaySettlementFeed(persistence.db, run)).toMatchObject({ imported: 0, replayed: 1, conflicts: 0 });
    const results = await Promise.all([
      importGatewayPaymentSettlement(persistence.db, statement),
      importGatewayPaymentSettlement(persistence.db, { ...statement, entries: [...statement.entries].reverse() }),
    ]);
    expect(results.sort()).toEqual(["imported", "replayed"]);

    const rows = await persistence.db.paymentSettlement.findMany({ where: { reference: { startsWith: prefix } } });
    expect(rows).toHaveLength(2);
    const payout = rows.find(row => row.reference === statement.reference)!;
    expect(payout).toMatchObject({ importedFromFeed: true, feedBankReference: statement.bankReference, revision: 0, reconciledAt: null });
    expect(await getPaymentSettlement(persistence.db, payout.id)).toMatchObject({ status: "REVIEW", canReconcile: false,
      entries: [{ match: "REFERENCE_NOT_FOUND" }, { match: "REFERENCE_NOT_FOUND" }] });
    expect(await persistence.db.auditLog.count({ where: { resourceId: payout.id, userId: null, action: "payment_settlement.feed_imported" } })).toBe(1);
    expect(await importGatewayPaymentSettlement(persistence.db, { ...statement, bankMinor: statement.bankMinor + 1 })).toBe("conflict");

    await persistence.db.user.create({ data: { id: actorId, email: `${prefix}@example.test`, name: "Local feed fixture" } });
    const { bankReference: _bankReference, ...manualStatement } = manual;
    await createPaymentSettlement(persistence.db, manualStatement, actorId, `${prefix}-create`);
    expect(await importGatewayPaymentSettlement(persistence.db, manual)).toBe("conflict");
    await expect(reconcilePaymentSettlement(persistence.db, payout.id, 0, actorId)).rejects.toMatchObject({ code: "SETTLEMENT_BANK_MATCH_REQUIRED" });
    const { bankReference: _originalBankReference, ...original } = statement;
    await expect(editPaymentSettlement(persistence.db, payout.id, { revision: 0, statement: { ...original, bankMinor: 0 } }, actorId)).rejects.toMatchObject({ code: "FEED_SETTLEMENT_IDENTITY_FIXED" });
    await editPaymentSettlement(persistence.db, payout.id, { revision: 0, statement: { ...original, feeMinor: 531 } }, actorId);
    expect(await importGatewayPaymentSettlement(persistence.db, statement)).toBe("replayed");
    expect(await persistence.db.paymentSettlement.findUnique({ where: { id: payout.id } })).toMatchObject({ feeMinor: 531n, revision: 1, feedBankReference: statement.bankReference });
  } finally {
    const rows = await persistence.db.paymentSettlement.findMany({ where: { reference: { startsWith: prefix } }, select: { id: true } });
    await persistence.db.auditLog.deleteMany({ where: { resourceId: { in: rows.map(row => row.id) }, resource: "payment_settlement" } });
    await persistence.db.paymentSettlement.deleteMany({ where: { id: { in: rows.map(row => row.id) } } });
    await persistence.db.user.deleteMany({ where: { id: actorId } });
    await persistence.disconnect();
    await rm(run, { recursive: true, force: true });
  }
});
