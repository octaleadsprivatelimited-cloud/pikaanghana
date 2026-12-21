import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import type { Server } from "node:http";
import sharp from "sharp";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { listBlogPosts } from "../src/local-content-workspace.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";
import { blankStoreTheme } from "../src/store-theme-contract.js";

const ownerEmail = vi.hoisted(() => {
  const original = process.env.STORE_ADMIN_EMAIL;
  const email = `local-cms-${Math.random().toString(16).slice(2)}@example.test`;
  process.env.STORE_ADMIN_EMAIL = email;
  return { original, email };
});
const enabled = process.env.RUN_DB_TESTS === "1";
const fixture = `cms-${randomUUID().slice(0, 12)}`;
const actor = randomUUID(), customer = randomUUID(), stranger = randomUUID(), roleId = randomUUID();
const themeKey = "store-theme:v1";
const preferenceKeys = [themeKey, "commerce:local-approval-policy"];
let persistence: PrismaPersistence, server: Server, base: string;
let originalSettings: Awaited<ReturnType<PrismaPersistence["db"]["setting"]["findMany"]>> = [];
const testTokens = new Map<string, string>();
const pages = "/admin/content/pages";
const theme = "/admin/content/theme";
const journal = "/storefront/journal";

beforeAll(async () => {
  if (!enabled) return;
  persistence = new PrismaPersistence();
  const { db } = persistence;
  const config = loadConfig({
    ...process.env, NODE_ENV: "test", USE_DATABASE: "true",
    JWT_SECRET: "local-cms-fixture-access-secret-32-chars",
    JWT_REFRESH_SECRET: "local-cms-fixture-refresh-secret-32-chars",
    INTEGRATION_ENCRYPTION_KEY: "local-cms-fixture-encryption-key-32-chars",
  });
  originalSettings = await db.setting.findMany({ where: { key: { in: preferenceKeys } } });
  const wildcard = await db.permission.upsert({ where: { key: "*" }, create: { key: "*" }, update: {} });
  await db.user.createMany({ data: [
    { id: actor, name: "CMS test owner", email: ownerEmail.email, role: "ADMIN" },
    { id: customer, name: "CMS customer fixture", email: `${fixture}-customer@example.test`, role: "CUSTOMER", verifiedAt: new Date() },
    { id: stranger, name: "Unrelated fixture", email: `${fixture}-stranger@example.test`, role: "CUSTOMER", verifiedAt: new Date() },
  ] });
  await db.role.create({ data: { id: roleId, name: fixture, assignments: { create: { userId: actor } }, permissions: { create: { permissionId: wildcard.id } } } });
  for (const subject of [actor, customer, stranger]) {
    const isOwner = subject === actor;
    testTokens.set(subject, signAccessToken({ sub: subject, role: isOwner ? "ADMIN" : "CUSTOMER", permissions: isOwner ? ["*"] : [] }, config.JWT_SECRET));
  }
  const { app } = await createApp({ config, persistence });
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;
});

afterAll(async () => {
  try {
    if (!enabled || !persistence) return;
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    const { db } = persistence;
    await db.auditLog.deleteMany({ where: { userId: { in: [actor, customer, stranger] } } });
    await db.storePage.deleteMany({ where: { slug: { startsWith: fixture } } });
    await db.review.deleteMany({ where: { userId: customer } });
    await db.order.deleteMany({ where: { userId: customer } });
    await db.product.deleteMany({ where: { slug: fixture } });
    await db.category.deleteMany({ where: { slug: fixture } });
    const originalTheme = originalSettings.find(setting => setting.key === themeKey)?.value as { revision: number } | undefined;
    await db.storeThemeVersion.deleteMany({ where: { themeKey, ...(originalTheme ? { revision: { gt: originalTheme.revision } } : {}) } });
    const templates = await db.setting.findMany({ where: { key: { startsWith: "store-theme-template:" }, value: { path: "$.title", equals: fixture } }, select: { key: true } });
    await db.setting.deleteMany({ where: { key: { in: templates.map(item => item.key) } } });
    for (const key of preferenceKeys) {
      const original = originalSettings.find(setting => setting.key === key);
      if (original) {
        const value = JSON.parse(JSON.stringify(original.value));
        await db.setting.upsert({ where: { key }, create: { ...original, value }, update: { value, updatedAt: original.updatedAt } });
      } else await db.setting.deleteMany({ where: { key } });
    }
    await db.role.deleteMany({ where: { id: roleId } });
    await db.user.deleteMany({ where: { id: { in: [actor, customer, stranger] } } });
    await db.$disconnect();
  } finally {
    if (ownerEmail.original === undefined) delete process.env.STORE_ADMIN_EMAIL;
    else process.env.STORE_ADMIN_EMAIL = ownerEmail.original;
  }
});

async function request(path: string, method = "GET", body?: unknown, user?: string, extraHeaders?: Record<string, string>) {
  const form = body instanceof FormData;
  return fetch(base + path, { method, headers: {
    ...(user && { authorization: `Bearer ${testTokens.get(user)}` }),
    ...(body !== undefined && !form && { "content-type": "application/json" }), ...extraHeaders,
  }, ...(body !== undefined && { body: form ? body : JSON.stringify(body) }) });
}
async function checked(path: string, status = 200, method = "GET", body?: unknown, user?: string) {
  const response = await request(path, method, body, user), envelope = await response.json();
  expect(response.status, JSON.stringify(envelope)).toBe(status);
  return status < 400 ? envelope.data : envelope.error;
}
const textBlock = { id: randomUUID(), kind: "TEXT", heading: "Product details", text: "Reusable section copy", image: "", alt: "", href: "" };
const linkBlock = { id: randomUUID(), kind: "LINK", heading: "Explore clothes", text: "", image: "", alt: "", href: "/shop" };
const draft = { title: "Local journal fixture", body: "A synthetic fixture for journal and page templates.", seoTitle: "Local SEO title", seoDescription: "Discover a local journal fixture.",
  blog: { category: fixture, tags: ["fabrics", "care"], excerpt: "How to care for your fabrics. कपड़े की देखभाल।", allowComments: true }, blocks: [textBlock, linkBlock] };

it.skipIf(!enabled)("publishes ordered page layouts and journal SEO, filters live tags, restores drafts and moderates comments", async () => {
  const slug = fixture, page = `${pages}/${slug}`, publicPage = `/storefront/pages/${slug}`;
  const saved = await checked(pages, 201, "POST", { ...draft, slug }, actor);
  expect(saved.content).toMatchObject(draft);
  expect((await checked(journal + `?category=${fixture}`)).items).toEqual([]);
  await checked(publicPage, 404);
  await checked(page + "/publication", 200, "PATCH", { action: "publish", revision: saved.revision }, actor);
  expect(await checked(publicPage)).toMatchObject({ ...draft, slug, publishedAt: expect.any(String) });
  const filtered = journal + `?category=${fixture}&tag=fabrics`;
  expect((await checked(filtered)).items).toMatchObject([{ slug, blog: draft.blog }]);
  expect((await checked(journal + `?category=${fixture}`)).items).toMatchObject([{ slug, blog: draft.blog }]);
  expect((await checked(journal + `?category=${fixture}&tag=fabric`)).items).toEqual([]);
  expect((await checked(journal + `?category=${fixture}&tag=unmatched`)).items).toEqual([]);
  const comments = journal + `/${slug}/comments`;
  await checked(comments, 401, "POST", { body: "Does this work?" });
  const comment = await checked(comments, 201, "POST", { body: "Testing a customer comment." }, customer);
  expect(await checked(comments, 201, "POST", { body: "Testing a customer comment." }, customer)).toEqual(comment);
  expect((await checked(comments)).comments).toEqual([]);
  const queue = await checked("/admin/content/comments", 200, "GET", undefined, actor);
  expect(queue.items).toContainEqual(expect.objectContaining({ id: comment.id, revision: 0 }));
  await checked("/admin/content/comments/" + comment.id, 403, "PATCH", { revision: 0, action: "APPROVED" }, stranger);
  await checked("/admin/content/comments/" + comment.id, 200, "PATCH", { revision: 0, action: "APPROVED" }, actor);
  await checked("/admin/content/comments/" + comment.id, 409, "PATCH", { revision: 0, action: "REJECTED" }, actor);
  expect((await checked(comments)).comments).toEqual([{ id: comment.id, body: "Testing a customer comment.", createdAt: expect.any(String) }]);
  const next = await checked(page, 200, "PUT", { ...draft, revision: 2, title: "Draft category change", blocks: [linkBlock, textBlock], blog: { ...draft.blog, category: "other", tags: ["other"] } }, actor);
  const scheduledAt = new Date(Date.now() + 60_000);
  const scheduled = await checked(page + "/publication", 200, "PATCH", { action: "schedule", revision: next.revision, scheduledAt: scheduledAt.toISOString() }, actor);
  expect((await checked(filtered)).items).toHaveLength(1);
  expect((await listBlogPosts(persistence.db, { page: 1, category: "other", tag: "other" }, new Date(scheduledAt.getTime() + 25))).items)
    .toContainEqual(expect.objectContaining({ slug, title: "Draft category change" }));
  const restored = await checked(page + "/restore", 200, "POST", { revision: scheduled.revision, sourceRevision: 2, copy: "published" }, actor);
  expect(restored.content).toMatchObject(draft);
  expect((await checked(filtered)).items).toHaveLength(1);
  expect((await checked(page + "/versions", 200, "GET", undefined, actor)).versions.map((row: { action: string }) => row.action)).toEqual([
    "content.restore_draft", "content.schedule", "content.edit", "content.publish", "content.create",
  ]);
});

it.skipIf(!enabled)("duplicates and installs a theme privately, keeps live content stable, and rolls back an exact theme version", async () => {
  const initial = await checked(theme, 200, "GET", undefined, actor);
  const design = { ...blankStoreTheme, design: { ...blankStoreTheme.design, accent: "#622F2E", density: "compact" } };
  const saved = await checked(theme, 200, "PUT", { revision: initial.revision, theme: design }, actor);
  const duplicate = await checked(theme + "/templates", 201, "POST", { revision: saved.revision, title: fixture }, actor);
  expect(await checked(theme + "/templates", 200, "GET", undefined, actor)).toContainEqual(duplicate);
  const cleared = await checked(theme, 200, "PUT", { revision: saved.revision, theme: blankStoreTheme }, actor);
  await checked(theme + "/install", 409, "POST", { revision: saved.revision, id: duplicate.id }, actor);
  const installed = await checked(theme + "/install", 200, "POST", { revision: cleared.revision, id: duplicate.id }, actor);
  expect(installed.draft).toEqual(design);
  expect(await checked("/storefront/theme")).toEqual(initial.published);
  await checked(theme + "/publication", 403, "PATCH", { revision: installed.revision, action: "publish" }, customer);
  const live = await checked(theme + "/publication", 200, "PATCH", { revision: installed.revision, action: "publish" }, actor);
  expect(await checked("/storefront/theme")).toEqual(design);
  expect((await checked(theme + "/restore", 200, "POST", { revision: live.revision, sourceRevision: cleared.revision, copy: "draft" }, actor)).draft).toEqual(blankStoreTheme);
  expect(await checked("/storefront/theme")).toEqual(design);
  expect((await checked(theme + "/versions", 200, "GET", undefined, actor)).versions.slice(0, 3).map((row: { action: string }) => row.action)).toEqual(["restore_draft", "publish", "install_draft"]);
});

it.skipIf(!enabled)("uploads verified customer photo and video, protects pending files, and exposes only the version staff approved", async () => {
  const { db } = persistence;
  const category = await db.category.create({ data: { name: "Synthetic review category", slug: fixture } });
  const product = await db.product.create({ data: { name: "Synthetic review product", slug: fixture, categoryId: category.id, status: "ACTIVE", description: "Synthetic catalog record for local tests" } });
  const variant = await db.productVariant.create({ data: { productId: product.id, sku: fixture, title: "Default", price: 100, mrp: 120, weightGrams: 100, attributes: {} } });
  await db.order.create({ data: { number: fixture, idempotencyKey: fixture, subtotal: 100, tax: 0, shipping: 0, total: 100, addressSnapshot: {}, status: "DELIVERED", userId: customer,
    items: { create: { variantId: variant.id, name: product.name, sku: variant.sku, attributes: {}, unitPrice: 100, quantity: 1, tax: 0 } } } });
  const reviews = `/catalog/products/${product.id}/reviews`, review = await checked(reviews + "/mine", 200, "PUT", { title: "A synthetic review", body: "Only a verified local customer can attach media.", rating: 5 }, customer);
  const media = `/catalog/reviews/${review.id}/media`, moderate = `/admin/reviews/${review.id}`;
  const photo = await sharp({ create: { width: 32, height: 48, channels: 3, background: "#622F2E" } }).png().toBuffer();
  const video = await readFile(new URL("./fixtures/review-sample.mp4", import.meta.url));
  function upload(content: Uint8Array, type: string, caption: string) {
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(content)], { type }), "attachment");
    form.set("caption", caption);
    return form;
  }
  await checked(media, 404, "POST", upload(photo, "image/png", "Fabric detail"), stranger);
  await checked(media, 415, "POST", upload(Buffer.from("<html>bad file</html>"), "video/mp4", "Invalid video"), customer);
  const image = await checked(media, 201, "POST", upload(photo, "image/png", "Fabric detail"), customer);
  expect(image.kind).toBe("PHOTO");
  expect(await checked(media, 201, "POST", upload(photo, "image/png", "Duplicate file"), customer)).toEqual(image);
  const movie = await checked(media, 201, "POST", upload(video, "video/mp4", "Short fabric video"), customer);
  expect(movie.kind).toBe("VIDEO");
  expect((await checked(reviews)).rows).toEqual([]);
  await checked(`${media}/${movie.id}`, 404);
  await checked(`${media}/${movie.id}/mine`, 404, "GET", undefined, stranger);
  expect((await request(`${media}/${movie.id}/mine`, "GET", undefined, customer)).headers.get("content-type")).toBe("video/mp4");
  expect((await request(`${moderate}/media/${image.id}`, "GET", undefined, actor)).headers.get("content-type")).toBe("image/webp");
  await checked(moderate, 409, "PATCH", { status: "APPROVED", mediaIds: [image.id] }, actor);
  await checked(moderate, 200, "PATCH", { status: "APPROVED", mediaIds: [image.id, movie.id] }, actor);
  expect((await checked(reviews)).rows).toMatchObject([{ id: review.id, media: [image, movie] }]);
  const streamed = await request(`${media}/${movie.id}`, "GET", undefined, undefined, { range: "bytes=0-127" });
  expect(streamed.status).toBe(206);
  expect(streamed.headers.get("content-range")).toBe(`bytes 0-127/${video.length}`);
  expect(Buffer.from(await streamed.arrayBuffer())).toEqual(video.subarray(0, 128));
  await checked(`${media}/${movie.id}`, 200, "DELETE", undefined, customer);
  await checked(`${media}/${movie.id}`, 404);
  expect((await checked(reviews)).rows).toMatchObject([{ media: [image] }]);
});

it.skipIf(!enabled)("generates a safe external buy button for a published variant and rechecks catalog visibility at render time", async () => {
  const { db } = persistence;
  const slug = fixture + "-embed";
  const category = await db.category.create({ data: { name: "Embed fixture category", slug } });
  try {
    const product = await db.product.create({ data: { name: "Linen <test> & cotton", slug, categoryId: category.id, status: "ACTIVE", description: "Synthetic buy button product" } });
    const variant = await db.productVariant.create({ data: { productId: product.id, sku: slug, title: "S <L>", price: 100, mrp: 120, weightGrams: 100, attributes: {} } });
    const admin = "/admin/content/buy-buttons";
    const origin = "http://localhost:8080";
    const input = { origin, productId: product.id, variantId: variant.id };
    await checked(admin, 403, "POST", input, stranger);
    await checked(admin, 400, "POST", { ...input, origin: "https://example.test" }, actor);
    await checked(admin, 400, "POST", { ...input, origin: origin + "/?frame=anything" }, actor);
    await checked(admin, 404, "POST", { ...input, variantId: randomUUID() }, actor);
    const snippets = await checked(admin, 200, "POST", input, actor);
    expect(snippets.link).toContain(`/product/${slug}?variant=${variant.id}`);
    expect(snippets.link).toContain("Linen &lt;test&gt; &amp; cotton");
    expect(snippets.embed).toContain('sandbox="allow-top-navigation-by-user-activation"');
    const src = new URL(/src="([^"]+)"/.exec(snippets.embed)![1]!);
    const path = src.pathname.replace("/api/v1", "");
    const frame = await request(path);
    expect(frame.status).toBe(200);
    expect(frame.headers.get("content-security-policy")).toContain(`frame-ancestors ${origin};`);
    expect(frame.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(frame.headers.get("x-frame-options")).toBeNull();
    expect(frame.headers.get("set-cookie")).toBeNull();
    expect(frame.headers.get("cache-control")).toBe("no-store");
    expect(await frame.text()).toContain("S &lt;L&gt;");
    const tampered = path.slice(0, -1) + (path.endsWith("A") ? "B" : "A");
    await checked(tampered, 404);
    await db.product.update({ where: { id: product.id }, data: { status: "DRAFT" } });
    await checked(path, 404);
  } finally {
    await db.product.deleteMany({ where: { slug } });
    await db.category.delete({ where: { id: category.id } });
  }
});
