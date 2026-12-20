import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { PrismaClient } from "@prisma/client";
import { expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { ContentPages } from "../src/content-pages.js";
import { loadConfig } from "../src/config.js";
import { signAccessToken } from "../src/security.js";

const config = loadConfig({ NODE_ENV: "test", USE_DATABASE: "false", DATABASE_URL: "mysql://unused:unused@localhost/test", JWT_SECRET: "test-content-access-secret-32-characters", JWT_REFRESH_SECRET: "test-content-refresh-secret-32-characters", INTEGRATION_ENCRYPTION_KEY: "test-content-encryption-key-32-characters" });
const draft = { title: "Our story", body: "Content kept private while editing.", seoTitle: "The pikaanghana story", seoDescription: "Learn how the store began." };

it("authorizes editing and publishing independently and exposes only the published page and its SEO", async () => {
  const { app, store } = await createApp({ config, persistence: null });
  const editor = store.createUser({ name: "Content editor", email: "pikaanghana.admin.fixture@gmail.com", role: "ADMIN", permissions: ["content:read", "content:update"] });
  const customer = store.createUser({ name: "Customer", email: "content-test@example.com", role: "CUSTOMER", permissions: [] });
  const token = signAccessToken({ sub: editor.id, role: "ADMIN", permissions: ["*"] }, config.JWT_SECRET);
  const customerToken = signAccessToken({ sub: customer.id, role: "CUSTOMER", permissions: ["content:read"] }, config.JWT_SECRET);
  const root = "/api/v1/admin/content/pages";
  const page = `${root}/our-story`;
  const live = "/api/v1/storefront/pages/our-story";
  let server: Server | undefined;
  try {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server!.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const call = (url: string, method = "GET", body?: object, auth?: string) => fetch(base + url, {
      method,
      headers: { "Content-Type": "application/json", ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    expect((await call(root)).status).toBe(401);
    expect((await call(root, "GET", undefined, customerToken)).status).toBe(403);
    expect((await call(root, "POST", { ...draft, slug: "../privacy" }, token)).status).toBe(400);
    expect((await call(root, "POST", { ...draft, slug: "our-story" }, token)).status).toBe(201);
    expect((await call(root, "POST", { ...draft, slug: "our-story" }, token)).status).toBe(409);
    expect((await call(live)).status).toBe(404);
    expect(await (await call("/sitemap.xml")).text()).not.toContain("/pages/our-story");
    expect((await call(`${page}/publication`, "PATCH", { action: "publish", revision: 1 }, token)).status).toBe(403);
    editor.permissions.push("content:publish");
    expect((await call(`${page}/publication`, "PATCH", { action: "publish", revision: 1 }, token)).status).toBe(200);
    const response = await call(live);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect((await response.json()).data).toEqual({ slug: "our-story", ...draft, publishedAt: expect.any(String) });
    expect(await (await call("/sitemap.xml")).text()).toContain("/pages/our-story");
    expect((await call(page, "PUT", { ...draft, body: "Next draft stays private.", revision: 2 }, token)).status).toBe(200);
    expect((await call(`${page}/publication`, "PATCH", { action: "publish", revision: 2 }, token)).status).toBe(409);
    expect((await (await call(live)).json()).data.body).toBe(draft.body);
    expect((await call(`${page}/publication`, "PATCH", { action: "unpublish", revision: 3 }, token)).status).toBe(200);
    expect((await call(live)).status).toBe(404);
    expect(await (await call("/sitemap.xml")).text()).not.toContain("/pages/our-story");
    expect((await call(`${page}/publication`, "PATCH", { action: "archive", revision: 4 }, token)).status).toBe(200);
    expect((await call(page, "GET", undefined, token)).status).toBe(404);
  } finally { if (server) await new Promise<void>(resolve => server!.close(() => resolve())); }
});

it("publishes the scheduled snapshot at the intended time and keeps it live when scheduling another version", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2030-10-01T09:00:00Z"));
  const pages = new ContentPages();
  try {
    const page = await pages.create({ ...draft, slug: "lookbook" }, "actor");
    const scheduled = await pages.publish(page.slug, { action: "schedule", revision: page.revision, scheduledAt: "2030-10-01T10:00:00.000Z" }, "actor");
    const edit = await pages.edit(page.slug, { ...draft, revision: scheduled.revision, body: "A later private revision." }, "actor");
    expect(await pages.getPublic(page.slug)).toBeNull();
    vi.setSystemTime(new Date("2030-10-01T10:00:00Z"));
    expect((await pages.getPublic(page.slug))?.body).toBe(draft.body);
    const later = await pages.publish(page.slug, { action: "schedule", revision: edit.revision, scheduledAt: "2030-10-01T11:00:00.000Z" }, "actor");
    expect((await pages.getPublic(page.slug))?.body).toBe(draft.body);
    await pages.publish(page.slug, { action: "cancel-schedule", revision: later.revision }, "actor");
    vi.setSystemTime(new Date("2030-10-01T11:00:00Z"));
    expect((await pages.getPublic(page.slug))?.body).toBe(draft.body);
  } finally { vi.useRealTimers(); }
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("persists published snapshots and arbitrates concurrent edits across CMS instances", async () => {
  const db = new PrismaClient();
  const slug = `cms-test-${randomUUID()}`;
  const first = new ContentPages(db), second = new ContentPages(db);
  const user = await db.user.create({ data: { name: "Content fixture", email: `${slug}@example.com` } });
  try {
    const page = await first.create({ ...draft, slug }, user.id);
    expect(await second.getPublic(slug)).toBeNull();
    const published = await first.publish(slug, { action: "publish", revision: page.revision }, user.id);
    const results = await Promise.allSettled([
      first.edit(slug, { ...draft, body: "First edit", revision: published.revision }, user.id),
      second.edit(slug, { ...draft, body: "Second edit", revision: published.revision }, user.id),
    ]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(results.find(result => result.status === "rejected")).toMatchObject({ reason: { code: "PAGE_CHANGED" } });
    expect((await second.getPublic(slug))?.body).toBe(draft.body);
    const record = await db.storePage.findUniqueOrThrow({ where: { slug } });
    expect(await db.auditLog.count({ where: { resource: "store_page", resourceId: record.id } })).toBe(3);
  } finally {
    const record = await db.storePage.findUnique({ where: { slug }, select: { id: true } });
    if (record) await db.auditLog.deleteMany({ where: { resource: "store_page", resourceId: record.id } });
    await db.storePage.deleteMany({ where: { slug } });
    await db.user.delete({ where: { id: user.id } });
    await db.$disconnect();
  }
});
