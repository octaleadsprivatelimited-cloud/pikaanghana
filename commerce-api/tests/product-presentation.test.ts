import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { isStorefrontProduct } from "../src/catalog-publication.js";
import type { AppConfig } from "../src/config.js";
import { PrismaPersistence } from "../src/persistence.js";
import { productSchema } from "../src/schemas.js";
import { signAccessToken } from "../src/security.js";
import { defaultStorefrontConfig } from "../src/storefront-config.js";

const identity = vi.hoisted(() => {
  const original = process.env.STORE_ADMIN_EMAIL;
  const email = `presentation-${Math.random().toString(16).slice(2)}@example.test`;
  process.env.STORE_ADMIN_EMAIL = email;
  return { original, email };
});
const geometryModule = "../../src/lib/product-geometry.ts";
const descriptionModule = "../../src/components/store/ProductDescription.tsx";

function input(handle: string) {
  return { name: `Fixture ${handle.slice(-12)}`, slug: handle, description: "Local catalog presentation description", category: handle, brand: handle,
    taxRate: 5, status: "ACTIVE", variants: [{ sku: `${handle}-V`, title: "Sample", stock: 3, price: 200, mrp: 220, attributes: {}, weightGrams: 400 }] };
}

it("accepts only named variant swatches and round trips them through product metadata", async () => {
  const { presentationFromMetadata } = await import("../src/product-presentation.js");
  const fixture = input("colour-test");
  fixture.variants[0]!.attributes = { Color: "Dusty rose" };
  const parse = (colourSwatches: Record<string, string>) => productSchema.safeParse({ ...fixture, presentation: { colourSwatches } });
  const colourSwatches = { "Dusty rose": "#Ba6071" };
  const result = parse(colourSwatches);
  expect(result.success).toBe(true);
  expect(presentationFromMetadata({ productPresentation: result.data?.presentation })).toEqual({ colourSwatches });
  expect(parse({ "Dusty rose": "red" }).success).toBe(false);
  expect(parse({ ...colourSwatches, "dusty rose": "#ffffff" }).success).toBe(false);
  expect(parse({ Mint: "#abc123" }).success).toBe(false);
  expect(parse({}).success).toBe(true);
});

it("supports formatting and inert escaped text and validates media types and custom fields", async () => {
  const { ProductDescription } = await import(descriptionModule);
  const { parseProductGeometry } = await import(geometryModule);
  const rendered = renderToStaticMarkup(createElement(ProductDescription, { value: "## Fabric\n- **Cotton**\n- Lightweight\n<img src=evil>", formatted: true }));
  expect(rendered).toContain("<h3>Fabric</h3><ul><li><strong>Cotton</strong></li><li>Lightweight</li></ul>");
  expect(rendered).toContain("&lt;img src=evil&gt;");
  expect(rendered).not.toContain("<img");
  expect(parseProductGeometry("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n")).toMatchObject({ faces: [[0, 1, 2]] });
  expect(() => parseProductGeometry("v 0 0 0\nf 1 7000 1")).toThrow();
  const product = input("fixture-presentation");
  expect(productSchema.safeParse({ ...product, media: [{ type: "MODEL", url: "/models/sample.obj", alt: "Sample viewer" }] }).success).toBe(true);
  for (const url of ["https://site.example/model.obj", "//site.example/model.obj", "/models/../model.obj", "javascript:alert(1)"]) {
    expect(productSchema.safeParse({ ...product, media: [{ type: "MODEL", url, alt: "Sample viewer" }] }).success).toBe(false);
  }
  expect(productSchema.safeParse({ ...product, presentation: { metafields: [{ key: "care", label: "Care", type: "url", value: "javascript:alert(1)" }] } }).success).toBe(false);
  expect(isStorefrontProduct({ status: "ACTIVE", publishAt: "2026-12-29T08:00:00+05:30" }, Date.parse("2026-12-29T02:29:59Z"))).toBe(false);
  expect(isStorefrontProduct({ status: "ACTIVE", publishAt: "2026-12-29T08:00:00+05:30" }, Date.parse("2026-12-29T02:30:00Z"))).toBe(true);
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("publishes the right products and media through durable editor, search, delivery and storefront APIs", async () => {
  const persistence = new PrismaPersistence();
  const { db } = persistence;
  const fixture = `presentation-${randomUUID()}`;
  const actor = randomUUID();
  const role = randomUUID();
  const host = `${fixture}.example.test`;
  const config: AppConfig = { NODE_ENV: "production", USE_DATABASE: true, PORT: 0, DATABASE_URL: process.env.DATABASE_URL || "mysql://unused", CORS_ORIGINS: `https://${host}`, TRUST_PROXY: "", UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: `https://${host}/uploads`, JWT_SECRET: "presentation-test-access-secret-32", JWT_REFRESH_SECRET: "presentation-test-refresh-secret-32", INTEGRATION_ENCRYPTION_KEY: "presentation-test-vault-secret-32" };
  try {
    await db.user.create({ data: { id: actor, role: "ADMIN", name: "Local presentation fixture", email: identity.email } });
    await db.role.create({ data: {
      id: role, name: fixture, assignments: { create: { userId: actor } },
      permissions: { create: { permission: { connectOrCreate: { where: { key: "*" }, create: { key: "*" } } } } },
    } });
    await persistence.saveSetting(`storefront:${host}`, { ...defaultStorefrontConfig, primaryDomain: host, manualDeliveryEnabled: true, deliveryMinDays: 2, deliveryMaxDays: 4 });
    const { app } = await createApp({ config, persistence, logDestination: { write() {} } });
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const token = signAccessToken({ sub: actor, role: "ADMIN", permissions: ["*"] }, config.JWT_SECRET);
    const request = async (path: string, method = "GET", body?: object, auth = false) => {
      const response = await fetch(origin + path, { method, headers: { origin: `https://${host}`, "content-type": "application/json", ...(auth ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
      const bodyJson = await response.json();
      return { status: response.status, data: bodyJson.data, error: bodyJson.error };
    };
    const admin = "/api/v1/admin/products";
    const publicProducts = "/api/v1/products";
    try {
      const future = new Date(Date.now() + 86_400_000).toISOString();
      const visible = await request(admin, "POST", input(`${fixture}-visible`), true);
      const hidden = await request(admin, "POST", { ...input(`${fixture}-hidden`), publishAt: future }, true);
      const manual = await request(admin, "POST", { ...input(`${fixture}-manual`), storefrontEnabled: false }, true);
      expect([visible.status, hidden.status, manual.status]).toEqual([201, 201, 201]);
      const details = { ...input(`${fixture}-showcase`), description: "## Style\n- **Cotton**", presentation: {
        descriptionFormat: "formatted", template: "gallery", typeLabel: "Casual wear", tags: [fixture, fixture.toUpperCase().slice(-35)], warranty: "Local quality policy",
        metafields: [{ key: "machine-washable", label: "Machine washable", type: "boolean", value: "true" }],
        relationships: { related: [hidden.data.id, visible.data.id], complementary: [manual.data.id], boughtTogether: [visible.data.id] },
      }, media: [{ type: "IMAGE", colour: "Teal", alt: "Detail", url: "/images/clothing/blush-wrap-dress-detail.svg" }, { type: "IMAGE", colour: "Teal", alt: "Gallery cover", url: "/images/clothing/blush-wrap-dress.svg" }, { type: "VIDEO", alt: "Product video", url: "/media/sample.mp4" }, { type: "MODEL", alt: "Product shape", url: "/models/sample.obj" }] };
      details.variants[0]!.attributes = { Colour: "Teal" };
      Object.assign(details.presentation, { colourSwatches: { Teal: "#008080" } });
      details.presentation.tags = ["Fixture presentation", "fixture presentation"];
      const created = await request(admin, "POST", details, true);
      expect(created.status).toBe(201);
      expect(created.data.presentation.tags).toHaveLength(1);
      expect((await request(`${publicProducts}/${hidden.data.slug}`)).status).toBe(404);
      expect((await request(`${publicProducts}/${manual.data.id}`)).status).toBe(404);
      const detail = await request(`${publicProducts}/${created.data.slug}`);
      expect(detail.data.presentation).toMatchObject({ descriptionFormat: "formatted", template: "gallery", warranty: "Local quality policy", relationships: { related: [visible.data.id], complementary: [], boughtTogether: [visible.data.id] } });
      expect(detail.data.presentation.colourSwatches).toEqual({ Teal: "#008080" });
      expect(detail.data.media.map((item: { type: string }) => item.type)).toEqual(["IMAGE", "IMAGE", "VIDEO", "MODEL"]);
      const [front, back] = detail.data.media;
      expect([front.colour, back.colour]).toEqual(["Teal", "Teal"]);
      const mediaPath = `${admin}/${created.data.id}/media/${front.id}`;
      expect((await request(mediaPath, "PATCH", { colour: "Unknown" }, true)).status).toBe(422);
      expect((await request(mediaPath, "PATCH", { colour: null }, true)).status).toBe(200);
      expect((await db.productMedia.findUnique({ where: { id: front.id } }))?.colour).toBeNull();
      expect((await request(mediaPath, "DELETE", undefined, true)).status).toBe(200);
      expect((await db.productMedia.findUnique({ where: { id: front.id } }))).toBeNull();
      expect((await db.productMedia.findUnique({ where: { id: back.id } }))?.colour).toBe("Teal");
      const search = await request(`${publicProducts}?q=Fixture%20presentation`);
      expect(search.data.map((item: { id: string }) => item.id)).toEqual([created.data.id]);
      expect((await request(`${admin}/media/library`)).status).toBe(401);
      const library = await request(`${admin}/media/library?q=Gallery%20cover`, "GET", undefined, true);
      expect(library.data).toContainEqual(expect.objectContaining({ alt: "Gallery cover", type: "IMAGE" }));
      const delivery = await request(`${publicProducts}/${created.data.id}/delivery-estimate?postalCode=500081&variantId=${created.data.variants[0].id}`);
      expect(delivery.status, JSON.stringify(delivery.error)).toBe(200);
      expect(delivery.data).toMatchObject({ available: true, rates: [{ etaMinDays: 2, etaDays: 4 }] });
      await db.inventory.update({ where: { variantId: created.data.variants[0].id }, data: { onHand: 0 } });
      expect((await request(`${publicProducts}/${created.data.id}/delivery-estimate?postalCode=500081&variantId=${created.data.variants[0].id}`)).data.available).toBe(false);
      expect((await request(`${admin}/${created.data.id}`, "PUT", { ...details, expectedUpdatedAt: "2020-01-01T00:00:00.000Z" }, true)).status).toBe(409);
      await db.product.update({ where: { id: hidden.data.id }, data: { publishAt: new Date(0) } });
      expect((await request(`${publicProducts}/${hidden.data.slug}`)).status).toBe(200);
      expect((await request(`${publicProducts}/${created.data.slug}`)).data.presentation.relationships.related).toEqual([hidden.data.id, visible.data.id]);
    } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
  } finally {
    await db.product.deleteMany({ where: { slug: { startsWith: fixture } } });
    await db.category.deleteMany({ where: { slug: { startsWith: fixture } } });
    await db.brand.deleteMany({ where: { slug: { startsWith: fixture } } });
    await db.setting.deleteMany({ where: { key: `storefront:${host}` } });
    await db.role.deleteMany({ where: { id: role } });
    await db.user.deleteMany({ where: { id: actor } });
    await persistence.disconnect();
    if (identity.original === undefined) delete process.env.STORE_ADMIN_EMAIL;
    else process.env.STORE_ADMIN_EMAIL = identity.original;
  }
});
