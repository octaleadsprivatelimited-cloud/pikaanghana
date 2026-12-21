import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { applyCheckoutTax, indiaDay } from "../src/gst.js";
import type { GstPolicy } from "../src/gst-contract.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";
import { defaultStorefrontConfig, storefrontSettingKey } from "../src/storefront-config.js";

const adminFixture = vi.hoisted(() => {
  const previous = process.env.STORE_ADMIN_EMAIL;
  const email = `gst-admin-${Math.random().toString(16).slice(2)}@example.test`;
  process.env.STORE_ADMIN_EMAIL = email;
  return { previous, email };
});
afterAll(() => {
  if (adminFixture.previous === undefined) delete process.env.STORE_ADMIN_EMAIL;
  else process.env.STORE_ADMIN_EMAIL = adminFixture.previous;
});

const policy: GstPolicy = {
  enabled: true, origin: "36", pricing: "EXCLUSIVE", invoicePrefix: "TX", creditPrefix: "CN", orderPrefix: "GS",
  categoryRules: [{ hsn: "61", label: "Garments", rate: 5 }, { hsn: "6104", label: "Woven sample", rate: 12 }],
  shippingRate: 18, codRate: 0,
};
const seller = {
  ...defaultStorefrontConfig, storeName: "Local GST Store", legalName: "Synthetic GST Seller",
  businessGstin: "36AAAAA1234A1ZA", businessAddress: "1 Example Street, Telangana",
  manualDeliveryEnabled: true, codEnabled: true, deliveryCharge: 10, freeShippingThreshold: 2000,
};
const lines = [{ unitPrice: 112, quantity: 1, variantId: "variant", product: { taxRate: 18, hsnCode: "610410" } }];

it("applies targeted discounts, India jurisdictions, longest HSN prefixes and inclusive fee arithmetic in whole paise", () => {
  const tax = (state: string, gst = policy, discount = 0, extra: Partial<Parameters<typeof applyCheckoutTax>[2]> = {}) =>
    applyCheckoutTax({ key: "test", revision: 3, policy: gst }, seller, { lines, state, country: "IN", shipping: 10, codFee: 0, discount, ...extra });
  expect(tax("Telangana")).toMatchObject({ supply: "INTRASTATE", cgst: 762, sgst: 762, igst: 0, taxMinor: 1524, addedTaxMinor: 1524 });
  expect(tax("Karnataka", { ...policy, pricing: "INCLUSIVE" })).toMatchObject({ supply: "INTERSTATE", taxMinor: 1380, addedTaxMinor: 180, includedTaxMinor: 1200, igst: 1380, taxableMinor: 11000 });
  expect(tax("Karnataka", policy, 30, { lines: [...lines, { ...lines[0]!, variantId: "second", product: { taxRate: 5, hsnCode: "6101" } }], merchandiseDiscounts: [0, 3000] }))
    .toMatchObject({ lines: [{ discountMinor: 0, taxMinor: 1344 }, { discountMinor: 3000, taxMinor: 410 }] });
  expect(tax("Karnataka", policy, 0, { pickup: true })?.destination).toBe("36");
  expect(tax("Telangana", policy, 0, { exemption: { userId: randomUUID(), enabled: true, reference: "Test certificate", expiresOn: indiaDay() } }))
    .toMatchObject({ taxMinor: 180, exemption: { scope: "MERCHANDISE" } });
  expect(() => tax("Karnataka", policy, 0, { gstin: seller.businessGstin, billingState: "Telangana" })).toThrow(expect.objectContaining({ code: "GST_REGISTERED_DELIVERY_REVIEW" }));
  expect(() => tax("Unknown state")).toThrow(expect.objectContaining({ code: "GST_DESTINATION_REQUIRED" }));
  expect(() => tax("Telangana", policy, 0, { country: "US" })).toThrow(expect.objectContaining({ code: "GST_COUNTRY_UNSUPPORTED" }));
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("saves an isolated GST policy and exemption, places COD with historical invoice, and issues a protected immutable credit note", async () => {
  const databaseUrl = process.env.DATABASE_URL!;
  const hostname = new URL(databaseUrl).hostname;
  expect(["localhost", "127.0.0.1", "[::1]"]).toContain(hostname);
  const persistence = new PrismaPersistence(), db = persistence.db;
  const token = randomUUID(), actor = randomUUID(), buyer = randomUUID(), other = randomUUID(), roleId = randomUUID();
  const syntheticOrigin = `https://gst-${token}.example.test`, keyHost = new URL(syntheticOrigin).hostname;
  const tag = `gst-${token}`, productId = randomUUID(), categoryId = randomUUID(), refundId = randomUUID();
  const onlineOrderId = randomUUID(), paymentId = randomUUID(), onlineRefundId = randomUUID();
  const sellerTail = token.slice(0, 4).toUpperCase().replace(/[A-Z]/g, char => String(char.charCodeAt(0) % 10));
  const fixtureStore = { ...seller, primaryDomain: keyHost, businessGstin: `36AAAAA${sellerTail}A1ZX` };
  const config: AppConfig = {
    NODE_ENV: "test", PORT: 0, DATABASE_URL: databaseUrl, USE_DATABASE: true,
    JWT_SECRET: "local-india-gst-test-secret-key-001", JWT_REFRESH_SECRET: "local-india-gst-test-refresh-key-001",
    INTEGRATION_ENCRYPTION_KEY: "local-india-gst-test-vault-key-001", CORS_ORIGINS: syntheticOrigin, TRUST_PROXY: "",
    UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
  };
  let orderId: string | undefined;
  let server: ReturnType<(Awaited<ReturnType<typeof createApp>>)["app"]["listen"]> | undefined;
  const adminEmail = adminFixture.email;
  try {
    await db.user.createMany({ data: [
      { id: actor, role: "ADMIN", name: "Local GST staff", email: adminEmail },
      { id: buyer, role: "CUSTOMER", name: "Sample buyer", email: `buyer-${tag}@example.test` },
      { id: other, role: "CUSTOMER", name: "Other buyer", email: `other-${tag}@example.test` },
    ] });
    const wildcard = await db.permission.upsert({ where: { key: "*" }, create: { key: "*" }, update: {} });
    await db.role.create({ data: { id: roleId, name: tag, assignments: { create: { userId: actor } }, permissions: { create: { permissionId: wildcard.id } } } });
    const variant = await db.productVariant.create({ data: {
      sku: tag, title: "GST sample", price: 112, mrp: 112, weightGrams: 100, attributes: {}, inventory: { create: { onHand: 10 } },
      product: { create: { id: productId, status: "ACTIVE", name: "GST sample", description: "This is sample data.", slug: tag, taxRate: 18, hsnCode: "610410",
        category: { create: { id: categoryId, slug: tag, name: tag } },
      } },
    } });
    const site = await createApp({ config, persistence, providerRequest: async () => { throw new Error("External calls are unavailable in this fixture"); } });
    server = site.app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server!.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;
    const bearer = (userId: string) => signAccessToken({ sub: userId, role: userId === actor ? "ADMIN" : "CUSTOMER", permissions: userId === actor ? ["*"] : [] }, config.JWT_SECRET);
    const call = (path: string, method = "GET", body?: unknown, userId = actor) => fetch(base + path, {
      method, headers: { authorization: `Bearer ${bearer(userId)}`, "content-type": "application/json", origin: syntheticOrigin, "idempotency-key": token },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const json = async (res: Response, status = 200) => {
      const body = await res.json();
      expect(res.status, JSON.stringify(body)).toBe(status);
      return body.data;
    };

    await persistence.saveSettings([{ key: storefrontSettingKey(keyHost), value: fixtureStore }]);
    const invoiceCompany = `GST firm ${sellerTail}`;
    const savedInvoice = await json(await call("/admin/invoicing", "PATCH", { legalName: invoiceCompany }));
    expect(savedInvoice.legalName).toBe(invoiceCompany);
    expect((await db.setting.findUnique({ where: { key: `invoice-profile:${keyHost}` } }))?.value).toMatchObject({ legalName: invoiceCompany });
    const enabled = { ...policy, pricing: "INCLUSIVE" };
    const configured = await json(await call("/admin/gst", "PUT", { revision: 0, policy: enabled }));
    expect(configured.revision).toBe(1);
    expect((await call("/admin/invoicing", "PATCH", { businessGstin: "" })).status).toBe(422);
    expect((await call("/admin/gst", "PUT", { revision: 0, policy: enabled })).status).toBe(409);
    expect((await call("/admin/gst", "PUT", { revision: 1, policy: enabled }, buyer)).status).toBe(403);
    const product = await json(await call(`/products/${tag}`, "GET", undefined, buyer));
    expect(product).toMatchObject({ taxRate: 12, priceIncludesTax: true, variants: [{ price: 112 }] });

    const address = { line1: "1 Sample Road", city: "Hyderabad", state: "Telangana", country: "IN" };
    const checkout = { lines: [{ variantId: variant.id, quantity: 1 }], postalCode: "500081", paymentProvider: "cod", shippingAddress: address };
    const exemption = { userId: buyer, enabled: true, reference: `Applies-${tag}`, expiresOn: indiaDay() };
    await json(await call("/admin/gst/exemption", "PUT", exemption));
    const exempt = await json(await call("/checkout/quote", "POST", checkout, buyer));
    expect(exempt.gst).toMatchObject({ taxMinor: 180, cgst: 90, sgst: 90, includedTaxMinor: 0 });
    expect(JSON.stringify(exempt)).not.toContain(exemption.reference);
    await json(await call("/admin/gst/exemption", "PUT", { ...exemption, enabled: false }));
    const quote = await json(await call("/checkout/quote", "POST", checkout, buyer));
    expect(quote).toMatchObject({ subtotal: 112, tax: 1.8, total: 123.8, gst: { taxMinor: 1380, cgst: 690, sgst: 690 } });
    const placed = await json(await call("/checkout", "POST", {
      ...checkout, expectedTotal: quote.total, acceptedTerms: "2026-12-07", contact: { name: "Sample buyer", email: `buyer-${tag}@example.test`, phone: "+919876543210" },
    }, buyer), 201);
    orderId = placed.order.id;
    const order = await db.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(order.number).toMatch(/^GS-/);
    const snapshot = order.addressSnapshot as { invoiceIdentity: { number: string; issuedAt: string }; gst: { seller: { gstin: string } } };
    expect(snapshot.gst.seller).toMatchObject({ gstin: fixtureStore.businessGstin, legalName: invoiceCompany });
    expect(snapshot.invoiceIdentity.number).toMatch(/^TX-\d{4}-\d{6}$/);

    await json(await call("/admin/gst", "PUT", { revision: 1, policy: { ...enabled, invoicePrefix: "NEW" } }));
    await json(await call("/admin/invoicing", "PATCH", { legalName: "A later firm name" }));
    expect((await db.order.findUniqueOrThrow({ where: { id: orderId }, select: { addressSnapshot: true } })).addressSnapshot)
      .toMatchObject({ gst: { seller: { legalName: invoiceCompany } } });
    const path = `/orders/${orderId}`;
    const invoice = await call(path + "/invoice", "GET", undefined, buyer);
    expect(invoice.headers.get("content-disposition")).toContain(snapshot.invoiceIdentity.number);
    expect(Buffer.from(await invoice.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
    expect((await call(path + "/invoice", "GET", undefined, other)).status).toBe(404);

    const creditPath = path + "/gst-credit-notes", adminCreditPath = "/admin" + creditPath;
    const issue = { refundId, reason: "Synthetic COD refund", taxableMinor: 4000, cgst: 240, sgst: 240, igst: 0, utgst: 0, acknowledged: true };
    expect((await call(adminCreditPath, "POST", issue)).status).toBe(409);
    await db.orderHistory.create({ data: { orderId: orderId!, toStatus: "REFUNDED", source: "MANUAL_COD_REIMBURSEMENT",
      metadata: { id: refundId, returnRequestId: randomUUID(), amount: 50, currency: "INR", reference: tag,
        reason: "Test refund", recordedAt: new Date().toISOString(), operationKey: tag, bodyHash: tag },
    } });
    expect((await call(adminCreditPath, "POST", { ...issue, taxableMinor: 6000 })).status).toBe(422);
    const notes = await Promise.all([call(adminCreditPath, "POST", issue), call(adminCreditPath, "POST", issue)]).then(responses => Promise.all(responses.map(response => json(response))));
    expect(notes[0]).toEqual(notes[1]);
    expect(notes[0]).toMatchObject({ invoice: { number: snapshot.invoiceIdentity.number }, number: expect.stringMatching(/^CN-/), amountMinor: 4480 });
    expect((await call(adminCreditPath, "POST", { ...issue, reason: "Changed reference" })).status).toBe(409);
    expect((await call(creditPath, "GET", undefined, other)).status).toBe(404);
    const credit = await call(creditPath + `/${refundId}/pdf`, "GET", undefined, buyer);
    expect(credit.headers.get("cache-control")).toBe("private, no-store");
    expect(credit.headers.get("content-disposition")).toContain(notes[0].number);
    expect(Buffer.from(await credit.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");

    await db.order.create({ data: { id: onlineOrderId, number: `ONLINE-${token.slice(0, 8)}`, userId: buyer, idempotencyKey: `online:${token}`,
      status: "PAID", subtotal: 112, shipping: 10, tax: 1.8, total: 123.8, currency: "INR",
      addressSnapshot: { ...(order.addressSnapshot as object), paymentMethod: "cashfree",
        invoiceIdentity: { number: "TX-2627-999998", issuedAt: snapshot.invoiceIdentity.issuedAt } },
      payments: { create: { id: paymentId, amount: 123.8, currency: "INR", status: "CAPTURED", provider: "cashfree",
        gatewayTransactionId: tag, idempotencyKey: `pay:${token}`, refunds: { create: { id: onlineRefundId, amount: 50, status: "PENDING", idempotencyKey: `refund:${token}` } },
      } },
    } });
    const onlineCreditPath = `/admin/orders/${onlineOrderId}/gst-credit-notes`;
    const onlineIssue = { ...issue, refundId: onlineRefundId, reason: "Synthetic gateway refund" };
    expect((await call(onlineCreditPath, "POST", onlineIssue)).status).toBe(409);
    await db.refund.update({ where: { id: onlineRefundId }, data: { status: "SUCCEEDED", externalId: tag } });
    const onlineDocument = await json(await call(onlineCreditPath, "POST", onlineIssue));
    expect(onlineDocument).toMatchObject({ invoice: { number: "TX-2627-999998" }, amountMinor: 4480 });
    expect(onlineDocument.number).not.toBe(notes[0].number);
  } finally {
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    await db.setting.deleteMany({ where: { OR: [
      { key: `gst-policy:${keyHost}` }, { key: `invoice-profile:${keyHost}` }, { key: storefrontSettingKey(keyHost) }, { key: { startsWith: `gst-credit:${onlineOrderId}:` } }, { key: `gst-exemption:${buyer}` },
      { key: { startsWith: `fiscal-sequence:${fixtureStore.businessGstin}:` } }, ...(orderId ? [{ key: { startsWith: `gst-credit:${orderId}:` } }] : []),
    ] } });
    await db.auditLog.deleteMany({ where: { userId: actor } });
    await db.refund.deleteMany({ where: { id: onlineRefundId } });
    await db.payment.deleteMany({ where: { id: paymentId } });
    const orders = await db.order.findMany({ where: { userId: buyer }, select: { id: true, idempotencyKey: true } });
    await db.setting.deleteMany({ where: { key: { in: orders.map(order => `checkout-lock:${order.idempotencyKey.split(".")[0]}`) } } });
    for (const { id } of orders) {
      await db.inventoryMovement.deleteMany({ where: { referenceId: id } });
      await db.notification.deleteMany({ where: { userId: buyer } });
      await db.order.delete({ where: { id } });
    }
    await db.product.deleteMany({ where: { id: productId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.role.deleteMany({ where: { id: roleId } });
    await db.user.deleteMany({ where: { id: { in: [actor, buyer, other] } } });
    await db.$disconnect();
  }
});
