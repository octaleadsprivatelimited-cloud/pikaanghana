import { once } from "node:events";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import express from "express";
import { PrismaClient } from "@prisma/client";
import { JSDOM } from "jsdom";
import { expect, it, vi } from "vitest";
import { errorHandler } from "../src/errors.js";
import { registerLocalTranslations } from "../src/local-translations.js";
import { authenticate, signAccessToken } from "../src/security.js";
import { registerTagManagerFrame } from "../src/tag-manager-frame.js";
import { tagManagerChannel, tagManagerFramePath } from "../src/tag-manager-contract.js";
import { analyticsPreviewChannel, analyticsPreviewPath } from "../src/analytics-preview-contract.js";
import { integrationDefinition, publicAnalyticsConfig } from "../src/integrations.js";
import { parseThemeCode } from "../src/theme-code-contract.js";
import { storeThemeSchema } from "../src/store-theme.js";
import { blankStoreTheme } from "../src/store-theme-contract.js";
import { defaultStorefrontConfig, storefrontConfigSchema } from "../src/storefront-config.js";
import { formatStoreDate, gramsPerUnit, millimetersPerUnit } from "../src/locale-presentation.js";
import { sendThemeScriptPreview } from "../src/theme-script-preview.js";

const databaseUrl = process.env.DATABASE_URL || "mysql://test:test@localhost/test";
const secret = "synthetic-creative-works-fixture-key";
const passthrough = () => (_req: express.Request, _res: express.Response, next: express.NextFunction) => next();
async function origin(server: Server) {
  if (!server.listening) await once(server, "listening");
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}
const close = (server: Server) => new Promise<void>(resolve => server.close(() => resolve()));

it("maps the merchant's TEST or LIVE tag container independently and rejects malformed identifiers", () => {
  expect(integrationDefinition("ANALYTICS", "gtm")?.publicSchema.safeParse({ containerId: "https://unexpected.test" }).success).toBe(false);
  const integration = (environment: "TEST" | "LIVE", containerId: string) => ({
    id: randomUUID(), environment, provider: "google-tag-manager", kind: "ANALYTICS" as const, enabled: true, priority: 1,
    publicConfig: { containerId }, encryptedCredentials: "private", updatedAt: new Date().toISOString(), createdAt: new Date().toISOString(),
  });
  const settings = [integration("TEST", "GTM-FIXTURE"), integration("LIVE", "GTM-PRIVATE")];
  expect(publicAnalyticsConfig(settings, "test")).toEqual({ tagManagerContainerId: "GTM-FIXTURE" });
  expect(publicAnalyticsConfig(settings, "production")).toEqual({ tagManagerContainerId: "GTM-PRIVATE" });
});

it("captures sanitized synthetic GTM signals in an isolated document and suppresses GPC traffic", async () => {
  const app = express();
  registerTagManagerFrame(app, { databaseUrl, environment: "test", limit: passthrough, container: () => "GTM-FIXTURE" });
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  let document: JSDOM | undefined;
  try {
    const base = await origin(server);
    const response = await fetch(base + tagManagerFramePath);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-security-policy")).toContain("sandbox allow-scripts;");
    expect(response.headers.get("content-security-policy")).toContain("connect-src 'none'");
    expect((await fetch(base + tagManagerFramePath, { headers: { "Sec-GPC": "1" } })).status).toBe(404);
    const send = vi.fn();
    const html = await response.text();
    document = new JSDOM(html, { url: base + tagManagerFramePath, runScripts: "dangerously", beforeParse(win) {
      Object.defineProperty(win, "parent", { value: { postMessage: send } });
    } });
    const win = document.window;
    expect(document.window.document.querySelectorAll("script[src]")).toHaveLength(0);
    const dispatch = (message: object, origin = base) => win.dispatchEvent(new win.MessageEvent("message", { source: win.parent, origin, data: { type: "event", channel: tagManagerChannel, ...message } }));
    dispatch({ signal: { event: "purchase", surface: "shop", itemCount: 1 } });
    dispatch({ signal: { event: "add_to_cart", surface: "shop", email: "synthetic@example.test", itemCount: 2 } }, "http://untrusted.test");
    dispatch({ signal: { event: "add_to_cart", surface: "shop", email: "synthetic@example.test", itemCount: 2 } });
    expect(send.mock.calls).toEqual([
      [{ channel: tagManagerChannel, type: "ready" }, base],
      [{ channel: tagManagerChannel, type: "sample", signal: { event: "add_to_cart", surface: "shop", itemCount: 2 } }, base],
    ]);
    document.window.close();
    const preview = await fetch(base + analyticsPreviewPath);
    expect(preview.headers.get("content-security-policy")).toContain("connect-src 'none'");
    expect((await fetch(base + analyticsPreviewPath, { headers: { "Sec-GPC": "1" } })).status).toBe(404);
    send.mockClear();
    document = new JSDOM(await preview.text(), { url: base + analyticsPreviewPath, runScripts: "dangerously", beforeParse(win) {
      Object.defineProperty(win, "parent", { value: { postMessage: send } });
    } });
    const local = document.window;
    const sendSignal = (signal: object, origin = base) => local.dispatchEvent(new local.MessageEvent("message", { source: local.parent, origin, data: { type: "event", channel: analyticsPreviewChannel, signal } }));
    sendSignal({ provider: "GA4", event: "view_item", surface: "product", itemCount: 2, email: "private@example.test" });
    sendSignal({ provider: "CLARITY", event: "recording_start", surface: "shop", itemCount: 2, session: "private" });
    sendSignal({ provider: "META", event: "add_to_cart", surface: "shop" }, "http://untrusted.test");
    sendSignal({ provider: "TIKTOK", event: "add_to_cart", surface: "product", itemCount: 2 });
    sendSignal({ provider: "GOOGLE_ADS", event: "purchase", surface: "checkout", itemCount: 1 });
    sendSignal({ provider: "INSTAGRAM", event: "view_item", surface: "product", itemCount: 1 });
    sendSignal({ provider: "TIKTOK", event: "recording_start", surface: "shop" });
    expect(send.mock.calls).toEqual([
      [{ channel: analyticsPreviewChannel, type: "ready" }, base],
      [{ channel: analyticsPreviewChannel, type: "sample", signal: { provider: "GA4", event: "view_item", surface: "product", itemCount: 2 } }, base],
      [{ channel: analyticsPreviewChannel, type: "sample", signal: { provider: "CLARITY", event: "recording_start", surface: "shop" } }, base],
      [{ channel: analyticsPreviewChannel, type: "sample", signal: { provider: "TIKTOK", event: "add_to_cart", surface: "product", itemCount: 2, adapter: "TIKTOK", providerEvent: "AddToCart" } }, base],
      [{ channel: analyticsPreviewChannel, type: "sample", signal: { provider: "GOOGLE_ADS", event: "purchase", surface: "checkout", itemCount: 1, adapter: "GOOGLE_ADS", providerEvent: "purchase" } }, base],
      [{ channel: analyticsPreviewChannel, type: "sample", signal: { provider: "INSTAGRAM", event: "view_item", surface: "product", itemCount: 1, adapter: "INSTAGRAM", providerEvent: "ViewContent" } }, base],
    ]);
  } finally { document?.window.close(); await close(server); }
});

it("compiles only supported theme selectors and data-backed behavior", () => {
  const custom = { css: ".store-theme-block { padding: 16px; border-radius: 12px; }\n.store-theme-block p { line-height: 1.65; }",
    behavior: '{ "images": "cover", "reveal": "none" }' };
  expect(parseThemeCode(custom)).toEqual({ values: { padding: "16px", radius: "12px", lineHeight: "1.65" }, images: "cover", reveal: "none" });
  expect(storeThemeSchema.parse({ ...blankStoreTheme, code: custom }).code).toEqual(custom);
  for (const css of ["body { padding: 15px; }", "@import url(https://example.test);", ".store-theme-block { padding: calc(1px + 2px); }", ".store-theme-block { background: url(https://example.test); }", ".store-theme-block { padding: 15px; padding: 14px; }"])
    expect(parseThemeCode({ css, behavior: "" }), css).toBeNull();
  expect(parseThemeCode({ css: "", behavior: '{"eval":"alert(1)"}' })).toBeNull();
});

it("serves a synthetic theme worker in an opaque frame with no network or navigation", async () => {
  const app = express();
  app.get("/fixture", (_req, res) => sendThemeScriptPreview(res));
  const server = app.listen(0, "127.0.0.1");
  try {
    const result = await fetch(await origin(server) + "/fixture"), policy = result.headers.get("content-security-policy") || "";
    expect(policy).toContain("sandbox allow-scripts");
    expect(policy).not.toContain("allow-same-origin");
    expect(policy).toContain("connect-src 'none'");
    expect(policy).toContain("worker-src blob:");
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect(await result.text()).toContain("Sample cotton kurta");
  } finally { await close(server); }
});

it("keeps older regional settings usable and formats business dates without changing stored units", () => {
  const { timeZone: _, lengthUnit: _length, defaultLanguage: _language, dateFormat: _date, ...legacy } = defaultStorefrontConfig;
  expect(storefrontConfigSchema.parse(legacy)).toMatchObject({ timeZone: "Asia/Kolkata", lengthUnit: "mm", defaultLanguage: "en", dateFormat: "written" });
  const config = storefrontConfigSchema.parse({ ...legacy, dateFormat: "iso", timeZone: "America/New_York", lengthUnit: "cm", weightUnit: "kg", defaultLanguage: "te" });
  expect(formatStoreDate("2027-01-01T01:00:00Z", config)).toBe("2026-12-31");
  expect(formatStoreDate("2027-01-01", config, true)).toBe("2027-01-01");
  expect(formatStoreDate("2027-01-01", { ...config, dateFormat: "numeric", locale: "en-GB" }, true)).toBe("01/01/2027");
  expect(25.6 * millimetersPerUnit(config.lengthUnit)).toBe(256);
  expect(0.225 * gramsPerUnit(config.weightUnit)).toBe(225);
  expect(storefrontConfigSchema.safeParse({ ...legacy, timeZone: "unknown" }).success).toBe(false);
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("publishes and rolls back localized product, page and collection copy without exposing drafts", async () => {
  const db = new PrismaClient(), id = randomUUID(), fixture = `translation-${id.slice(0, 9)}`;
  const app = express();
  app.use(express.json());
  registerLocalTranslations(app, { db, databaseUrl, environment: "test", auth: authenticate(secret), limit: passthrough });
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  const actor = signAccessToken({ sub: id, role: "ADMIN", permissions: ["*"] }, secret), buyer = signAccessToken({ sub: id, role: "CUSTOMER", permissions: [] }, secret);
  let productId = "";
  try {
    await db.user.create({ data: { id, role: "ADMIN", email: `${fixture}@example.test`, name: "Synthetic translator" } });
    const category = await db.category.create({ data: { name: "Synthetic category", slug: fixture } });
    const product = await db.product.create({ data: { slug: fixture, name: "Synthetic linen", description: "Original copy", categoryId: category.id, status: "ACTIVE" } });
    productId = product.id;
    await db.managedCollection.create({ data: { title: "Synthetic collection", slug: fixture, description: "Collection copy", status: "ACTIVE", mode: "MANUAL", rules: { match: "ALL", items: [] } } });
    await db.storePage.create({ data: { slug: fixture, title: "Synthetic article", draft: { title: "Synthetic article", body: "Original article" }, published: { title: "Synthetic article", body: "Original article" }, publishedAt: new Date() } });
    const base = await origin(server);
    const request = async (path: string, status: number, method = "GET", credentials?: string, body?: object) => {
      const response = await fetch(base + "/api/v1" + path, { method, headers: { ...(credentials && { authorization: "Bearer " + credentials }), ...(body && { "content-type": "application/json" }) },
        ...(body && { body: JSON.stringify(body) }),
      });
      const data = await response.json();
      expect(response.status, JSON.stringify(data)).toBe(status);
      return data.data;
    };
    const copy = { title: "स्थानीय लिनन", description: "एक स्थानीय परीक्षण उत्पाद" }, revised = { title: "नया शीर्षक", description: "संशोधित अनुवाद" };
    for (const [kind, key] of [["PRODUCT", productId], ["COLLECTION", fixture], ["PAGE", fixture]]) {
      const path = `/translations/${kind}/${key}/hi`, admin = "/admin/content" + path, live = "/storefront" + path;
      expect(await request((`/admin/content/translations?kind=${kind}&q=Synthetic`), 200, "GET", actor)).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ key })]) });
      await request(admin, 403, "PUT", buyer, { revision: 0, copy });
      await request(admin, 200, "PUT", actor, { revision: 0, copy });
      expect(await request(live, 200)).toBeNull();
      await request(admin + "/publication", 200, "PATCH", actor, { revision: 1, action: "publish" });
      expect(await request(live, 200)).toEqual(copy);
      await request(admin, 200, "PUT", actor, { revision: 2, copy: revised });
      await request(admin + "/publication", 409, "PATCH", actor, { revision: 2, action: "publish" });
      expect(await request(live, 200)).toEqual(copy);
      expect(await request(admin + "/restore", 200, "POST", actor, { revision: 3, sourceRevision: 1 })).toMatchObject({ revision: 4, draft: copy });
      await request(admin + "/publication", 200, "PATCH", actor, { revision: 4, action: "unpublish" });
      expect(await request(live, 200)).toBeNull();
    }
    await db.product.update({ where: { id: productId }, data: { status: "DRAFT" } });
    expect(await request(`/storefront/translations/PRODUCT/${productId}/hi`, 200)).toBeNull();
  } finally {
    await close(server);
    await db.auditLog.deleteMany({ where: { userId: id } });
    await db.setting.deleteMany({ where: { key: { in: [`local-translation:PRODUCT:hi:${productId}`, `local-translation:COLLECTION:hi:${fixture}`, `local-translation:PAGE:hi:${fixture}`] } } });
    await db.storePage.deleteMany({ where: { slug: fixture } });
    await db.managedCollection.deleteMany({ where: { slug: fixture } });
    await db.product.deleteMany({ where: { slug: fixture } });
    await db.category.deleteMany({ where: { slug: fixture } });
    await db.user.deleteMany({ where: { id } });
    await db.$disconnect();
  }
});
