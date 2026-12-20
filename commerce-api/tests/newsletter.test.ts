import crypto from "node:crypto";
import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { AppError } from "../src/errors.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";
import { CommerceStore, seedStore } from "../src/store.js";

const config: AppConfig = {
  NODE_ENV: "test", PORT: 4020, DATABASE_URL: "mysql://unused",
  JWT_SECRET: "test-access-secret-that-is-at-least-32-chars",
  JWT_REFRESH_SECRET: "test-refresh-secret-that-is-at-least-32-chars",
  INTEGRATION_ENCRYPTION_KEY: "test-encryption-key-that-is-at-least-32-chars",
  CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "", USE_DATABASE: false,
  UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
};
const servers: Server[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))));
});

async function start(persistence?: PrismaPersistence | null, production = false) {
  const store = new CommerceStore();
  const { app } = await createApp({ config: production ? { ...config, NODE_ENV: "production" } : config, store, persistence: persistence || null });
  const admin = store.createUser({ email: "pikaanghana.admin.fixture@gmail.com", name: "Newsletter admin", role: "ADMIN", permissions: ["*"] });
  const customer = store.createUser({ email: "newsletter-customer@example.com", name: "Customer", role: "CUSTOMER", permissions: [] });
  const server = app.listen(0); servers.push(server);
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const sign = (user: typeof admin) => signAccessToken({ sub: user.id, role: user.role, permissions: user.permissions }, config.JWT_SECRET);
  return {
    store, admin, customer, adminToken: sign(admin), customerToken: sign(customer),
    request: async (path: string, method = "GET", body?: unknown, token?: string) => {
      const response = await fetch(base + path, {
        method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const responseBody = response.headers.get("content-type")?.includes("text/csv") ? await response.text() : await response.json();
      return { status: response.status, body: responseBody, headers: response.headers };
    },
  };
}

describe("newsletter consent and privacy", () => {
  it("stores normalized addresses once and returns the same generic public result for repeat sign-ups", async () => {
    const { request, adminToken } = await start();
    const first = await request("/api/v1/newsletter/subscriptions", "POST", { email: " Subscriber@Example.COM ", consent: true });
    const repeat = await request("/api/v1/newsletter/subscriptions", "POST", { email: "subscriber@example.com", consent: true });
    expect(first.status).toBe(200); expect(repeat.status).toBe(200);
    expect(first.body).toEqual(repeat.body);
    expect(first.body.data).toEqual({ subscribed: true });
    expect(JSON.stringify(first.body)).not.toMatch(/subscriber@example|consentedAt|createdAt|sent/i);
    const listed = await request("/api/v1/admin/newsletter/subscriptions", "GET", undefined, adminToken);
    expect(listed.status).toBe(200);
    expect(listed.headers.get("cache-control")).toBe("private, no-store");
    expect(listed.body.data.pagination.total).toBe(1);
    expect(listed.body.data.items).toEqual([expect.objectContaining({ email: "subscriber@example.com", source: "homepage", consentedAt: expect.any(String) })]);
  });

  it.each([
    { email: "invalid", consent: true }, { email: "a@example.com" },
    { email: "a@example.com", consent: false }, { email: "a@example.com", consent: "true" },
    { email: "a@example.com", consent: true, source: "invented" },
  ])("rejects invalid or unconsented submissions: %j", async payload => {
    const { request, adminToken } = await start();
    expect((await request("/api/v1/newsletter/subscriptions", "POST", payload)).status).toBe(400);
    expect((await request("/api/v1/admin/newsletter/subscriptions", "GET", undefined, adminToken)).body.data.items).toEqual([]);
  });

  it("restricts listing and deletion to authorized staff and removes subscriptions on withdrawal", async () => {
    const { request, adminToken, customerToken } = await start();
    await request("/api/v1/newsletter/subscriptions", "POST", { email: "withdraw@example.com", consent: true });
    for (const [token, expectedStatus] of [[undefined, 401], [customerToken, 403]] as const) {
      const denied = await request("/api/v1/admin/newsletter/subscriptions", "GET", undefined, token);
      expect(denied.status).toBe(expectedStatus); expect(JSON.stringify(denied.body)).not.toContain("withdraw@example.com");
      expect((await request("/api/v1/admin/newsletter/subscriptions/unknown", "DELETE", undefined, token)).status).toBe(expectedStatus);
    }
    expect((await request("/api/v1/admin/newsletter/subscriptions?page=0", "GET", undefined, adminToken)).status).toBe(400);
    const listed = await request("/api/v1/admin/newsletter/subscriptions?search=withdraw&limit=1", "GET", undefined, adminToken);
    expect(listed.body.data.pagination).toEqual({ page: 1, limit: 1, total: 1, totalPages: 1 });
    const path = `/api/v1/admin/newsletter/subscriptions/${listed.body.data.items[0].id}`;
    expect((await request(path, "DELETE", undefined, adminToken)).status).toBe(200);
    expect((await request(path, "DELETE", undefined, adminToken)).status).toBe(200);
    expect((await request("/api/v1/admin/newsletter/subscriptions", "GET", undefined, adminToken)).body.data.items).toEqual([]);
  });

  it("does not acknowledge a sign-up when durable persistence fails or is unavailable in production", async () => {
    const subscribeNewsletter = vi.fn(async (_email: string) => { throw new AppError(503, "DATABASE_UNAVAILABLE", "Try again later"); });
    const persistence = { connect: async () => {}, hydrate: async (store: CommerceStore) => seedStore(store), getSetting: async () => null, subscribeNewsletter };
    const durable = await start(persistence as unknown as PrismaPersistence);
    expect((await durable.request("/api/v1/newsletter/subscriptions", "POST", { email: "durable@example.com", consent: true })).status).toBe(503);
    expect(subscribeNewsletter).toHaveBeenCalledWith("durable@example.com");
    const unavailable = await start(null, true);
    expect((await unavailable.request("/api/v1/newsletter/subscriptions", "POST", { email: "durable@example.com", consent: true })).status).toBe(503);
  });

  it("rate limits public submissions", async () => {
    const { request } = await start();
    for (let i = 0; i < 8; i++) expect((await request("/api/v1/newsletter/subscriptions", "POST", { email: "limited@example.com", consent: true })).status).toBe(200);
    const limited = await request("/api/v1/newsletter/subscriptions", "POST", { email: "limited@example.com", consent: true });
    expect(limited.status).toBe(429); expect(limited.headers.get("retry-after")).toBeTruthy();
  });

  it("exports only matching newsletter consent records to permitted staff", async () => {
    const { request, adminToken, customerToken } = await start();
    await request("/api/v1/newsletter/subscriptions", "POST", { email: "+test@newsletter.example", consent: true });
    await request("/api/v1/newsletter/subscriptions", "POST", { email: "second@example.com", consent: true });
    const path = "/api/v1/admin/newsletter/export?search=newsletter.example";
    expect((await request(path)).status).toBe(401);
    expect((await request(path, "GET", undefined, customerToken)).status).toBe(403);
    const result = await request(path, "GET", undefined, adminToken);
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect(result.headers.get("content-disposition")).toContain("pikaanghana-newsletter.csv");
    expect(result.body).toMatch(/^Email,Source,Consent recorded \(UTC\)\r\n"'\+test@newsletter\.example","homepage","\d{4}-[^\r\n]+"\r\n$/);
  });
});

describe.skipIf(process.env.RUN_DB_TESTS !== "1")("durable newsletter persistence", () => {
  it("preserves consent timestamps across repeat and concurrent sign-ups and supports private removal", async () => {
    const persistence = new PrismaPersistence();
    const email = `newsletter-${crypto.randomUUID()}@example.com`;
    try {
      await Promise.all([persistence.subscribeNewsletter(email), persistence.subscribeNewsletter(email)]);
      const original = await persistence.db.newsletterSubscription.findUniqueOrThrow({ where: { email } });
      await Promise.all([persistence.subscribeNewsletter(email), persistence.subscribeNewsletter(email)]);
      const result = await persistence.listNewsletterSubscriptions({ page: 1, limit: 25, search: email });
      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toEqual(original);
      await persistence.removeNewsletterSubscription(original.id);
      expect((await persistence.listNewsletterSubscriptions({ page: 1, limit: 25, search: email })).items).toEqual([]);
    } finally {
      await persistence.db.newsletterSubscription.deleteMany({ where: { email } });
      await persistence.disconnect();
    }
  });
});
