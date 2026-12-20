import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { PrismaClient } from "@prisma/client";
import { afterEach, expect, it } from "vitest";
import sharp from "sharp";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { signAccessToken } from "../src/security.js";
import { blankStoreTheme, parseThemeHtml, type StoreTheme } from "../src/store-theme-contract.js";
import { StoreThemeRepository, readThemeReviews, storeThemeSchema } from "../src/store-theme.js";
import { buildSitemap } from "../src/catalog-discovery.js";
import type { MediaStorage } from "../src/media-storage.js";

const theme: StoreTheme = {
  ...blankStoreTheme,
  header: [{ label: "Clothing", href: "/shop", groups: [{ title: "Browse", links: [{ label: "Dresses", href: "/shop?category=Dresses" }] }] }],
  footer: [{ title: "Company", links: [{ label: "FAQ", href: "/pages/faq" }] }],
  slides: [
    { image: "/images/hero.png", mobileImage: "/images/hero-mobile.png", alt: "Rose kurta", heading: "The rose edit", body: "", eyebrow: "", link: null },
    { image: "/images/hero-two.png", mobileImage: "", alt: "Indigo kurta", heading: "Indigo for every day", body: "", eyebrow: "", link: { label: "Shop", href: "/shop" } },
  ],
  sections: [{ kind: "html", id: "values", heading: "Materials", body: "<p>Made with <strong>cotton</strong>.</p>", media: "", caption: "", selections: [], link: null }],
};
const config = loadConfig({
  NODE_ENV: "test", USE_DATABASE: "false", DATABASE_URL: "mysql://unused:unused@localhost/test",
  JWT_SECRET: "test-theme-access-secret-32-characters", JWT_REFRESH_SECRET: "test-theme-refresh-secret-32-characters",
  INTEGRATION_ENCRYPTION_KEY: "test-theme-encryption-key-32-characters",
});
let server: Server | undefined;
afterEach(async () => { if (server) await new Promise<void>(resolve => server!.close(() => resolve())); server = undefined; });

it("validates theme data, constrains links and renders a bounded formatting tree", () => {
  expect(storeThemeSchema.parse(theme)).toEqual(theme);
  for (const href of ["javascript:alert(1)", "//example.org", "/\\example.org", "/bad path"]) {
    expect(storeThemeSchema.safeParse({ ...theme, header: [{ ...theme.header[0], href }] }).success).toBe(false);
  }
  expect(storeThemeSchema.safeParse({ ...theme, slides: [{ ...theme.slides[0], image: "file:///etc/passwd" }] }).success).toBe(false);
  expect(parseThemeHtml("<p>Made with <strong>cotton</strong>.</p>")).toEqual([
    { tag: "p", children: ["Made with ", { tag: "strong", children: ["cotton"] }, "."] },
  ]);
  for (const markup of ['<p onclick="text">hello</p>', "<script>bad</script>", "<p><strong></p></strong>", "<p><div>Invalid structure</div></p>", "<ul><div>Invalid list</div></ul>", "<img>", "<svg></svg>"]) {
    expect(parseThemeHtml(markup)).toBeNull();
  }
  expect(parseThemeHtml("&lt;script&gt;")).toEqual(["&lt;script&gt;"]);
});

it("lists the built-in About and FAQ and uses the CMS timestamp without duplicating their URLs", () => {
  const sitemap = buildSitemap([], "https://pikaanghana.com", "/sitemap.xml", [
    { path: "/pages/about", updated: "2030-02-03T15:04:05.000Z" },
  ])!;
  expect(sitemap.match(/<loc>https:\/\/pikaanghana\.com\/pages\/about<\/loc>/g)).toHaveLength(1);
  expect(sitemap).toContain("<loc>https://pikaanghana.com/pages/faq</loc>");
  expect(sitemap).toContain("/pages/about</loc><lastmod>2030-02-03T15:04:05.000Z</lastmod>");
});

it("keeps previews private and publishes the saved revision with independent permissions", async () => {
  const { app, store } = await createApp({ config, persistence: null });
  const admin = store.createUser({ name: "Content editor", email: "pikaanghana.admin.fixture@gmail.com", role: "ADMIN", permissions: ["content:read", "content:update"] });
  const token = signAccessToken({ sub: admin.id, role: "ADMIN", permissions: ["*"] }, config.JWT_SECRET);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server!.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const preview = "/api/v1/admin/content/theme", live = "/api/v1/storefront/theme";
  const request = (path: string, method = "GET", body?: unknown, auth = true) => fetch(base + path, {
    method, headers: { ...(auth ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  expect((await request(preview, "GET", undefined, false)).status).toBe(401);
  expect((await (await request(live)).json()).data).toBeNull();
  expect((await request(preview, "PUT", { theme, revision: 0 })).status).toBe(200);
  expect((await (await request(live)).json()).data).toBeNull();
  expect((await request(preview + "/publication", "PATCH", { action: "publish", revision: 1 })).status).toBe(403);
  admin.permissions.push("content:publish");
  expect((await request(preview + "/publication", "PATCH", { action: "publish", revision: 1 })).status).toBe(200);
  const result = await request(live, "GET", undefined, false);
  expect(result.headers.get("cache-control")).toContain("no-store");
  expect((await result.json()).data).toEqual(theme);
  expect((await request(preview, "PUT", { theme: blankStoreTheme, revision: 1 })).status).toBe(409);
  expect((await request(preview + "/publication", "PATCH", { action: "reset", revision: 2 })).status).toBe(200);
  expect((await (await request(live)).json()).data).toBeNull();
  expect((await (await request(preview)).json()).data.draft).toEqual(theme);
});

it("optimizes a real local upload and records a reusable thumbnail in the media library", async () => {
  const assets = new Map<string, Buffer>();
  const mediaStorage: MediaStorage = {
    status: { provider: "local", configured: true, uploadsEnabled: true, durable: false, connectivity: "not-tested", reason: null, retentionPolicy: "retain-published" },
    publicBaseUrl: "https://example.test/uploads", assertWritable() {},
    publicUrl: name => `https://example.test/uploads/${name}`,
    ownedName: () => null,
    async put(file) { assets.set(file.name, file.data); },
    async exists(name) { return assets.has(name); },
    async discardUnpublished(name) { assets.delete(name); },
  };
  const { app, store } = await createApp({ config, persistence: null, mediaStorage });
  const admin = store.createUser({ name: "Content editor", email: "pikaanghana.admin.fixture@gmail.com", role: "ADMIN", permissions: ["content:read", "content:update"] });
  const token = signAccessToken({ sub: admin.id, role: "ADMIN", permissions: ["*"] }, config.JWT_SECRET);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server!.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1/admin/content/theme/media`;
  const image = await sharp({ create: { width: 1800, height: 900, channels: 3, background: "#824b50" } }).png().toBuffer();
  const body = new FormData();
  body.set("alt", "Rose swatch");
  body.set("image", new Blob([new Uint8Array(image)], { type: "image/png" }), "swatch.png");
  const headers = { Authorization: `Bearer ${token}` };
  const uploaded = await fetch(base, { method: "POST", body, headers });
  expect(uploaded.status).toBe(201);
  const item = (await uploaded.json()).data;
  expect(item).toMatchObject({ width: 1600, height: 800, alt: "Rose swatch" });
  expect(assets.size).toBe(2);
  expect((await (await fetch(base + "?page=1", { headers })).json()).data.items).toEqual([item]);
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("stores one published snapshot and rejects concurrent writes with a stale revision", async () => {
  const db = new PrismaClient(), key = `store-theme:fixture:${randomUUID()}`;
  const fixture = await db.user.create({ data: { email: `theme-${randomUUID()}@example.test`, name: "Theme fixture" } });
  const one = new StoreThemeRepository(db, key), two = new StoreThemeRepository(db, key);
  try {
    const attempts = await Promise.allSettled([
      one.update(0, fixture.id, "draft", theme), two.update(0, fixture.id, "draft", theme),
    ]);
    expect(attempts.map(item => item.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await two.read()).published).toBeNull();
    await two.update(1, fixture.id, "publish");
    expect((await one.read()).published).toEqual(theme);
    expect(await db.auditLog.count({ where: { resource: "store_theme", userId: fixture.id } })).toBe(2);
  } finally {
    await db.auditLog.deleteMany({ where: { resource: "store_theme", userId: fixture.id } });
    await db.setting.deleteMany({ where: { key } });
    await db.user.delete({ where: { id: fixture.id } });
    await db.$disconnect();
  }
});


it.skipIf(process.env.RUN_DB_TESTS !== "1")("returns only approved reviews for the live catalog and omits buyer identity", async () => {
  const db = new PrismaClient(), fixture = randomUUID();
  const shopper = await db.user.create({ data: { email: `buyer-${fixture}@example.test`, name: "Private customer" } });
  const category = await db.category.create({ data: { slug: `theme-review-${fixture}`, name: "Review fixtures" } });
  try {
    const createProduct = (slug: string, status: string, reviewStatus: string) => db.product.create({ data: {
      categoryId: category.id, name: slug, slug, status, description: "Local review fixture",
      reviews: { create: { userId: shopper.id, rating: 5, body: "Local review fixture", status: reviewStatus } },
    } });
    const visible = await createProduct(`visible-${fixture}`, "ACTIVE", "APPROVED");
    const pending = await createProduct(`pending-${fixture}`, "ACTIVE", "PENDING");
    await createProduct(`draft-${fixture}`, "DRAFT", "APPROVED");
    const reviews = await readThemeReviews(db, [visible.id, pending.id]);
    expect(reviews).toEqual([{
      id: expect.any(String), productId: visible.id, productSlug: visible.slug, productName: visible.name,
      title: null, rating: 5, body: "Local review fixture",
    }]);
  } finally {
    await db.review.deleteMany({ where: { userId: shopper.id } });
    await db.product.deleteMany({ where: { categoryId: category.id } });
    await db.category.delete({ where: { id: category.id } });
    await db.user.delete({ where: { id: shopper.id } });
    await db.$disconnect();
  }
});
