import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { endAccountDevice, listAccountDevices } from "../src/account-sessions.js";
import { selectAutomaticDiscount } from "../src/automatic-discounts.js";
import { catalogSearchRules, emptySearchRules, termsForSearch } from "../src/catalog-search-rules.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";
import { defaultStorefrontConfig } from "../src/storefront-config.js";


it("validates local search merchandising paths and folds normalized aliases", () => {
  const rules = { ...emptySearchRules, synonyms: [["KURTA", "  Tunic  "]], popular: ["Saree"], redirects: [{ term: "lookbook", path: "/pages/collection" }] };
  expect(termsForSearch(catalogSearchRules.parse(rules), "  TUNIC  ")).toEqual(["kurta", "tunic"]);
  expect(catalogSearchRules.safeParse({ ...rules, redirects: [{ term: "run", path: "//other.test/shop" }] }).success).toBe(false);
  expect(catalogSearchRules.safeParse({ ...rules, synonyms: [["Kurta", "kurta"]] }).success).toBe(false);
});

it("checks schedule, product eligibility, code combination rules and available line amounts", async () => {
  const productId = randomUUID(), ruleId = randomUUID(), now = Date.now();
  let settings = {
    revision: 1, combinations: "ALLOW_CODE_AND_AUTOMATIC",
    rules: [{ id: ruleId, type: "FIXED_AMOUNT", label: "Launch offer", enabled: true, priority: 1, value: 90, minimumSpend: 10,
      products: [productId], startsAt: new Date(now - 60000).toISOString(), endsAt: new Date(now + 60000).toISOString(), combinesWithCode: true, combinesWithOnline: false }],
  };
  const db = { setting: { findUnique: vi.fn(async () => ({ value: settings })) } } as unknown as NonNullable<Parameters<typeof selectAutomaticDiscount>[0]>;
  const lines = [{ productId, unitPrice: 100, quantity: 1 }, { productId: randomUUID(), unitPrice: 100, quantity: 1 }];
  const coupon = { freeShipping: false, discount: 80, lineDiscounts: [8000, 0] };
  expect(await selectAutomaticDiscount(db, lines, coupon, 0, now)).toMatchObject({ id: ruleId, discount: 20, lineDiscounts: [2000, 0] });
  expect(await selectAutomaticDiscount(db, lines, coupon, 0, now + 60001)).toBeNull();
  settings = { ...settings, combinations: "BEST_ONLY" };
  expect(await selectAutomaticDiscount(db, lines, coupon, 0, now)).toBeNull();
});

const fixture = vi.hoisted(() => {
  const previous = process.env.STORE_ADMIN_EMAIL;
  const admin = `core-checklist-${Math.random().toString(16).slice(2)}@example.test`;
  process.env.STORE_ADMIN_EMAIL = admin;
  return { previous, admin };
});
const config: AppConfig = {
  NODE_ENV: "test", PORT: 0, DATABASE_URL: process.env.DATABASE_URL || "mysql://unused", USE_DATABASE: true,
  JWT_SECRET: "synthetic-local-core-fixture-access-token-key", JWT_REFRESH_SECRET: "synthetic-local-core-fixture-refresh-key",
  INTEGRATION_ENCRYPTION_KEY: "synthetic-local-core-fixture-encryption-key", CORS_ORIGINS: "", TRUST_PROXY: "",
  UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
};
describe.skipIf(process.env.RUN_DB_TESTS !== "1")("local checklist customer and admin workflow", () => {
  it("replays gift checkout and refunds safely, checks account requirements, and keeps feedback and support private", async () => {
    const p = new PrismaPersistence(), db = p.db, uuid = randomUUID;
    const [buyer, other, admin, product, variant, category, orderFixture, roleId] = Array.from({ length: 8 }, uuid) as [string, string, string, string, string, string, string, string];
    const host = `fixture-${buyer}.example.test`, origin = `https://${host}`, settings = `storefront:${host}`;
    const contact = { name: "Local test buyer", email: `${buyer}@example.test`, phone: "+919876543210" };
    const address = { line1: "Fixture lane", city: "Hyderabad", state: "Telangana", country: "IN" };
    const orders = [orderFixture], gifts: string[] = [], tickets: string[] = [];
    let server: ReturnType<Awaited<ReturnType<typeof createApp>>["app"]["listen"]> | undefined;
    try {
      await db.user.createMany({ data: [
        { id: buyer, name: contact.name, email: contact.email }, { id: other, name: "Other fixture customer", email: `${other}@example.test` },
        { id: admin, name: "Local admin", email: fixture.admin, role: "ADMIN" },
      ] });
      const keys = ["payments:read", "payments:export", "orders:refund", "orders:read", "products:read", "content:read", "content:publish", "support:read", "audit:read", "settlements:update"];
      const permissions = await Promise.all(keys.map(key => db.permission.upsert({ where: { key }, create: { key }, update: {} })));
      await db.role.create({ data: { id: roleId, name: `core-checklist-${roleId}`, assignments: { create: { userId: admin } },
        permissions: { create: permissions.map(permission => ({ permissionId: permission.id })) } } });
      await db.product.create({ data: { id: product, slug: product, name: "Local fixture kurta", description: "", status: "ACTIVE", taxRate: 5,
        category: { create: { id: category, slug: category, name: "Fixture category" } },
        variants: { create: { id: variant, sku: variant, title: "Default", price: 100, mrp: 100, weightGrams: 200, attributes: {}, inventory: { create: { onHand: 10 } } } },
      } });
      await db.order.create({ data: { id: orderFixture, number: orderFixture, idempotencyKey: orderFixture, userId: buyer, currency: "INR", status: "DELIVERED",
        subtotal: 100, tax: 0, shipping: 0, total: 100, addressSnapshot: {},
        items: { create: { variantId: variant, name: "Fixture", sku: variant, quantity: 1, unitPrice: 100, tax: 0, attributes: {} } },
      } });
      await p.saveSetting(settings, { ...defaultStorefrontConfig, primaryDomain: host, requireCheckoutAccount: true, manualDeliveryEnabled: true, freeShippingThreshold: 1000 });
      const providerRequest = vi.fn<typeof fetch>(async () => { throw Error("Unexpected external request from local fixture"); });
      const { app } = await createApp({ config: { ...config, CORS_ORIGINS: origin }, persistence: p, providerRequest });
      server = app.listen(0, "127.0.0.1");
      await once(server, "listening");
      const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;
      const request = async (path: string, method = "GET", body?: unknown, user?: string, idempotency = uuid(), extra: Record<string, string> = {}) => {
        const authorization = user ? { authorization: `Bearer ${signAccessToken({ sub: user, role: user === admin ? "ADMIN" : "CUSTOMER", permissions: user === admin ? ["*"] : [] }, config.JWT_SECRET)}` } : {};
        const response = await fetch(`${base}${path}`, { method, headers: { origin, "content-type": "application/json", "idempotency-key": idempotency, ...authorization, ...extra } as HeadersInit,
          ...(body !== undefined && { body: JSON.stringify(body) }) });
        return { status: response.status, body: await response.json() };
      };
      const issue = await request("/admin/gift-cards", "POST", { amountMinor: 50000, validDays: 365 }, admin);
      expect(issue.status, JSON.stringify(issue.body)).toBe(201);
      const { id: gift, code } = issue.body.data;
      gifts.push(gift);
      expect((await request("/account/gift-cards/claim", "POST", { code }, buyer)).body.data).toMatchObject({ id: gift, balanceMinor: 50000 });
      expect((await request("/account/gift-cards/claim", "POST", { code }, other)).status).toBe(404);
      const checkout = { acceptedTerms: "2026-12-07", lines: [{ variantId: variant, quantity: 1 }], paymentProvider: "gift_card", giftCardId: gift,
        contact, postalCode: "500081", shippingAddress: address };
      expect((await request("/checkout", "POST", checkout)).body.error.code).toBe("CHECKOUT_ACCOUNT_REQUIRED");
      const quote = await request("/checkout/quote", "POST", { lines: checkout.lines, paymentProvider: checkout.paymentProvider,
        giftCardId: gift, postalCode: checkout.postalCode, shippingAddress: { city: address.city, state: address.state, country: address.country } }, buyer);
      expect(quote.status, JSON.stringify(quote.body)).toBe(200);
      expect(quote.body.data.giftCard).toMatchObject({ id: gift, amountMinor: Math.round(quote.body.data.total * 100) });
      const key = uuid();
      const placed = await request("/checkout", "POST", checkout, buyer, key);
      expect(placed.status, JSON.stringify(placed.body)).toBe(201);
      const placedId = placed.body.data.order.id; orders.push(placedId);
      expect((await request("/checkout", "POST", checkout, buyer, key)).body.data.order.id).toBe(placedId);
      const total = quote.body.data.giftCard.amountMinor as number;
      expect((await db.storeGiftCard.findUniqueOrThrow({ where: { id: gift } })).balanceMinor).toBe(50000 - total);
      const refundsPath = `/admin/orders/${placedId}/refunds`;
      const refund = { amount: 25, reason: "Synthetic local store credit refund" }, refundKey = uuid();
      const refundResult = await request(refundsPath, "POST", refund, admin, refundKey);
      expect([200, 201], JSON.stringify(refundResult.body)).toContain(refundResult.status);
      expect((await request(refundsPath, "POST", refund, admin, refundKey)).body.data.refund.status).toBe("SUCCEEDED");
      expect((await db.storeGiftCard.findUniqueOrThrow({ where: { id: gift } })).balanceMinor).toBe(52500 - total);
      expect(await db.giftRedemption.count({ where: { orderId: placedId } })).toBe(1);

      const reviews = `/catalog/products/${product}/reviews`;
      const write = { rating: 5, title: "Fits well", body: "Fixture review after delivery." };
      expect((await request(`${reviews}/mine`, "PUT", write, other)).status).toBe(403);
      const posted = await request(`${reviews}/mine`, "PUT", write, buyer);
      expect(posted.status, JSON.stringify(posted.body)).toBe(200);
      expect((await request(reviews)).body.data.count).toBe(0);
      const review = posted.body.data.id;
      expect((await request(`/admin/reviews/${review}`, "PATCH", { status: "APPROVED", reply: "Thank you!" }, admin)).status).toBe(200);
      const report = `/catalog/reviews/${review}/feedback`;
      expect((await request(report, "POST", { kind: "HELPFUL", active: true }, other)).body.data.helpfulCount).toBe(1);
      expect((await request(reviews, "GET", undefined, other)).body.data.rows[0].votedHelpful).toBe(true);
      expect((await request(report, "POST", { kind: "HELPFUL", active: true }, other)).body.data.helpfulCount).toBe(1);
      expect((await request(report, "POST", { kind: "REPORT", reason: "Fixture concern" }, other)).status).toBe(200);
      const publicReview = (await request(`${reviews}?sort=HELPFUL`)).body.data.rows[0];
      expect(publicReview).toMatchObject({ merchantReply: "Thank you!", verified: true, helpfulCount: 1 });
      expect(JSON.stringify(publicReview)).not.toContain(contact.email);
      expect((await request("/admin/reviews", "GET", undefined, other)).status).toBe(403);
      expect((await request(`${reviews}/mine`, "PUT", { ...write, rating: 4 }, buyer)).body.data.status).toBe("PENDING");
      expect((await request(`${reviews}/mine`, "DELETE", undefined, buyer)).status).toBe(200);

      const contactRequest = await request("/storefront/contact", "POST", { email: "guest-fixture@example.test", subject: "Fixture inquiry", message: "I have a question about the test order." });
      expect(contactRequest.status, JSON.stringify(contactRequest.body)).toBe(201);
      const ticket = contactRequest.body.data; tickets.push(ticket.id);
      const ticketPath = `/storefront/contact/${ticket.id}`;
      expect((await request(ticketPath)).status).toBe(404);
      expect((await request(`/admin/support/${ticket.id}`, "GET", undefined, admin)).body.data.guestEmail).toBe("guest-fixture@example.test");
      expect((await request(`/admin/orders/${placedId}`, "GET", undefined, admin)).status).toBe(200);
      const audit = await request("/admin/audit-logs/report?kind=ACCESS", "GET", undefined, admin);
      expect(audit.body.data.items).toEqual(expect.arrayContaining([expect.objectContaining({ action: "data.access.support_ticket" }), expect.objectContaining({ action: "data.access.order" })]));
      expect(JSON.stringify(audit.body)).not.toContain("guest-fixture@example.test");
      await p.replySupportTicket(ticket.id, admin, "Staff fixture reply", undefined);
      await p.replySupportTicket(ticket.id, admin, "Private fixture note", undefined, undefined, true);
      const access = { "x-support-session": ticket.token };
      const read = await request(ticketPath, "GET", undefined, undefined, uuid(), access);
      expect(read.body.data.messages).toEqual([expect.objectContaining({ fromStaff: false }), expect.objectContaining({ fromStaff: true })]);
      expect(JSON.stringify(read.body)).not.toContain("Private fixture note");
      expect((await request(`${ticketPath}/replies`, "POST", { message: "Thanks for the help." }, undefined, uuid(), access)).body.data.messages).toHaveLength(3);
      const qa = `/catalog/products/${product}/questions`;
      expect((await request(qa, "POST", { question: "Does the sample come in another size?" })).status).toBe(401);
      const asked = await request(qa, "POST", { question: "Does the sample come in another size?" }, buyer);
      expect(asked.status).toBe(201);
      expect((await request(qa)).body.data.rows).toHaveLength(0);
      expect((await request(`/admin/product-questions/${asked.body.data.id}`, "PATCH", { status: "PUBLISHED", answer: "See the size guide.", revision: 0 }, admin)).status).toBe(200);
      expect((await request(qa)).body.data.rows[0].answer).toBe("See the size guide.");
      expect(providerRequest).not.toHaveBeenCalled();
    } finally {
      if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
      await db.supportTicket.deleteMany({ where: { id: { in: tickets } } });
      await db.giftRedemption.deleteMany({ where: { orderId: { in: orders } } });
      await db.storeGiftCard.deleteMany({ where: { id: { in: gifts } } });
      await db.refund.deleteMany({ where: { payment: { orderId: { in: orders } } } });
      await db.payment.deleteMany({ where: { orderId: { in: orders } } });
      await db.inventoryMovement.deleteMany({ where: { referenceId: { in: orders } } });
      await db.order.deleteMany({ where: { id: { in: orders } } });
      await db.setting.deleteMany({ where: { key: settings } });
      await db.product.deleteMany({ where: { id: product } });
      await db.category.deleteMany({ where: { id: category } });
      await db.auditLog.deleteMany({ where: { userId: { in: [buyer, other, admin] } } });
      await db.role.deleteMany({ where: { id: roleId } });
      await db.user.deleteMany({ where: { id: { in: [buyer, other, admin] } } });
      await p.disconnect();
      if (fixture.previous === undefined) delete process.env.STORE_ADMIN_EMAIL;
      else process.env.STORE_ADMIN_EMAIL = fixture.previous;
    }
  }, 35000);

  it("revokes one device family after rotation and rejects other owners", async () => {
    const p = new PrismaPersistence(), { db } = p;
    const owner = randomUUID(), other = randomUUID(), familyId = randomUUID(), previous = randomUUID(), next = randomUUID();
    const expiresAt = new Date(Date.now() + 60_000);
    try {
      await db.user.createMany({ data: [{ id: owner, name: "Device fixture owner" }, { id: other, name: "Other device fixture" }] });
      await p.saveSession(previous, owner, expiresAt.getTime(), familyId, "Safari · iOS");
      const [device] = await listAccountDevices(db, owner, familyId);
      expect(device).toMatchObject({ current: true, label: "Safari · iOS" });
      expect(await p.rotateDeviceSession(owner, previous, { jti: next, familyId, expiresAt, userAgent: "Safari · iOS" })).toBe(true);
      await expect(endAccountDevice(db, other, device!.id)).rejects.toMatchObject({ code: "SESSION_NOT_FOUND" });
      expect(await endAccountDevice(db, owner, device!.id)).toBe(familyId);
      expect(await p.getSession(next)).toBeNull();
      expect(await listAccountDevices(db, owner, familyId)).toHaveLength(0);
    } finally {
      await db.auditLog.deleteMany({ where: { userId: { in: [owner, other] } } });
      await db.user.deleteMany({ where: { id: { in: [owner, other] } } });
      await p.disconnect();
    }
  });
});
