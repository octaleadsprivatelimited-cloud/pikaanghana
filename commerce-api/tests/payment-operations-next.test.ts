import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";
import { defaultStorefrontConfig, storefrontSettingKey } from "../src/storefront-config.js";
import { scanPaymentRisk } from "../src/payment-risk-monitor.js";
import { listBankPayouts, manuallyMatchLocalPayout } from "../src/bank-payout-feed.js";

const fixture = vi.hoisted(() => {
  const email = `local-ops-${Math.random().toString(16).slice(2)}@example.test`;
  process.env.STORE_ADMIN_EMAIL = email;
  return { email };
});
const config: AppConfig = {
  NODE_ENV: "test", PORT: 0, DATABASE_URL: process.env.DATABASE_URL || "mysql://unused", USE_DATABASE: true,
  JWT_SECRET: "payment-operations-test-access-at-least-32-characters", JWT_REFRESH_SECRET: "payment-operations-test-refresh-at-least-32-characters",
  INTEGRATION_ENCRYPTION_KEY: "payment-operations-test-vault-at-least-32-characters", CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "",
  UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
};
const today = () => new Date(Date.now() + 19_800_000).toISOString().slice(0, 10);

it.skipIf(process.env.RUN_DB_TESTS !== "1")("verifies COD before processing and allocates imported bank credits once across order, payment and stock ledgers", async () => {
  const persistence = new PrismaPersistence(), db = persistence.db, id = randomUUID(), variantId = randomUUID(), roleId = randomUUID(), actorId = randomUUID();
  const key = `payout-test-${id}`, orderIds: string[] = [];
  const host = `payments-${id.slice(0, 8)}.test`, setting = storefrontSettingKey(host);
  let server: ReturnType<Awaited<ReturnType<typeof createApp>>["app"]["listen"]> | undefined;
  try {
    const product = (await persistence.readAdminProducts())[0]!;
    await persistence.saveProduct({ ...product, id, slug: key, name: "Payment fixture", status: "ACTIVE", storefrontEnabled: true, media: [],
      variants: [{ ...product.variants[0]!, id: variantId, barcode: null, sku: key, stock: 8, reserved: 0, active: true }] });
    await db.user.create({ data: { email: fixture.email, role: "ADMIN", name: "Payment fixture admin", id: actorId } });
    const permission = await db.permission.upsert({ where: { key: "*" }, create: { key: "*" }, update: {} });
    await db.role.create({ data: { name: key, id: roleId, assignments: { create: { userId: actorId } }, permissions: { create: { permissionId: permission.id } } } });
    await persistence.saveSetting(setting, { ...defaultStorefrontConfig, manualDeliveryEnabled: true, codFee: 25, requireCodConfirmation: true,
      manualBankTransferEnabled: true, manualBankInstructions: "Synthetic reference only. Do not transfer money." });
    const providerRequest = vi.fn<typeof fetch>(async () => { throw Error("Unexpected provider call"); });
    const { app } = await createApp({ config: { ...config, CORS_ORIGINS: `https://${host}` }, persistence, providerRequest });
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server!.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const request = async (path: string, method = "GET", body?: unknown, admin = false, requestKey = randomUUID()) => {
      const token = signAccessToken({ sub: actorId, role: "ADMIN", permissions: ["*"] }, config.JWT_SECRET);
      const response = await fetch(base + path, { method, headers: { origin: `https://${host}`, "content-type": "application/json", "idempotency-key": requestKey, ...(admin && { authorization: `Bearer ${token}` }) },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
      const data = response.headers.get("content-type")?.includes("json") ? await response.json() : await response.text();
      return { status: response.status, data };
    };
    const common = { lines: [{ variantId, quantity: 1 }], postalCode: "500081" };
    const input = { ...common, contact: { name: "Synthetic buyer", email: `${key}@example.test`, phone: "9876543210" },
      shippingAddress: { line1: "Synthetic address", city: "Hyderabad", state: "Telangana", country: "IN" }, acceptedTerms: "2026-12-07" };
    const quote = async (provider: string) => (await request("/api/v1/checkout/quote", "POST", { ...common, paymentProvider: provider })).data.data;
    const [codQuote, bankQuote] = await Promise.all([quote("cod"), quote("manual_bank")]);
    expect(codQuote.codFee).toBe(25);
    expect(bankQuote.codFee).toBe(0);
    expect(codQuote.total - bankQuote.total).toBe(25);
    const create = async (provider: string) => {
      const result = await request("/api/v1/checkout", "POST", { ...input, paymentProvider: provider });
      if (result.data.data?.order?.id) orderIds.push(result.data.data.order.id);
      expect(result.status, JSON.stringify(result.data)).toBe(201);
      return result.data.data;
    };
    const cod = (await create("cod")).order;
    const placing = (status: string) => request(`/api/v1/admin/orders/${cod.id}/status`, "PATCH", { status }, true);
    expect((await placing("PROCESSING")).data.error.code).toBe("COD_CONFIRMATION_REQUIRED");
    const codPath = "/api/v1/admin/payments/cod-confirmation";
    expect((await request(`${codPath}?orderNumber=${cod.number}`)).status).toBe(401);
    const lookup = (await request(`${codPath}?orderNumber=${cod.number}`, "GET", undefined, true)).data.data;
    expect(lookup).toMatchObject({ fee: 25, required: true });
    expect((await request(`${codPath}/${cod.id}`, "POST", { revision: lookup.revision, method: "VOICE_CALL", confirmed: true }, true)).status).toBe(200);
    expect((await placing("PROCESSING")).status).toBe(200);
    const dispute = { kind: "DISPUTE", orderId: cod.id, reason: "COD_COLLECTION_MISMATCH", reference: `${key}-collection`, amountMinor: 100, note: "Synthetic missing collection" };
    const cases = "/api/v1/admin/payments/review-cases";
    expect((await request(cases, "POST", dispute, true)).status).toBe(422);
    await db.shipment.create({ data: { orderId: cod.id, provider: "manual", status: "DELIVERED", idempotencyKey: `fixture:${cod.id}` } });
    const caseResult = await request(cases, "POST", dispute, true);
    expect(caseResult.status).toBe(201);
    expect(caseResult.data.data.paymentProvider).toBe("COD");
    const evidence = { category: "DELIVERY", reference: "SYNTHETIC-AWB", summary: "Courier fixture marked delivered." };
    const evidencePath = `${cases}/${caseResult.data.data.id}/evidence`;
    expect((await request(evidencePath, "POST", evidence, true)).data.data).toHaveLength(1);
    expect((await request(evidencePath, "POST", evidence, true)).data.data).toHaveLength(1);
    const bank = await create("manual_bank");
    expect(bank.manualPayment.instructions).toContain("Synthetic");
    expect(bank.paymentAttemptToken).toBeNull();
    expect(bank.order.status).toBe("PAYMENT_PENDING");
    const bookedDate = new Date(today());
    const reference = `${key}-positive`;
    const wrong = `${key}-wrong`;
    await db.bankFeedTransaction.createMany({ data: [
      { reference, bookedDate, amountMinor: Math.round(bank.order.total * 100), currency: "INR" },
      { reference: wrong, bookedDate, amountMinor: 1, currency: "INR" },
    ] });
    const ledger = () => db.inventory.findUniqueOrThrow({ where: { variantId } });
    const before = await ledger();
    const receipt = (ref: string, orderId: string) => request(`/api/v1/admin/payments/manual-bank/${orderId}`, "POST", { bankReference: ref, confirmed: true }, true);
    expect((await receipt(wrong, bank.order.id)).data.error.code).toBe("MANUAL_BANK_AMOUNT_UNVERIFIED");
    expect((await ledger()).reserved).toBe(before.reserved);
    const responses = await Promise.all([receipt(reference, bank.order.id), receipt(reference, bank.order.id)]);
    expect(responses.every(response => response.status === 200)).toBe(true);
    expect(await ledger()).toMatchObject({ onHand: before.onHand - 1, reserved: before.reserved - 1 });
    expect(await db.order.findUnique({ where: { id: bank.order.id }, select: { status: true } })).toEqual({ status: "PAID" });
    const next = await create("manual_bank");
    expect((await receipt(reference, next.order.id)).data.error.code).toBe("MANUAL_BANK_REFERENCE_USED");
    expect((await listBankPayouts(db, { page: 1, status: "MATCHED" })).items).toContainEqual(expect.objectContaining({ reference, orderNumber: bank.order.number }));
    const report = await request(`/api/v1/admin/payments/finance-ledger/export?from=${today()}&to=${today()}&kind=CAPTURE`, "GET", undefined, true);
    expect(report.status).toBe(200);
    expect(report.data).toContain(bank.order.number);
    expect(report.data).not.toContain(reference);
    expect(providerRequest).not.toHaveBeenCalled();
  } finally {
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    if (orderIds.length) {
      const where = { orderId: { in: orderIds } };
      await db.paymentReviewCase.deleteMany({ where });
      await db.shipment.deleteMany({ where });
      await db.manualPaymentReceipt.deleteMany({ where });
      await db.paymentTransaction.deleteMany({ where: { payment: where } });
      await db.payment.deleteMany({ where });
      await db.orderHistory.deleteMany({ where });
      await db.orderItem.deleteMany({ where });
      await db.notification.deleteMany({ where: { destination: `${key}@example.test` } });
      await db.order.deleteMany({ where: { id: { in: orderIds } } });
    }
    await db.bankFeedTransaction.deleteMany({ where: { reference: { startsWith: key } } });
    await db.auditLog.deleteMany({ where: { userId: actorId } });
    await db.role.deleteMany({ where: { id: roleId } });
    await db.user.deleteMany({ where: { id: actorId } });
    await db.setting.deleteMany({ where: { key: setting } });
    await db.inventoryMovement.deleteMany({ where: { inventory: { variantId } } });
    await db.product.deleteMany({ where: { id } });
    await persistence.disconnect();
  }
}, 120_000);

it.skipIf(process.env.RUN_DB_TESTS !== "1")("links a locally imported statement to an alternate bank reference once and rejects incompatible evidence", async () => {
  const persistence = new PrismaPersistence(), db = persistence.db;
  const key = randomUUID(), actor = await db.user.create({ data: { name: "Bank review fixture" } });
  const date = new Date(today());
  const bank = await db.bankFeedTransaction.create({ data: { reference: `${key}-bank`, amountMinor: 10000, bookedDate: date, currency: "INR" } });
  const statement = await db.paymentSettlement.create({ data: { provider: "cashfree", reference: `${key}-payout`, payoutDate: date,
    bankMinor: 10000, feeMinor: 0, importedFromFeed: true, requestKey: key, requestHash: key,
  } });
  const other = await db.bankFeedTransaction.create({ data: { reference: `${key}-other`, amountMinor: 10001, bookedDate: date, currency: "INR" } });
  try {
    const input = { kind: "GATEWAY" as const, statementId: statement.id, reasonCode: "REFERENCE_TRUNCATED" as const, confirmed: true as const };
    await expect(manuallyMatchLocalPayout(db, other.id, input, actor.id)).rejects.toMatchObject({ code: "BANK_MATCH_AMOUNT_OR_DATE" });
    expect(await manuallyMatchLocalPayout(db, bank.id, input, actor.id)).toEqual({ linked: true, duplicate: false });
    expect(await manuallyMatchLocalPayout(db, bank.id, input, actor.id)).toEqual({ linked: true, duplicate: true });
    expect(await db.paymentSettlement.findUniqueOrThrow({ where: { id: statement.id }, select: { reconciledAt: true } })).toEqual({ reconciledAt: null });
    expect(await db.auditLog.count({ where: { userId: actor.id, resourceId: statement.id, action: "payment_settlement.bank_match_reviewed" } })).toBe(1);
  } finally {
    await db.bankPayoutMatch.deleteMany({ where: { settlementId: statement.id } });
    await db.paymentSettlement.delete({ where: { id: statement.id } });
    await db.bankFeedTransaction.deleteMany({ where: { id: { in: [bank.id, other.id] } } });
    await db.auditLog.deleteMany({ where: { userId: actor.id } });
    await db.user.delete({ where: { id: actor.id } });
    await persistence.disconnect();
  }
}, 120_000);

it.skipIf(process.env.RUN_DB_TESTS !== "1")("detects risk from local capture evidence and deduplicates review cases", async () => {
  const persistence = new PrismaPersistence(), db = persistence.db, tag = randomUUID();
  const ids = [randomUUID(), randomUUID()];
  const actor = await db.user.create({ data: { name: "Risk fixture actor" } });
  try {
    for (const [index, id] of ids.entries()) await db.order.create({ data: {
      id, number: `RISK-${tag}-${index}`, idempotencyKey: id, subtotal: 100, total: 100, shipping: 0, tax: 0, currency: "INR",
      status: "PAID", addressSnapshot: {}, payments: { create: {
        idempotencyKey: `risk-payment-${id}`, provider: "cashfree", gatewayTransactionId: tag, currency: "INR", amount: 100, status: "CAPTURED", verifiedAt: new Date(),
      } },
    } });
    const scanned = await scanPaymentRisk(db, 1, actor.id);
    for (const orderId of ids) expect(scanned.rows).toContainEqual(expect.objectContaining({ orderId, signals: ["DUPLICATE_CAPTURE_REFERENCE"] }));
    await scanPaymentRisk(db, 1, actor.id);
    expect(await db.paymentReviewCase.count({ where: { orderId: { in: ids } } })).toBe(2);
  } finally {
    await db.paymentReviewCase.deleteMany({ where: { orderId: { in: ids } } });
    await db.payment.deleteMany({ where: { orderId: { in: ids } } });
    await db.order.deleteMany({ where: { id: { in: ids } } });
    await db.auditLog.deleteMany({ where: { userId: actor.id } });
    await db.user.delete({ where: { id: actor.id } });
    await persistence.disconnect();
  }
});
