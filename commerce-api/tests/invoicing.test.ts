import type { Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { inflateSync } from "node:zlib";
import sharp from "sharp";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import type { GstPolicy } from "../src/gst-contract.js";
import { applyCheckoutTax } from "../src/gst.js";
import { generateCreditNotePdf, generateInvoicePdf, type InvoiceInput } from "../src/invoice.js";
import { signAccessToken } from "../src/security.js";
import { CommerceStore } from "../src/store.js";
import { defaultStorefrontConfig } from "../src/storefront-config.js";

const invoices = "/api/v1/admin/invoicing";
const config: AppConfig = {
  NODE_ENV: "test", PORT: 4020, DATABASE_URL: "mysql://test:test@localhost/test", USE_DATABASE: false,
  JWT_SECRET: "test-access-secret-that-is-at-least-32-chars", JWT_REFRESH_SECRET: "test-refresh-secret-that-is-at-least-32-chars",
  INTEGRATION_ENCRYPTION_KEY: "test-encryption-key-that-is-at-least-32-chars", CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "",
  UPLOAD_DIR: "", PUBLIC_UPLOAD_BASE_URL: "https://invoicing.test/uploads",
};
const company = { legalName: "Synthetic Invoice Trading", businessGstin: "36AAAAA1234A1ZA", businessAddress: "15 Sample Lane\nTelangana, India", email: "billing@example.test", phone: "+91 90000 00000" };
const image = () => sharp({ create: { width: 100, height: 36, channels: 3, background: "#622f2e" } }).png().toBuffer();
let server: Server, base: string, adminToken: string, customerToken: string;

function pdfText(bytes: Buffer) {
  // PDFKit writes readable operators as hexadecimal strings in deflate streams.
  const streams = bytes.toString("latin1").matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g);
  return [...streams].flatMap(([, stream]) => {
    try {
      const content = inflateSync(Buffer.from(stream!, "latin1")).toString("latin1");
      return [...content.matchAll(/<([a-f0-9]+)>/gi)].map(([, text]) => Buffer.from(text!, "hex").toString("latin1"));
    } catch {
      return [];
    }
  }).join("");
}

beforeAll(async () => {
  config.UPLOAD_DIR = await mkdtemp(path.join(os.tmpdir(), "invoicing-test-"));
  const store = new CommerceStore();
  const token = (role: "ADMIN" | "CUSTOMER", email: string, permissions: string[]) => {
    const user = store.createUser({ name: role, email, role, permissions });
    return signAccessToken({ sub: user.id, role, permissions }, config.JWT_SECRET);
  };
  adminToken = token("ADMIN", "pikaanghana.admin.fixture@gmail.com", ["*"]);
  customerToken = token("CUSTOMER", "invoice-customer@example.test", []);
  const { app } = await createApp({ config, store, persistence: null });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(async () => {
  if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  if (config.UPLOAD_DIR) await rm(config.UPLOAD_DIR, { force: true, recursive: true });
});

function request(route: string, method: string, token = adminToken, body?: Record<string, unknown> | FormData) {
  return fetch(base + route, {
    method, headers: {
      Authorization: `Bearer ${token}`,
      ...(body && !(body instanceof FormData) && { "Content-Type": "application/json" }),
    },
    ...(body && { body: body instanceof FormData ? body : JSON.stringify(body) }),
  });
}
const upload = async (bytes: Buffer) => {
  const form = new FormData();
  form.append("image", new Blob([new Uint8Array(bytes)], { type: "image/png" }), "invoice.png");
  return request(`${invoices}/logo`, "POST", adminToken, form);
};

it("protects invoice settings and preview and keeps invoice contacts separate from storefront support", async () => {
  expect((await request(invoices, "GET", customerToken)).status).toBe(403);
  expect((await request(`${invoices}/preview`, "POST", customerToken, {})).status).toBe(403);
  expect((await request(invoices, "PATCH", customerToken, company)).status).toBe(403);
  expect((await request(`${invoices}/preview`, "POST", adminToken, { logoUrl: "https://example.test/foreign.png" })).status).toBe(400);
  expect((await request(invoices, "PATCH", adminToken, { businessGstin: "99AAAAA1234A1ZA" })).status).toBe(400);
  const saved = await request(invoices, "PATCH", adminToken, { ...company, businessGstin: company.businessGstin.toLowerCase() });
  expect(saved.status).toBe(200);
  expect((await saved.json()).data).toMatchObject(company);
  const storefront = await (await request("/api/v1/admin/storefront-config", "GET")).json();
  expect(storefront.data).toMatchObject({ legalName: company.legalName, supportEmail: defaultStorefrontConfig.supportEmail });
  const brandSave = await request("/api/v1/admin/storefront-config", "PUT", adminToken, { ...storefront.data, storeName: "Changed Store Name", legalName: "" });
  expect(brandSave.status).toBe(200);
  expect((await (await request(invoices, "GET")).json()).data).toMatchObject({ ...company, storeName: "Changed Store Name" });
});

it("renders sample PDFs from unsaved edits and embeds only the retained dedicated upload", async () => {
  const response = await upload(await image());
  expect(response.status).toBe(201);
  const { logoUrl } = (await response.json()).data;
  expect(logoUrl).toMatch(/^https:\/\/invoicing\.test\/uploads\/brand-.+\.png$/);
  expect((await upload(Buffer.from("not a logo"))).status).toBe(422);
  expect((await (await request(invoices, "GET")).json()).data.logoUrl).toBe(logoUrl);
  const sample = await request(`${invoices}/preview`, "POST", adminToken, { legalName: "Unsaved Sample Firm" });
  expect(sample.status).toBe(200);
  expect(sample.headers.get("content-disposition")).toMatch(/sample-invoice\.pdf/);
  expect(sample.headers.get("cache-control")).toBe("private, no-store");
  const bytes = Buffer.from(await sample.arrayBuffer());
  expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
  expect(bytes.toString("latin1")).toContain("/Subtype /Image");
  expect(pdfText(bytes)).toContain("Unsaved Sample Firm");
  expect(pdfText(bytes)).toContain("Sample only - not a fiscal document");
  expect((await (await request(invoices, "GET")).json()).data.legalName).toBe(company.legalName);
  const removed = await request(`${invoices}/logo`, "DELETE");
  expect((await removed.json()).data.logoUrl).toBe("");
  const after = await request(`${invoices}/preview`, "POST", adminToken, {});
  expect(Buffer.from(await after.arrayBuffer()).toString("latin1")).not.toContain("/Subtype /Image");
});

it("uses the captured GST seller for real invoices and credit notes and lays out multipage orders", async () => {
  const policy: GstPolicy = { enabled: true, origin: "36", pricing: "EXCLUSIVE", categoryRules: [], shippingRate: 5, codRate: 0,
    invoicePrefix: "INV", creditPrefix: "CR", orderPrefix: "PG" };
  const lines = Array.from({ length: 45 }, (_, index) => ({
    variantId: `variant-${index}`, quantity: 2, name: `Catalog item ${index}`, sku: `SKU-${index}`, unitPrice: 100, tax: 10, product: { hsnCode: "6204", taxRate: 5 },
  }));
  const historical = { ...defaultStorefrontConfig, ...company, storeName: "Historical Store", invoiceLogoUrl: "/historical.png" };
  const gst = applyCheckoutTax({ key: "test", revision: 1, policy }, historical, { lines, state: "Telangana", country: "IN", discount: 0, shipping: 100, codFee: 0 })!;
  const createdAt = "2026-03-10T02:40:00Z";
  const snapshot = { gst, invoiceIdentity: { number: "INV-OLD", issuedAt: createdAt }, contact: { name: "Buyer", email: "buyer@example.test" } };
  const logoReads: string[] = [];
  const readLogo = async (url: string) => { logoReads.push(url); return image(); };
  const input: InvoiceInput = { readLogo, store: { name: "New Brand", logoUrl: "/replacement.png" }, order: {
    number: "PG-OLD", createdAt, status: "CONFIRMED", subtotal: 9_000, tax: 455, shipping: 100, discount: 0, total: 9_555, lines, snapshot,
  } };
  const pdf = await generateInvoicePdf(input);
  const content = pdfText(pdf);
  expect((pdf.toString("latin1").match(/\/Type \/Page\b/g) || []).length).toBeGreaterThan(1);
  for (const text of ["Historical Store", company.businessGstin, "Catalog item 0", "Catalog item 44", "HSN 6204", "CGST", "SGST", "INR 9,555.00"]) expect(content).toContain(text);
  expect(content).not.toContain("New Brand");
  const credit = await generateCreditNotePdf({ number: "CR-OLD", issuedAt: createdAt, invoice: snapshot.invoiceIdentity, reason: "Synthetic return", orderNumber: input.order.number,
    refundId: "ref-fixture", amountMinor: 1_050, taxableMinor: 1_000, cgst: 25, sgst: 25, utgst: 0, igst: 0 }, snapshot, readLogo);
  expect(pdfText(credit)).toContain("Original invoice: INV-OLD");
  expect(pdfText(credit)).toContain("Historical Store");
  expect(logoReads).toEqual(["/historical.png", "/historical.png"]);
});
