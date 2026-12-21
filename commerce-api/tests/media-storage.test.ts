import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import { createServer, type Server } from "node:http";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { S3Client } from "@aws-sdk/client-s3";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig, type AppConfig } from "../src/config.js";
import { createMediaStorage, ownedMediaName, writeUnpublishedMedia } from "../src/media-storage.js";
import { convertProductImage } from "../src/image-upload.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";
import { CommerceStore, seedStore } from "../src/store.js";
import { storefrontSettingKey } from "../src/storefront-config.js";

const config: AppConfig = {
  NODE_ENV: "test", PORT: 4020, DATABASE_URL: "mysql://unused:unused@localhost/test", USE_DATABASE: false,
  JWT_SECRET: "test-access-secret-that-is-at-least-32-chars", JWT_REFRESH_SECRET: "test-refresh-secret-that-is-at-least-32-chars",
  INTEGRATION_ENCRYPTION_KEY: "test-encryption-key-that-is-at-least-32-chars", CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "",
  UPLOAD_DIR: "", PUBLIC_UPLOAD_BASE_URL: "https://cdn.store.test/pikaanghana",
};
const servers: Server[] = [];
let directory: string;
const image = () => sharp({ create: { width: 120, height: 160, channels: 4, background: "#622f2e" } }).png().toBuffer();
async function listen(server: Server) {
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test port");
  return `http://127.0.0.1:${address.port}`;
}
beforeEach(async () => { directory = await mkdtemp(path.join(os.tmpdir(), "pikaanghana-media-")); });
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))));
  await rm(directory, { recursive: true, force: true });
});

async function fakeS3() {
  const objects = new Map<string, Buffer>();
  const requests: Array<{ method: string; key: string; headers: import("node:http").IncomingHttpHeaders }> = [];
  let rejectPut: (key: string) => boolean = () => false;
  let rejectHead = false;
  const endpoint = await listen(createServer(async (req, res) => {
    const key = decodeURIComponent(new URL(req.url || "/", "http://storage.test").pathname);
    requests.push({ method: req.method!, key, headers: req.headers });
    const error = (status: number) => { res.writeHead(status, { "content-type": "application/xml" }); res.end("<Error><Code>AccessDenied</Code><Message>private-provider-body-secret</Message></Error>"); };
    if (req.method === "PUT") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      if (rejectPut(key)) return error(403);
      if (objects.has(key)) return error(412);
      objects.set(key, Buffer.concat(chunks));
      res.writeHead(200, { etag: '"fixture-etag"' }); res.end(); return;
    }
    if (req.method === "HEAD") {
      res.writeHead(rejectHead ? 403 : objects.has(key) ? 200 : 404); res.end(); return;
    }
    if (req.method === "GET") {
      const bytes = objects.get(key);
      if (!bytes) return error(404);
      res.writeHead(200, { "Content-Length": bytes.length }); res.end(bytes); return;
    }
    if (req.method === "DELETE") { objects.delete(key); res.writeHead(204); res.end(); return; }
    res.writeHead(405); res.end();
  }));
  return { endpoint, objects, requests,
    failPut(predicate: (key: string) => boolean) { rejectPut = predicate; },
    failHead(value: boolean) { rejectHead = value; },
    configuration: { ...config, UPLOAD_DIR: directory, MEDIA_STORAGE_PROVIDER: "s3" as const,
      S3_ENDPOINT: endpoint, S3_ACCESS_KEY: "pikaanghana-test-access", S3_SECRET_KEY: "pikaanghana-test-secret", S3_BUCKET: "pikaanghana-test-bucket" },
  };
}

async function worker(configuration: AppConfig, database?: { store: CommerceStore; settings: Map<string, unknown>; acknowledgementLost?: boolean }) {
  const store = database?.store || new CommerceStore();
  if (database) seedStore(store);
  const admin = store.createUser({ name: "Media administrator", email: "pikaanghana.admin.fixture@gmail.com", role: "ADMIN", permissions: ["*"] });
  const customer = store.createUser({ name: "Customer", email: `media-${crypto.randomUUID()}@example.test`, role: "CUSTOMER", permissions: [] });
  const persistence = database ? {
    connect: async () => {}, hydrate: async () => {},
    findAuthUser: async ({ id }: { id: string }) => store.users.get(id),
    getSetting: async (key: string) => database.settings.get(key) || null,
    refreshAdminProduct: async (_store: CommerceStore, id: string) => store.getProduct(id),
    saveSettings: async (entries: Array<{ key: string; value: unknown }>) => {
      for (const entry of entries) database.settings.set(entry.key, entry.value);
      if (database.acknowledgementLost) throw new Error("Simulated commit acknowledgement loss");
    },
    addProductMedia: async (input: { id: string; productId: string; url: string; alt: string; position: number }) => {
      store.getProduct(input.productId).media.push({ ...input, type: "IMAGE" });
      if (database.acknowledgementLost) throw new Error("Simulated commit acknowledgement loss");
    },
  } : null;
  const { app } = await createApp({ config: configuration, store, persistence: persistence as unknown as PrismaPersistence | null });
  const base = await listen(createServer(app));
  const token = signAccessToken({ sub: admin.id, role: admin.role, permissions: ["*"] }, config.JWT_SECRET);
  const customerToken = signAccessToken({ sub: customer.id, role: customer.role, permissions: ["*"] }, config.JWT_SECRET);
  const call = (route: string, init: RequestInit = {}) => fetch(base + route, { ...init, headers: { authorization: `Bearer ${token}`, ...init.headers } });
  const upload = async (route: string) => {
    const body = new FormData(); body.append("image", new Blob([new Uint8Array(await image())], { type: "image/png" }), "garment.png");
    const response = await call(route, { method: "POST", body });
    return { status: response.status, body: await response.json() };
  };
  return { store, admin, base, call, upload, token, customerToken };
}

describe("local and configured S3 image storage", () => {
  it("keeps the default disk path atomic, immutable and confined to generated keys", async () => {
    const storage = createMediaStorage({ ...config, UPLOAD_DIR: directory });
    const name = `${crypto.randomUUID()}.webp`;
    await writeUnpublishedMedia(storage, [{ name, data: Buffer.from("first"), contentType: "image/webp" }]);
    expect(storage.status).toMatchObject({ provider: "local", configured: true, uploadsEnabled: true, durable: false, connectivity: "not-tested" });
    await expect(storage.put({ name, data: Buffer.from("replacement"), contentType: "image/webp" })).rejects.toMatchObject({ code: "MEDIA_STORAGE_UNAVAILABLE" });
    expect(await readFile(path.join(directory, name), "utf8")).toBe("first");
    expect(await readdir(directory)).toEqual([name]);
    await expect(storage.discardUnpublished("../private.env")).rejects.toMatchObject({ code: "MEDIA_KEY_INVALID" });
    expect(ownedMediaName(`${config.PUBLIC_UPLOAD_BASE_URL}/%2e%2e%2f${name}`, config.PUBLIC_UPLOAD_BASE_URL)).toBeNull();
    expect(ownedMediaName(`https://other.test/pikaanghana/${name}`, config.PUBLIC_UPLOAD_BASE_URL)).toBeNull();
    await storage.discardUnpublished(name);
    expect(await storage.exists(name)).toBe(false);
  });

  it("stores actual processed image bytes with signed SDK requests and private-by-default object ownership", async () => {
    const s3 = await fakeS3();
    const storage = createMediaStorage(s3.configuration);
    expect(s3.requests).toEqual([]);
    const converted = await convertProductImage(await image(), storage);
    expect(converted.url).toMatch(/^https:\/\/cdn\.store\.test\/pikaanghana\/[a-f0-9-]+\.webp$/);
    expect(converted.thumbnailUrl).toContain("-thumb.webp");
    expect(s3.objects.size).toBe(2);
    for (const request of s3.requests) {
      expect(request.key).toMatch(/^\/pikaanghana-test-bucket\/pikaanghana\/[a-f0-9-]+(?:-thumb)?\.webp$/);
      expect(request.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=pikaanghana-test-access\//);
      expect(request.headers["if-none-match"]).toBe("*");
      expect(request.headers["content-type"]).toBe("image/webp");
      expect(request.headers["cache-control"]).toContain("immutable");
      expect(request.headers["x-amz-acl"]).toBeUndefined();
      expect((await sharp(s3.objects.get(request.key)!).metadata()).format).toBe("webp");
    }
    expect(await storage.exists(storage.ownedName(converted.url)!)).toBe(true);
    expect(await storage.exists(`${crypto.randomUUID()}.webp`)).toBe(false);
    s3.failHead(true);
    await expect(storage.exists(storage.ownedName(converted.url)!)).rejects.toMatchObject({ status: 503 });
    expect(storage.status.connectivity).toBe("not-tested");
  });

  it("rolls back only confirmed unpublished writes on a partial image upload failure", async () => {
    const s3 = await fakeS3(); s3.failPut(key => key.endsWith("-thumb.webp"));
    await expect(convertProductImage(await image(), createMediaStorage(s3.configuration))).rejects.toMatchObject({ status: 503, code: "MEDIA_STORAGE_UNAVAILABLE" });
    expect(s3.objects.size).toBe(0);
    expect(s3.requests.filter(request => request.method === "PUT")).toHaveLength(2);
    expect(s3.requests.filter(request => request.method === "DELETE")).toHaveLength(1);
    expect(s3.requests.find(request => request.method === "DELETE")!.key).not.toContain("-thumb.webp");
  });

  it("never uses machine credentials or endpoint configuration as an implicit S3 fallback", async () => {
    const s3 = await fakeS3();
    vi.stubEnv("AWS_ACCESS_KEY_ID", "other-account"); vi.stubEnv("AWS_SECRET_ACCESS_KEY", "other-secret"); vi.stubEnv("AWS_ENDPOINT_URL", "https://unrelated-account.test");
    vi.stubEnv("AWS_REGION", "other-region"); vi.stubEnv("AWS_SESSION_TOKEN", "other-session-token");
    const absent = createMediaStorage({ ...config, MEDIA_STORAGE_PROVIDER: "s3" });
    expect(absent.status).toMatchObject({ configured: false, uploadsEnabled: false, reason: "S3_CONFIGURATION_INCOMPLETE" });
    await expect(absent.put({ name: `${crypto.randomUUID()}.webp`, data: Buffer.from("x"), contentType: "image/webp" })).rejects.toMatchObject({ status: 503 });
    expect(s3.requests).toEqual([]);
    const isolated = createMediaStorage({ ...s3.configuration, S3_KEY_PREFIX: "pikaanghana/catalog" });
    await isolated.put({ name: `${crypto.randomUUID()}.webp`, data: Buffer.from("x"), contentType: "image/webp" });
    expect(s3.requests[0]!.key).toContain("/pikaanghana/catalog/");
    expect(s3.requests[0]!.headers.authorization).not.toContain("other-account");
    const defaults = createMediaStorage({ ...s3.configuration, S3_KEY_PREFIX: " ", S3_REGION: "", S3_SESSION_TOKEN: " " });
    await defaults.put({ name: `${crypto.randomUUID()}.webp`, data: Buffer.from("x"), contentType: "image/webp" });
    expect(s3.requests[1]!.key).toMatch(/^\/pikaanghana-test-bucket\/pikaanghana\//);
    expect(s3.requests[1]!.headers.authorization).toContain("/us-east-1/s3/aws4_request");
    expect(s3.requests[1]!.headers["x-amz-security-token"]).toBeUndefined();
    expect(createMediaStorage({ ...s3.configuration, S3_ENDPOINT: " ", S3_KEY_PREFIX: "", S3_REGION: "" }).status.configured).toBe(true);
  });

  it("disables incomplete or unsafe S3 config and Vercel ephemeral disk uploads without probing services", () => {
    for (const patch of [{ S3_KEY_PREFIX: "../other" }, { S3_ENDPOINT: "http://remote.example.com" }, { S3_ENDPOINT: "https://user:secret@storage.example.com" }, { PUBLIC_UPLOAD_BASE_URL: "http://cdn.example.com" }]) {
      const storage = createMediaStorage({ ...config, MEDIA_STORAGE_PROVIDER: "s3", S3_ACCESS_KEY: "key", S3_SECRET_KEY: "secret", S3_BUCKET: "pikaanghana", ...patch });
      expect(storage.status.uploadsEnabled).toBe(false);
    }
    expect(createMediaStorage({ ...config, NODE_ENV: "production", VERCEL: "1" }).status).toMatchObject({ configured: true, uploadsEnabled: false, reason: "EPHEMERAL_LOCAL_STORAGE" });
    expect(createMediaStorage({ ...config, NODE_ENV: "production" }).status.uploadsEnabled).toBe(true);
    const env = { DATABASE_URL: config.DATABASE_URL, JWT_SECRET: config.JWT_SECRET, JWT_REFRESH_SECRET: config.JWT_REFRESH_SECRET, INTEGRATION_ENCRYPTION_KEY: config.INTEGRATION_ENCRYPTION_KEY };
    expect(() => loadConfig({ ...env, PUBLIC_UPLOAD_BASE_URL: "https://user:secret@cdn.test/images" })).toThrow(/PUBLIC_UPLOAD_BASE_URL/);
    expect(() => loadConfig({ ...env, MEDIA_STORAGE_PROVIDER: "unrecognized" })).toThrow(/MEDIA_STORAGE_PROVIDER/);
  });

  it("resolves the standard AWS endpoint without inheriting account/profile endpoint or credential overrides, with no network access", async () => {
    const profile = path.join(directory, "aws-config");
    const credentials = path.join(directory, "aws-credentials");
    await writeFile(profile, "[profile unrelated-store]\nregion = unrelated-region\nendpoint_url = https://unrelated-profile.example.test\n");
    await writeFile(credentials, "[unrelated-store]\naws_access_key_id = unrelated-profile-key\naws_secret_access_key = unrelated-profile-secret\n");
    vi.stubEnv("AWS_CONFIG_FILE", profile); vi.stubEnv("AWS_SHARED_CREDENTIALS_FILE", credentials); vi.stubEnv("AWS_PROFILE", "unrelated-store");
    vi.stubEnv("AWS_ENDPOINT_URL", "https://unrelated-global.example.test"); vi.stubEnv("AWS_ENDPOINT_URL_S3", "https://unrelated-s3.example.test");
    vi.stubEnv("AWS_ACCESS_KEY_ID", "unrelated-env-key"); vi.stubEnv("AWS_SECRET_ACCESS_KEY", "unrelated-env-secret"); vi.stubEnv("AWS_SESSION_TOKEN", "unrelated-env-session");
    const captured: Array<{ hostname: string; headers: Record<string, string>; protocol: string }> = [];
    const originalSend = S3Client.prototype.send;
    const replacement = vi.spyOn(S3Client.prototype, "send").mockImplementation(function(this: S3Client, ...args: unknown[]) {
      // Replace only the transport, preserving the official SDK endpoint and
      // signing middleware. This test cannot contact real AWS or a profile URL.
      this.config.requestHandler = {
        handle: async (request: { hostname: string; headers: Record<string, string>; protocol: string }) => {
          captured.push(request);
          return { response: { statusCode: 200, headers: { etag: '"offline"' }, body: Buffer.from("") } };
        },
      } as S3Client["config"]["requestHandler"];
      return Reflect.apply(originalSend, this, args);
    });
    try {
      const storage = createMediaStorage({ ...config, MEDIA_STORAGE_PROVIDER: "s3", S3_ENDPOINT: " ", S3_REGION: "", S3_KEY_PREFIX: "",
        S3_BUCKET: "pikaanghana-test-bucket", S3_ACCESS_KEY: "pikaanghana-store-key", S3_SECRET_KEY: "pikaanghana-store-secret" });
      await storage.put({ name: `${crypto.randomUUID()}.webp`, data: Buffer.from("offline"), contentType: "image/webp" });
      expect(captured).toHaveLength(1);
      expect(captured[0]!.hostname).toMatch(/^s3(?:\.us-east-1)?\.amazonaws\.com$/);
      expect(captured[0]!.protocol).toBe("https:");
      expect(captured[0]!.headers.authorization).toMatch(/Credential=pikaanghana-store-key\/[^/]+\/us-east-1\/s3\/aws4_request/);
      expect(captured[0]!.headers["x-amz-security-token"]).toBeUndefined();
    } finally { replacement.mockRestore(); }
  });
});

describe("administrator media publication", () => {
  it("exposes only a private permission-checked configuration status without credentials or provider requests", async () => {
    const s3 = await fakeS3(); const instance = await worker(s3.configuration);
    expect((await fetch(instance.base + "/api/v1/admin/media/storage")).status).toBe(401);
    expect((await instance.call("/api/v1/admin/media/storage", { headers: { authorization: `Bearer ${instance.customerToken}` } })).status).toBe(403);
    for (const permissions of [["products:update"], ["settings:update"]]) {
      instance.admin.permissions = permissions;
      const response = await instance.call("/api/v1/admin/media/storage");
      expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toBe("private, no-store");
      const body = await response.text();
      expect(JSON.parse(body).data).toEqual({ provider: "s3", configured: true, uploadsEnabled: true, durable: true, connectivity: "not-tested", reason: null, retentionPolicy: "retain-published" });
      for (const secret of [s3.endpoint, "pikaanghana-test-secret", "pikaanghana-test-access", "pikaanghana-test-bucket"]) expect(body).not.toContain(secret);
    }
    instance.admin.permissions = ["products:read"];
    expect((await instance.call("/api/v1/admin/media/storage")).status).toBe(403);
    expect(s3.requests).toEqual([]);
  });

  it("rejects unavailable uploads after authorization and before multipart/image processing", async () => {
    const instance = await worker({ ...config, UPLOAD_DIR: directory, MEDIA_STORAGE_PROVIDER: "s3" });
    const product = instance.store.listProducts()[0]!;
    const route = `/api/v1/admin/products/${product.id}/media/upload`;
    expect((await fetch(instance.base + route, { method: "POST" })).status).toBe(401);
    const blocked = await instance.call(route, { method: "POST", headers: { "content-type": "invalid-multipart" }, body: "not an image" });
    expect(blocked.status).toBe(503);
    expect((await blocked.json()).error.code).toBe("MEDIA_STORAGE_UNAVAILABLE");
    expect((await instance.upload("/api/v1/admin/storefront-config/assets/logo")).status).toBe(503);
    expect(await readdir(directory)).toEqual([]);
  });

  it("retains published product bytes when a different API instance shares the image URL", async () => {
    const s3 = await fakeS3(); const first = await worker(s3.configuration); const second = await worker(s3.configuration);
    const product = first.store.listProducts()[0]!;
    const result = await first.upload(`/api/v1/admin/products/${product.id}/media/upload`);
    expect(result.status).toBe(201);
    second.store.listProducts()[0]!.media.push({ ...result.body.data.media });
    const removed = await first.call(`/api/v1/admin/products/${product.id}/media/${result.body.data.media.id}`, { method: "DELETE" });
    expect(removed.status).toBe(200);
    expect((await removed.json()).data).toMatchObject({ deleted: true, assetRetained: true });
    expect(s3.objects.size).toBe(2);
    expect(s3.requests.some(request => request.method === "DELETE")).toBe(false);
    expect(second.store.listProducts()[0]!.media.some(media => media.url === result.body.data.url)).toBe(true);
  });

  it("retains replaced branding used by another API instance or a concurrent settings save", async () => {
    const s3 = await fakeS3(); const first = await worker(s3.configuration); const second = await worker(s3.configuration);
    const original = await first.upload("/api/v1/admin/storefront-config/assets/logo");
    const previousUrl = original.body.data.logoUrl;
    const settings = (await (await second.call("/api/v1/admin/storefront-config")).json()).data;
    const shared = await second.call("/api/v1/admin/storefront-config", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...settings, footerLogoUrl: previousUrl }) });
    expect(shared.status).toBe(200);
    const replacement = await first.upload("/api/v1/admin/storefront-config/assets/logo");
    expect(replacement.status).toBe(201);
    expect(replacement.body.data).toMatchObject({ assetRetentionPolicy: "retain-published", assetCleanupPending: false });
    expect(s3.objects.size).toBe(2);
    expect(s3.requests.some(request => request.method === "DELETE")).toBe(false);
    const republished = await first.call("/api/v1/admin/storefront-config", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...replacement.body.data, logoUrl: previousUrl }) });
    expect(republished.status).toBe(200);
  });

  it("embeds a configured storage invoice logo through a bounded signed object read", async () => {
    const s3 = await fakeS3();
    const instance = await worker(s3.configuration);
    const uploaded = await instance.upload("/api/v1/admin/invoicing/logo");
    expect(uploaded.status).toBe(201);
    const name = path.basename(uploaded.body.data.logoUrl);
    const preview = await instance.call("/api/v1/admin/invoicing/preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    expect(preview.status).toBe(200);
    expect(Buffer.from(await preview.arrayBuffer()).toString("latin1")).toContain("/Subtype /Image");
    const request = s3.requests.find(entry => entry.method === "GET");
    expect(request?.key).toBe(`/pikaanghana-test-bucket/pikaanghana/${name}`);
    expect(request?.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=pikaanghana-test-access\//);
    const driver = createMediaStorage(s3.configuration);
    expect(await driver.readImage?.(name, 10)).toBeNull();
  });

  it("retains objects after ambiguous database publication failures for products and branding", async () => {
    const s3 = await fakeS3();
    const database = { store: new CommerceStore(), settings: new Map<string, unknown>(), acknowledgementLost: true };
    const instance = await worker(s3.configuration, database);
    const product = instance.store.listProducts()[0]!;
    const upload = await instance.upload(`/api/v1/admin/products/${product.id}/media/upload`);
    expect(upload.status).toBe(500);
    expect(s3.objects.size).toBe(2);
    const branding = await instance.upload("/api/v1/admin/storefront-config/assets/logo");
    expect(branding.status).toBe(500);
    expect([...database.settings.values()].some(value => Boolean((value as { logoUrl?: string }).logoUrl))).toBe(true);
    expect(s3.objects.size).toBe(3);
    expect(s3.requests.some(request => request.method === "DELETE")).toBe(false);
  });

  it("allows unrelated edits and existing cross-field URLs during storage outages, while checking every new owned URL", async () => {
    const s3 = await fakeS3(); const instance = await worker(s3.configuration);
    const first = await instance.upload("/api/v1/admin/storefront-config/assets/logo");
    const settings = (await (await instance.call("/api/v1/admin/storefront-config")).json()).data;
    const save = (value: unknown) => instance.call("/api/v1/admin/storefront-config", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
    s3.failHead(true);
    const before = s3.requests.length;
    expect((await save({ ...settings, supportEmail: "updated@example.test", footerLogoUrl: first.body.data.logoUrl })).status).toBe(200);
    expect(s3.requests).toHaveLength(before);
    const missing = `${config.PUBLIC_UPLOAD_BASE_URL}/brand-${crypto.randomUUID()}.png`;
    expect((await save({ ...settings, logoUrl: missing })).status).toBe(503);
    s3.failHead(false);
    expect((await save({ ...settings, logoUrl: missing })).status).toBe(409);
    s3.failHead(true);
    expect((await save({ ...settings, logoUrl: "/favicon.svg" })).status).toBe(200);

    // Config can become incomplete between deployments. Already-published URLs
    // still permit contact edits; introducing a new owned image remains blocked.
    const database = { store: new CommerceStore(), settings: new Map<string, unknown>([[storefrontSettingKey("localhost"), settings]]) };
    const disabled = await worker({ ...s3.configuration, S3_SECRET_KEY: undefined }, database);
    const disabledSave = (value: unknown) => disabled.call("/api/v1/admin/storefront-config", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
    expect((await disabledSave({ ...settings, supportPhone: "9000000000" })).status).toBe(200);
    expect((await disabledSave({ ...settings, logoUrl: missing })).status).toBe(503);
  });

  it("returns a safe storage failure instead of publishing a broken image or exposing provider errors", async () => {
    const s3 = await fakeS3(); s3.failPut(() => true);
    const instance = await worker(s3.configuration); const product = instance.store.listProducts()[0]!;
    const before = product.media.length;
    const result = await instance.upload(`/api/v1/admin/products/${product.id}/media/upload`);
    expect(result.status).toBe(503); expect(product.media).toHaveLength(before);
    const body = JSON.stringify(result.body);
    for (const secret of ["private-provider-body-secret", "pikaanghana-test-secret", "pikaanghana-test-access", s3.endpoint]) expect(body).not.toContain(secret);
    expect(result.body.error.code).toBe("MEDIA_STORAGE_UNAVAILABLE");
  });
});
