import crypto from "node:crypto";
import { once } from "node:events";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { errorHandler } from "../src/errors.js";
import { registerLocalCampaignRoutes } from "../src/local-campaign-routes.js";
import type { CampaignSpec } from "../src/local-campaigns-contract.js";
import {
  campaignSpecSchema, changeCampaign, createProductAlert, listCustomerCampaignPreviews,
  listProductAlerts, localCampaignsAllowed, markCampaignCheckoutStarted, readCampaignActivity,
  previewSocialCampaign, recoverCampaignCart, registerCampaignVisit, resolveCampaignAttribution, runCampaignTick,
  saveCampaign, updateProductAlerts,
} from "../src/local-campaigns.js";
import { authenticate, signAccessToken } from "../src/security.js";
import { socialShareUrl } from "../src/social-sharing-contract.js";

const key = "local-campaign-only-synthetic-fixture-signing-secret";
const day = 86_400_000;
const future = (now: Date, offset: number) => new Date(now.getTime() + offset);
const specAt = (now: Date, overrides: Partial<CampaignSpec> = {}): CampaignSpec => ({
  name: "Local campaign fixture", kind: "PROMOTION", audience: "NEWSLETTER",
  subject: "Try the new edit", body: "A fixture preview for the local store.", callToAction: "Explore", destination: "/shop",
  source: "fixture", medium: "email", tag: "local", partner: "",
  startsAt: future(now, -60_000).toISOString(), endsAt: future(now, 4 * day).toISOString(),
  ...overrides,
});

it("validates campaign URLs, windows, launch targeting and partner labels and scopes collection to local MySQL", () => {
  const now = new Date(), local = "mysql://fixtures:fixtures@127.0.0.1:3312/pikaanghana";
  expect(localCampaignsAllowed("test", local, "127.0.0.1")).toBe(true);
  expect(localCampaignsAllowed("production", local, "127.0.0.1")).toBe(false);
  expect(localCampaignsAllowed("development", local, "pikaanghana.com")).toBe(false);
  expect(localCampaignsAllowed("test", "mysql://fixtures:fixtures@store.example.test/pikaanghana")).toBe(false);
  expect(campaignSpecSchema.safeParse(specAt(now, { destination: "//somewhere.example.test/" })).success).toBe(false);
  expect(campaignSpecSchema.safeParse(specAt(now, { kind: "PRODUCT_LAUNCH" })).success).toBe(false);
  expect(campaignSpecSchema.safeParse(specAt(now, { endsAt: future(now, 91 * day).toISOString() })).success).toBe(false);
  for (const kind of ["REFERRAL", "AFFILIATE", "INFLUENCER"] as const) {
    expect(campaignSpecSchema.safeParse(specAt(now, { kind })).success).toBe(false);
    expect(campaignSpecSchema.safeParse(specAt(now, { kind, partner: "Partner fixture" })).success).toBe(true);
  }
});

it("encodes product variants and campaign copy safely for supported share destinations", () => {
  const product = "http://localhost:5190/product/local-kurta?variant=rose%20small";
  const title = "Cotton & Linen #1";
  expect(new URL(socialShareUrl("facebook", product, title)).searchParams.get("u")).toBe(product);
  expect(new URL(socialShareUrl("whatsapp", product, title)).searchParams.get("text")).toBe(`${title}\n${product}`);
  expect(new URL(socialShareUrl("pinterest", product, title)).searchParams.get("description")).toBe(title);
  expect(new URL(socialShareUrl("email", product, title)).searchParams.get("body")).toBe(product);
  expect(() => socialShareUrl("facebook", "javascript:alert(1)", title)).toThrow();
});

describe.skipIf(process.env.RUN_DB_TESTS !== "1")("local MySQL campaign and alert workflows", () => {
  const db = new PrismaClient();
  const adminId = crypto.randomUUID(), buyerId = crypto.randomUUID(), otherId = crypto.randomUUID();
  const categoryId = crypto.randomUUID(), productId = crypto.randomUUID(), variantId = crypto.randomUUID();
  const productSlug = "campaign-product-" + productId;
  const buyerEmail = "campaign-buyer-" + buyerId + "@example.test";
  const otherEmail = "campaign-other-" + otherId + "@example.test";
  const campaigns: string[] = [], orders: string[] = [];
  beforeAll(async () => {
    expect(localCampaignsAllowed("test", process.env.DATABASE_URL || "")).toBe(true);
    await db.user.createMany({ data: [
      { id: adminId, email: "campaign-admin-" + adminId + "@example.test", name: "Campaign fixture administrator", role: "ADMIN" },
      { id: buyerId, email: buyerEmail, name: "Campaign fixture buyer", verifiedAt: new Date(), marketingConsent: true },
      { id: otherId, email: otherEmail, name: "Campaign fixture other", verifiedAt: new Date(), marketingConsent: false },
    ] });
    await db.newsletterSubscription.createMany({ data: [buyerEmail, otherEmail].map(email => ({ email, source: "fixture", consentedAt: new Date() })) });
    await db.category.create({ data: { id: categoryId, name: "Campaign fixture", slug: productSlug } });
    await db.product.create({ data: { id: productId, categoryId, slug: productSlug, name: "Fixture kurta", description: "Campaign fixture product", taxRate: 5, status: "ACTIVE",
      variants: { create: { id: variantId, sku: "CAMPAIGN-" + variantId, title: "Small", price: 100, mrp: 120, weightGrams: 250, attributes: {}, inventory: { create: { onHand: 0 } } } } } });
  });
  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { userId: adminId } });
    await db.payment.deleteMany({ where: { orderId: { in: orders } } });
    await db.order.deleteMany({ where: { id: { in: orders } } });
    await db.campaignPlan.deleteMany({ where: { id: { in: campaigns } } });
    await db.newsletterSubscription.deleteMany({ where: { email: { in: [buyerEmail, otherEmail] } } });
    await db.user.deleteMany({ where: { id: { in: [adminId, buyerId, otherId] } } });
    await db.product.deleteMany({ where: { id: productId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.$disconnect();
  });

  const tick = (at: Date) => runCampaignTick(db, key, at, { campaignIds: campaigns, customerIds: [buyerId, otherId] });

  async function draft(spec: CampaignSpec) {
    const row = await saveCampaign(db, adminId, spec);
    campaigns.push(row.id);
    return row;
  }

  it("creates one distinct preview per selected channel and enforces consent and fixture-only delivery", async () => {
    const now = new Date(), starts = future(now, 1_000);
    const spec = specAt(now, { startsAt: starts.toISOString(), audience: "ALL_OPTED_IN", channels: ["EMAIL", "SMS", "WHATSAPP", "PUSH"] });
    expect(campaignSpecSchema.safeParse({ ...spec, body: "A".repeat(161) }).success).toBe(false);
    const row = await draft(spec);
    await changeCampaign(db, adminId, row.id, { action: "SCHEDULE", revision: row.revision }, now);
    const scoped = { campaignIds: [row.id], customerIds: [buyerId, otherId] };
    await runCampaignTick(db, key, starts, scoped);
    await runCampaignTick(db, key, future(starts, 3_600_000), scoped);
    const saved = await db.campaignPreview.findMany({ where: { campaignId: row.id } });
    expect(saved).toHaveLength(4);
    expect(saved.every(item => item.userId === buyerId)).toBe(true);
    expect((await listCustomerCampaignPreviews(db, buyerId, starts)).filter(item => saved.some(preview => preview.id === item.id)).map(item => item.channel).sort()).toEqual(["EMAIL", "PUSH", "SMS", "WHATSAPP"]);
    expect((await listCustomerCampaignPreviews(db, otherId, starts)).some(item => saved.some(preview => preview.id === item.id))).toBe(false);
  });

  it("schedules a product launch, limits previews to consenting customers and counts attributable paid orders", async () => {
    const now = new Date(), starts = future(now, 60_000), spec = specAt(now, { kind: "PRODUCT_LAUNCH", destination: "/product/" + productSlug, startsAt: starts.toISOString() });
    const first = await draft(spec);
    const revised = await saveCampaign(db, adminId, { ...spec, subject: "Revised fixture subject" }, { id: first.id, revision: first.revision });
    await expect(saveCampaign(db, adminId, spec, { id: first.id, revision: first.revision })).rejects.toMatchObject({ code: "CAMPAIGN_CHANGED" });
    const scheduled = await changeCampaign(db, adminId, first.id, { action: "SCHEDULE", revision: revised.revision }, now);
    expect(scheduled).toMatchObject({ state: "SCHEDULED", runAt: starts });
    const rows = () => db.campaignPreview.findMany({ where: { campaignId: first.id, userId: { in: [buyerId, otherId] } } });
    await tick(now);
    expect(await rows()).toHaveLength(0);
    await tick(starts);
    expect(await rows()).toEqual([expect.objectContaining({ userId: buyerId })]);
    const tickTime = future(starts, 3_600_000);
    await tick(tickTime);
    expect(await rows()).toHaveLength(1);
    const expectedVisit = { campaignId: first.id, visitorId: crypto.randomUUID(), source: spec.source, medium: spec.medium, tag: spec.tag };
    expect(await registerCampaignVisit(db, key, { ...expectedVisit, tag: "wrong" }, tickTime)).toEqual({ token: null });
    const { token } = await registerCampaignVisit(db, key, expectedVisit, tickTime);
    expect(token).toBeTruthy();
    await registerCampaignVisit(db, key, expectedVisit, tickTime);
    const snapshot = await resolveCampaignAttribution(db, key, token!, tickTime);
    expect(snapshot).toEqual({ id: first.id, source: "fixture", medium: "email", tag: "local" });
    expect(await resolveCampaignAttribution(db, key, token! + "a", tickTime)).toBeUndefined();
    const socialStart = future(tickTime, 1000);
    const social = await previewSocialCampaign(db, key, first.id, "whatsapp", socialStart);
    const link = new URL(social.link, "http://127.0.0.1:5190");
    const sharedVisit = { ...expectedVisit, source: "whatsapp", medium: "social", share: link.searchParams.get("social")! };
    expect(link.pathname).toBe(spec.destination);
    expect(link.searchParams.get("utm_source")).toBe("whatsapp");
    expect(await registerCampaignVisit(db, key, { ...sharedVisit, source: "facebook" }, socialStart)).toEqual({ token: null });
    expect(await registerCampaignVisit(db, key, { ...sharedVisit, share: sharedVisit.share + "x" }, socialStart)).toEqual({ token: null });
    expect(await registerCampaignVisit(db, key, { ...sharedVisit, share: undefined }, socialStart)).toEqual({ token: null });
    const { token: socialToken } = await registerCampaignVisit(db, key, sharedVisit, socialStart);
    expect(await resolveCampaignAttribution(db, key, socialToken!, socialStart)).toEqual({ id: first.id, source: "whatsapp", medium: "social", tag: "local" });
    for (const funded of [true, false]) {
      const order = await db.order.create({ data: { number: "CAMPAIGN-" + crypto.randomUUID(), userId: buyerId, subtotal: 100, shipping: 10, tax: 5, total: 115,
        status: funded ? "CONFIRMED" : "PAYMENT_PENDING", addressSnapshot: { campaign: snapshot! }, idempotencyKey: "campaign-" + crypto.randomUUID(),
        createdAt: tickTime,
        ...(funded && { payments: { create: { provider: "cashfree", status: "CAPTURED", amount: 115, currency: "INR", verifiedAt: tickTime,
          gatewayTransactionId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID() } } }),
      } });
      orders.push(order.id);
    }
    const activity = await readCampaignActivity(db, now, future(tickTime, 1000));
    expect(activity.find(row => row.id === first.id)).toMatchObject({ state: "ACTIVE", visits: 1, orders: 1, sales: 115 });
    const paused = await changeCampaign(db, adminId, first.id, { action: "PAUSE", revision: scheduled.revision }, tickTime);
    expect(await resolveCampaignAttribution(db, key, token!, tickTime)).toBeUndefined();
    expect(await resolveCampaignAttribution(db, key, socialToken!, socialStart)).toBeUndefined();
    expect(await changeCampaign(db, adminId, first.id, { action: "RESUME", revision: paused.revision }, tickTime)).toMatchObject({ state: "SCHEDULED" });
    await tick(future(now, 4 * day));
    expect(await db.campaignPlan.findUnique({ where: { id: first.id } })).toMatchObject({ state: "COMPLETED" });
  });

  it("creates lifecycle previews and attributes referral, affiliate and influencer visits to the selected partner", async () => {
    const now = new Date();
    const payment = (createdAt: Date) => ({ provider: "cashfree", status: "CAPTURED" as const, amount: 100, currency: "INR", verifiedAt: createdAt,
      gatewayTransactionId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID() });
    for (const createdAt of [future(now, -120 * day), future(now, -2 * day)]) {
      const order = await db.order.create({ data: { userId: buyerId, number: "CAMPAIGN-" + crypto.randomUUID(), subtotal: 100, shipping: 0, tax: 0, total: 100,
        status: "CONFIRMED", addressSnapshot: {}, idempotencyKey: crypto.randomUUID(), createdAt, payments: { create: payment(createdAt) } } });
      orders.push(order.id);
    }
    const firstWave = ["WELCOME", "ORDER_FOLLOWUP", "REFERRAL", "AFFILIATE", "INFLUENCER"] as const;
    const lives = new Map<CampaignSpec["kind"], string>();
    for (const kind of firstWave) {
      const partner = (["REFERRAL", "AFFILIATE", "INFLUENCER"] as readonly string[]).includes(kind) ? "Partner fixture " + kind : "";
      const row = await draft(specAt(now, { kind, partner, subject: kind }));
      lives.set(kind, row.id);
      await changeCampaign(db, adminId, row.id, { action: "SCHEDULE", revision: row.revision }, now);
    }
    await tick(now);
    for (const [kind, id] of lives) {
      const previews = await db.campaignPreview.findMany({ where: { campaignId: id, userId: { in: [buyerId, otherId] } } });
      expect(previews).toEqual([expect.objectContaining({ userId: buyerId })]);
      if (kind === "WELCOME" || kind === "ORDER_FOLLOWUP") continue;
      const { token } = await registerCampaignVisit(db, key, { campaignId: id, visitorId: crypto.randomUUID(), source: "fixture", medium: "email", tag: "local" }, now);
      expect(await resolveCampaignAttribution(db, key, token!, now)).toMatchObject({ id, partner: "Partner fixture " + kind });
    }
    const later = future(now, 100 * day);
    const finalWave: string[] = [];
    for (const kind of ["REACTIVATION", "WIN_BACK"] as const) {
      const row = await draft(specAt(later, { kind, subject: kind }));
      finalWave.push(row.id);
      await changeCampaign(db, adminId, row.id, { action: "SCHEDULE", revision: row.revision }, later);
    }
    await tick(later);
    expect(await db.campaignPreview.count({ where: { campaignId: { in: finalWave }, userId: buyerId } })).toBe(2);
  });

  it("recovers only the consented checkout owner’s current bag, then invalidates a changed cart and withdrawn consent", async () => {
    const now = future(new Date(), 5 * day), checkoutAt = future(now, -2 * day);
    const cart = await db.cart.create({ data: { userId: buyerId, updatedAt: future(checkoutAt, -60_000), items: { create: { variantId, quantity: 1 } } } });
    await markCampaignCheckoutStarted(db, buyerId, checkoutAt);
    expect(await db.cart.findUnique({ where: { id: cart.id } })).toMatchObject({ checkoutStartedAt: checkoutAt, updatedAt: checkoutAt });
    const spec = specAt(now, { kind: "CHECKOUT_RECOVERY", subject: "Local checkout recovery fixture" });
    const first = await draft(spec);
    await changeCampaign(db, adminId, first.id, { action: "SCHEDULE", revision: first.revision }, now);
    await tick(now);
    const preview = (await listCustomerCampaignPreviews(db, buyerId, now)).find(row => row.subject === spec.subject)!;
    expect(preview.href).toMatch(/^\/cart#campaign-recovery=/);
    expect(preview.href).not.toContain(buyerId);
    const token = preview.href.slice(preview.href.indexOf("=") + 1);
    await expect(recoverCampaignCart(db, key, otherId, token, now)).rejects.toMatchObject({ code: "CAMPAIGN_NOT_FOUND" });
    await expect(recoverCampaignCart(db, key, buyerId, token + "x", now)).rejects.toMatchObject({ code: "CAMPAIGN_NOT_FOUND" });
    await expect(recoverCampaignCart(db, key, buyerId, token, now)).resolves.toEqual({ destination: "/checkout",
      trackingPath: `/checkout?utm_id=${first.id}&utm_source=fixture&utm_medium=email&utm_campaign=local`,
    });
    expect((await listCustomerCampaignPreviews(db, buyerId, now)).find(row => row.id === preview.id)).toMatchObject({ viewed: true });
    await db.cart.update({ where: { id: cart.id }, data: { updatedAt: future(now, 1000) } });
    await expect(recoverCampaignCart(db, key, buyerId, token, future(now, 2000))).rejects.toMatchObject({ code: "RECOVERY_CART_CHANGED" });
    await db.user.update({ where: { id: buyerId }, data: { marketingConsent: false, marketingConsentUpdatedAt: future(now, 3000) } });
    expect(await listCustomerCampaignPreviews(db, buyerId, future(now, 3000))).toEqual([]);
    await db.user.update({ where: { id: buyerId }, data: { marketingConsent: true, marketingConsentUpdatedAt: future(now, 3001) } });
    await expect(recoverCampaignCart(db, key, buyerId, token, future(now, 4000))).rejects.toMatchObject({ code: "CAMPAIGN_NOT_FOUND" });
    expect((await listCustomerCampaignPreviews(db, buyerId, future(now, 4000))).some(row => row.id === preview.id)).toBe(false);
  });

  it("notifies once for each opt-in stock and price alert and exposes private API subscription controls", async () => {
    const app = express();
    app.set("trust proxy", "loopback");
    app.use(express.json());
    registerLocalCampaignRoutes(app, {
      db, key, environment: "test", databaseUrl: process.env.DATABASE_URL!, auth: authenticate(key), limiter: () => (_req, _res, next) => next(),
      analyticsAllowed: async () => false, storefrontHost: () => "localhost",
    });
    app.use(errorHandler);
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = "http://127.0.0.1:" + (server.address() as { port: number }).port;
    const customerToken = signAccessToken({ sub: buyerId, role: "CUSTOMER", permissions: [] }, key);
    const otherToken = signAccessToken({ sub: otherId, role: "CUSTOMER", permissions: [] }, key);
    const adminToken = signAccessToken({ sub: adminId, role: "ADMIN", permissions: ["marketing:update", "analytics:read"] }, key);
    const call = (path: string, token?: string, method = "GET", body?: unknown, headers?: Record<string, string>) =>
      fetch(base + "/api/v1" + path, { method, headers: { ...(token && { authorization: "Bearer " + token }), "content-type": "application/json", ...headers },
        ...(body != null && { body: JSON.stringify(body) }) });
    try {
      expect((await call("/account/product-alerts")).status).toBe(401);
      expect((await call("/admin/campaigns", customerToken)).status).toBe(403);
      expect((await call("/admin/analytics/campaigns", adminToken)).status).toBe(200);
      expect((await call("/admin/campaigns", adminToken, "GET", undefined, { "x-forwarded-host": "pikaanghana.com" })).status).toBe(503);
      const socialRow = await draft(specAt(new Date()));
      const sharePath = `/admin/campaigns/${socialRow.id}/social-preview`;
      expect((await call(sharePath, customerToken, "POST", { channel: "facebook" })).status).toBe(403);
      expect((await call(sharePath, adminToken, "POST", { channel: "other" })).status).toBe(400);
      expect((await call(sharePath, adminToken, "POST", { channel: "facebook" })).status).toBe(409);
      await db.campaignPlan.update({ where: { id: socialRow.id }, data: { state: "ACTIVE" } });
      const response = await call(sharePath, adminToken, "POST", { channel: "facebook" });
      expect(response.status).toBe(200);
      expect((await response.json()).data.link).toContain("utm_source=facebook");
      const stock = await call("/account/product-alerts", customerToken, "POST", { variantId, kind: "BACK_IN_STOCK" });
      expect(stock.status).toBe(201);
      const stockData = (await stock.json() as { data: { id: string } }).data;
      expect((await call("/account/product-alerts/" + stockData.id, otherToken, "DELETE")).status).toBe(200);
      const price = await createProductAlert(db, buyerId, { variantId, kind: "PRICE_DROP", thresholdMinor: 9_500 });
      expect(await listProductAlerts(db, buyerId)).toEqual(expect.arrayContaining([expect.objectContaining({ id: stockData.id }), expect.objectContaining({ id: price.id })]));
      await db.inventory.update({ where: { variantId }, data: { onHand: 3 } });
      await db.productVariant.update({ where: { id: variantId }, data: { price: 80 } });
      await updateProductAlerts(db, new Date(), "localhost", variantId);
      await updateProductAlerts(db, new Date(), "localhost", variantId);
      expect((await db.storeNotice.findMany({ where: { userId: buyerId, reference: productSlug }, select: { template: true } })).map(row => row.template).sort()).toEqual(["product.back_in_stock", "product.price_drop"]);
      expect((await listProductAlerts(db, buyerId)).every(alert => alert.triggeredAt && alert.href === "/product/" + productSlug)).toBe(true);
      expect((await call("/account/product-alerts/" + stockData.id, customerToken, "DELETE")).status).toBe(200);
      expect((await listProductAlerts(db, buyerId)).map(alert => alert.id)).toEqual([price.id]);
    } finally {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });
});
