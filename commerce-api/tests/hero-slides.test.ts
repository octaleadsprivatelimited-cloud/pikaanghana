import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import sharp from "sharp";
import { afterAll, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { publicHeroSlidesPath, publicStyleImagesPath } from "../src/hero-slide-contract.js";
import { styleGalleryKey, heroSlidesLockKey, type StorefrontHeroSlides } from "../src/hero-slides.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";
import { defaultStorefrontConfig, storefrontConfigSchema, storefrontSettingKey } from "../src/storefront-config.js";
import { blankStoreTheme } from "../src/store-theme-contract.js";
import { storeThemeSchema } from "../src/store-theme.js";

const adminPath = "/api/v1/admin/hero-slides";
const fixture = vi.hoisted(() => {
  const previous = process.env.STORE_ADMIN_EMAIL;
  const email = `hero-owner-${Math.random().toString(16).slice(2)}@example.test`;
  process.env.STORE_ADMIN_EMAIL = email;
  return { email, previous };
});
afterAll(() => {
  if (fixture.previous === undefined) delete process.env.STORE_ADMIN_EMAIL;
  else process.env.STORE_ADMIN_EMAIL = fixture.previous;
});

it("keeps dedicated hero image URLs out of retained theme revisions", () => {
  const href = `${publicHeroSlidesPath}/${randomUUID()}/image`;
  const slide = { image: "/images/sample.png", mobileImage: "", alt: "Example", heading: "Example", body: "", eyebrow: "", link: null };
  expect(storeThemeSchema.safeParse({ ...blankStoreTheme, slides: [slide] }).success).toBe(true);
  for (const managedImage of [href.replace(publicHeroSlidesPath, publicStyleImagesPath), href, `https://store.example.test${href}`, `https://store.example.test${href.replace("/hero-slides/", "/%68ero-slides/")}`]) {
    expect(storeThemeSchema.safeParse({ ...blankStoreTheme, slides: [{ ...slide, image: managedImage }] }).success).toBe(false);
    expect(storefrontConfigSchema.safeParse({ ...defaultStorefrontConfig, logoUrl: managedImage }).success).toBe(false);
  }
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("publishes optimized hero slides and permanently removes only their dedicated database rows", async () => {
  const databaseUrl = process.env.DATABASE_URL!;
  expect(["127.0.0.1", "localhost", "[::1]"]).toContain(new URL(databaseUrl).hostname);
  const persistence = new PrismaPersistence(), db = persistence.db;
  const hostname = `hero-${randomUUID()}.example.test`, tenant = `other-${randomUUID()}.example.test`;
  const editorId = randomUUID(), customerId = randomUUID(), roleId = randomUUID();
  const origin = `https://${hostname}`, tenantOrigin = `https://${tenant}`;
  const config: AppConfig = {
    NODE_ENV: "test", PORT: 0, DATABASE_URL: databaseUrl, USE_DATABASE: true,
    JWT_SECRET: "hero-fixture-auth-key-at-least-32-bytes", JWT_REFRESH_SECRET: "hero-fixture-refresh-key-at-least-32-bytes",
    INTEGRATION_ENCRYPTION_KEY: "hero-fixture-vault-key-at-least-32-bytes",
    CORS_ORIGINS: `${origin},${tenantOrigin}`, TRUST_PROXY: "", UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://127.0.0.1:4020/uploads",
  };
  let server: Server | undefined;
  try {
    const wildcard = await db.permission.upsert({ where: { key: "*" }, create: { key: "*" }, update: {} });
    await db.user.createMany({ data: [
      { id: editorId, name: "Hero test owner", email: fixture.email, role: "ADMIN" },
      { id: customerId, name: "Demo customer", email: `customer-${customerId}@example.test`, role: "CUSTOMER" },
    ] });
    await db.role.create({ data: { id: roleId, name: `hero-${roleId}`, assignments: { create: { userId: editorId } }, permissions: { create: { permissionId: wildcard.id } } } });
    await db.setting.createMany({ data: [hostname, tenant].map(primaryDomain => ({
      key: storefrontSettingKey(primaryDomain), value: { ...defaultStorefrontConfig, primaryDomain },
    })) });
    const site = await createApp({ config, persistence });
    server = site.app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server!.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const editorToken = signAccessToken({ sub: editorId, role: "ADMIN", permissions: ["*"] }, config.JWT_SECRET);
    const customerToken = signAccessToken({ sub: customerId, role: "CUSTOMER", permissions: [] }, config.JWT_SECRET);
    const request = (route: string, { method = "GET", body, token, selectedOrigin = origin, headers }: {
      method?: string; body?: Record<string, unknown> | FormData; token?: string; selectedOrigin?: string; headers?: Record<string, string>;
    } = {}) => fetch(base + route, {
      method, headers: { Origin: selectedOrigin, ...(token && { Authorization: `Bearer ${token}` }),
        ...(body && !(body instanceof FormData) && { "content-type": "application/json" }), ...headers },
      signal: AbortSignal.timeout(8_000),
      ...(body && { body: body instanceof FormData ? body : JSON.stringify(body) }),
    });
    const data = async (response: Response, status = 200): Promise<StorefrontHeroSlides> => {
      expect(response.headers.get("Cache-Control")).toContain("no-store");
      const json = await response.json();
      expect(response.status, JSON.stringify(json)).toBe(status);
      return json.data;
    };
    const photo = await sharp({ create: { width: 2200, height: 900, channels: 3, background: "#622f2e" } }).png().toBuffer();
    const upload = (alt: string, options?: { token?: string; file?: Buffer; target?: string }) => {
      const body = new FormData();
      body.set("alt", alt);
      body.set("image", new Blob([new Uint8Array(options?.file ?? photo)], { type: "image/png" }), "test-hero.png");
      return request(options?.target ?? adminPath, { method: "POST", body, token: options?.token ?? editorToken });
    };
    const patch = (route: string, body: Record<string, unknown>, token = editorToken) => request(route, { method: "PATCH", token, body });
    const remove = (id: string, token = editorToken) => request(`${adminPath}/${id}`, { method: "DELETE", token });

    expect((await request(adminPath)).status).toBe(401);
    expect((await request(adminPath, { token: customerToken })).status).toBe(403);
    expect((await upload("Unauthorized image", { token: customerToken })).status).toBe(403);
    expect((await upload("Invalid bytes", { file: Buffer.from("unsupported image") })).status).toBe(415);
    expect((await upload("Empty file", { file: Buffer.alloc(0) })).status).toBe(415);
    expect((await upload(" ")).status).toBe(400);
    expect(await db.heroSlide.count({ where: { hostname } })).toBe(0);
    const first = (await data(await upload("First hero"), 201)).slides[0]!;
    const { slides } = await data(await upload("Second hero"), 201);
    const second = slides[1]!;
    expect(Object.keys(first).sort()).toEqual(["alt", "id", "imageUrl"]);
    expect(await site.readHeroSlides(hostname)).toEqual({ slides });
    expect((await data(await request(publicHeroSlidesPath, { selectedOrigin: tenantOrigin }))).slides).toEqual([]);
    expect((await request(first.imageUrl, { selectedOrigin: tenantOrigin })).status).toBe(404);

    const style = "/api/v1/admin/style-images";
    const saveStyle = (previousId?: string, bytes = photo) => {
      const body = new FormData();
      body.set("alt", "Collection image");
      if (previousId) body.set("previousId", previousId);
      body.set("image", new Blob([new Uint8Array(bytes)], { type: "image/png" }), "collection.png");
      return request(style + "/kurtas", { method: "POST", body, token: editorToken });
    };
    expect((await request(style, { token: customerToken })).status).toBe(403);
    expect((await upload("Forbidden", { target: style + "/kurtas", token: customerToken })).status).toBe(403);
    expect((await saveStyle()).status).toBe(200);
    const styles = await site.readStyleImages(hostname);
    const original = styles.images[0]!;
    expect(original.slot).toBe("kurtas");
    expect((await (await request(publicStyleImagesPath)).json()).data).toEqual(styles);
    expect((await (await request(style, { token: editorToken })).json()).data).toEqual(styles);
    expect((await request(original.imageUrl, { selectedOrigin: tenantOrigin })).status).toBe(404);
    expect((await saveStyle(original.id, Buffer.from("invalid"))).status).toBe(415);
    expect((await request(original.imageUrl)).status).toBe(200);
    const race = await Promise.all([saveStyle(original.id), saveStyle(original.id)]);
    expect(race.map(item => item.status).sort()).toEqual([200, 409]);
    const latest = (await site.readStyleImages(hostname)).images[0]!;
    expect(latest.id).not.toBe(original.id);
    expect(await db.heroSlide.findUnique({ where: { id: original.id } })).toBeNull();
    expect((await request(original.imageUrl)).status).toBe(404);
    expect((await request(latest.imageUrl)).status).toBe(200);
    const deleteStyle = (id: string) => request(style + "/kurtas/" + id, { method: "DELETE", token: editorToken });
    expect((await deleteStyle(original.id)).status).toBe(409);
    expect((await deleteStyle(latest.id)).status).toBe(200);
    expect((await request(latest.imageUrl)).status).toBe(404);
    expect(await site.readStyleImages(hostname)).toEqual({ images: [] });
    expect(await site.readHeroSlides(hostname)).toEqual({ slides });

    const file = await request(first.imageUrl);
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toMatch(/^image\/webp/);
    expect(file.headers.get("Cache-Control")).toContain("no-store");
    expect(file.headers.has("ETag")).toBe(false);
    expect(file.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const optimized = await sharp(Buffer.from(await file.arrayBuffer())).metadata();
    expect(optimized).toMatchObject({ width: 2048, format: "webp" });
    expect(optimized.exif).toBeUndefined();
    expect((await request(first.imageUrl, { headers: { "If-None-Match": "*" } })).status).toBe(200);

    expect((await patch(adminPath, { ids: [second.id, second.id] })).status).toBe(400);
    expect((await patch(adminPath, { ids: [second.id] })).status).toBe(409);
    expect((await patch(`${adminPath}/${first.id}`, { alt: "Blocked edit" }, customerToken)).status).toBe(403);
    const reordered = await data(await patch(adminPath, { ids: [second.id, first.id] }));
    expect(reordered.slides.map(slide => slide.id)).toEqual([second.id, first.id]);
    const edit = await data(await patch(`${adminPath}/${first.id}`, { alt: " Updated hero " }));
    expect(edit.slides[1]!.alt).toBe("Updated hero");
    const replacement = (await data(await upload("Replacement hero", { target: `${adminPath}/${second.id}/image` }))).slides[0]!;
    expect(replacement.id).not.toBe(second.id);
    expect(await db.heroSlide.findUnique({ where: { id: second.id } })).toBeNull();
    expect((await request(second.imageUrl)).status).toBe(404);
    expect((await request(replacement.imageUrl)).status).toBe(200);

    expect((await remove(first.id, customerToken)).status).toBe(403);
    expect((await data(await remove(first.id))).slides).toEqual([replacement]);
    expect((await data(await remove(first.id))).slides).toEqual([replacement]);
    expect(await db.heroSlide.findUnique({ where: { id: first.id } })).toBeNull();
    const removed = await request(first.imageUrl, { headers: { "If-None-Match": "*" } });
    expect(removed.status).toBe(404);
    expect(removed.headers.get("Cache-Control")).toContain("no-store");
    expect((await data(await remove(replacement.id))).slides).toEqual([]);
    expect(await db.heroSlide.count({ where: { hostname } })).toBe(0);
    const events = await db.auditLog.findMany({ where: { userId: editorId, resource: "hero_slider" } });
    expect(events.some(event => event.action === "hero_slider.deleted")).toBe(true);
    expect(events.every(event => event.resourceId === null && event.before === null && event.after === null)).toBe(true);
  } finally {
    if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server!.close(() => resolve())); }
    await db.heroSlide.deleteMany({ where: { hostname: { in: [hostname, tenant, styleGalleryKey(hostname)] } } });
    await db.setting.deleteMany({ where: { key: { in: [storefrontSettingKey(hostname), storefrontSettingKey(tenant), heroSlidesLockKey(hostname)] } } });
    await db.auditLog.deleteMany({ where: { userId: editorId } });
    await db.role.deleteMany({ where: { id: roleId } });
    await db.user.deleteMany({ where: { id: { in: [editorId, customerId] } } });
    await persistence.disconnect();
  }
}, 60_000);
