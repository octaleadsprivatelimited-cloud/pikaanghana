import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const editorSource = "../../src/components/portal/AdminProductsWorkspace.tsx";
const brandingSource = "../../src/components/portal/BrandingSettingsForm.tsx";
const configSource = "../../src/lib/storefront-config.tsx";
const apiSource = "../../src/lib/commerce-api.ts";
const catalogSource = "../../src/lib/store-products.ts";
const localStorageStatus = { provider: "local", configured: true, uploadsEnabled: true, durable: true, connectivity: "not-tested", reason: null, retentionPolicy: "retain-published" };
type Media = { id: string; url: string; alt: string; type: "IMAGE"; position: number };
type Variant = { id: string; sku: string; title: string; price: number; mrp: number; active: boolean; attributes: Record<string, string>; weightGrams: number; inventory: { onHand: number; reserved: number; available: number; lowStockAt: number; lowStock: boolean } };
type Detail = { id: string; name: string; slug: string; description: string; category: string; status: string; taxRate: number; specifications: Record<string, string>; options: unknown[]; media: Media[]; variants: Variant[]; createdAt: string; updatedAt: string };
let dom: JSDOM;
let root: Root | undefined;
let host: HTMLDivElement;

function product(): Detail {
  return {
    id: "saved-product", name: "Test dress", slug: "test-dress", description: "A product editor regression fixture.", category: "Dresses", status: "DRAFT", taxRate: 18, specifications: {}, options: [], media: [],
    variants: [{ id: "saved-variant", sku: "TEST-DRESS", title: "Default", price: 100, mrp: 100, active: true, attributes: {}, weightGrams: 500, inventory: { onHand: 5, reserved: 0, available: 5, lowStockAt: 5, lowStock: true } }],
    createdAt: "2026-12-07T00:00:00Z", updatedAt: "2026-12-07T00:00:00Z",
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function apiFixture(options: { existing?: boolean; secondVariant?: boolean; uploadFailures?: Record<string, number>; refreshFailures?: number; inventoryFailures?: number; inventoryFailVariant?: string; storage?: Record<string, unknown>; firstStorageFailure?: boolean; metadataGate?: Promise<void>; duplicateFailure?: boolean } = {}) {
  let saved = options.existing ? product() : undefined;
  if (saved && options.secondVariant) saved.variants.push({ ...structuredClone(saved.variants[0]!), id: "saved-second", sku: "TEST-SECOND", title: "Second" });
  let refreshFailures = options.refreshFailures || 0;
  let metadataAcknowledged = false;
  let inventoryFailures = options.inventoryFailures || 0;
  let storageReads = 0;
  let duplicateFailure = options.duplicateFailure;
  const failures = { ...options.uploadFailures };
  const mutations: Array<{ path: string; method: string; body: Record<string, unknown> }> = [];
  const uploads: string[] = [];
  const inventoryKeys: string[] = [];
  const api = vi.fn(async (path: string, init: RequestInit = {}) => {
    if (path === "/api/v1/admin/media/storage") {
      if (options.firstStorageFailure && storageReads++ === 0) throw new Error("Storage status temporarily unavailable");
      return options.storage || localStorageStatus;
    }
    const method = init.method || "GET";
    if (path === "/api/v1/admin/products/saved-product/duplicate" && method === "POST") {
      mutations.push({ path, method, body: JSON.parse(String(init.body)) });
      if (duplicateFailure) { duplicateFailure = false; throw new Error("Connection lost after duplication"); }
      return { id: "copy-product" };
    }
    if (path.endsWith("/media/upload")) {
      const body = init.body as FormData;
      const file = body.get("image") as File;
      uploads.push(file.name);
      if ((failures[file.name] || 0) > 0) { failures[file.name]!--; throw new Error("Fixture upload failed"); }
      const media: Media = { id: `media-${file.name}`, url: `https://images.example/${file.name}.webp`, alt: String(body.get("alt")), type: "IMAGE", position: saved!.media.length };
      saved!.media.push(media);
      return { media: structuredClone(media) };
    }
    if (path.startsWith("/api/v1/admin/inventory/")) {
      inventoryKeys.push(new Headers(init.headers).get("Idempotency-Key")!);
      if (inventoryFailures > 0 && (!options.inventoryFailVariant || path.endsWith(options.inventoryFailVariant))) { inventoryFailures--; throw new Error("Fixture inventory write failed"); }
      const delta = JSON.parse(String(init.body)).quantity as number;
      const variant = saved!.variants.find(item => path.endsWith(item.id))!;
      variant.inventory.onHand += delta;
      variant.inventory.available = variant.inventory.onHand - variant.inventory.reserved;
      return { inventory: structuredClone(variant.inventory), movement: {}, replayed: false };
    }
    if ((path === "/api/v1/admin/products" && method === "POST") || (path === "/api/v1/admin/products/saved-product" && method === "PUT")) {
      await options.metadataGate;
      const body = JSON.parse(String(init.body));
      mutations.push({ path, method, body });
      const previous = saved;
      saved = {
        ...product(), ...body, id: "saved-product",
        media: body.media.map((media: Media, index: number) => ({ ...media, id: media.id || `linked-${index}` })),
        variants: body.variants.map((variant: Record<string, unknown>, index: number) => ({
          ...variant, id: variant.id || (index === 0 ? "saved-variant" : `saved-variant-${index}`),
          inventory: previous?.variants.find(item => item.id === variant.id)?.inventory || { onHand: Number(variant.stock), reserved: 0, available: Number(variant.stock), lowStockAt: 5, lowStock: false },
        })),
      };
      metadataAcknowledged = true;
      return structuredClone(saved);
    }
    if (path === "/api/v1/admin/products/saved-product" && method === "GET") {
      if (metadataAcknowledged && refreshFailures-- > 0) throw new Error("Fixture refresh failed");
      return structuredClone(saved);
    }
    throw new Error(`Unexpected fixture request: ${method} ${path}`);
  });
  return { api, mutations, uploads, inventoryKeys, current: () => saved! };
}

async function mount(fixture: ReturnType<typeof apiFixture>, existing = false, onDuplicate?: (id: string) => void) {
  vi.doMock(apiSource, () => ({ commerceApi: fixture.api }));
  vi.doMock(catalogSource, () => ({ notifyStoreCatalogChanged: vi.fn() }));
  vi.doMock("sonner", () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }));
  const component = await import(editorSource);
  const { createRoot } = await import("react-dom/client");
  root = createRoot(host);
  const onClose = vi.fn();
  await act(async () => { root!.render(createElement(component.ProductEditor, { productId: existing ? "saved-product" : "new", categories: ["Dresses"], onClose, onDuplicate })); });
  return { onClose };
}
async function input(selector: string, value: string) {
  const element = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
  expect(element, selector).toBeTruthy();
  await act(async () => {
    const prototype = element instanceof dom.window.HTMLTextAreaElement ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    element.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  });
}
async function fillNew() {
  await input('input[placeholder="e.g. Handloom wrap dress"]', "Test dress");
  await input('textarea[placeholder="Materials, fit, use and care details"]', "A product editor regression fixture.");
  await input('input[placeholder="e.g. Dresses or Kurtas & Sets"]', "Dresses");
  await input('input[aria-label="Default price"]', "100");
  await input('input[aria-label="Default MRP"]', "100");
}
async function queueFiles(...names: string[]) {
  const picker = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  await act(async () => {
    Object.defineProperty(picker, "files", { configurable: true, value: names.map(name => new dom.window.File(["fixture"], name, { type: "image/png" })) });
    picker.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  });
}
async function save() {
  const button = host.querySelector<HTMLButtonElement>(".product-editor-heading button.primary")!;
  expect(button.disabled).toBe(false);
  await act(async () => { button.click(); });
}

beforeEach(() => {
  vi.resetModules();
  dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://pikaanghana.example" });
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL() { return "blob:fixture"; }
    static revokeObjectURL() {}
  });
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("document", dom.window.document);
  vi.stubGlobal("navigator", dom.window.navigator);
  vi.stubGlobal("HTMLElement", dom.window.HTMLElement);
  vi.stubGlobal("FormData", dom.window.FormData);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host);
});
afterEach(async () => {
  if (root) await act(async () => { root!.unmount(); });
  root = undefined;
  vi.doUnmock(apiSource); vi.doUnmock(catalogSource); vi.doUnmock("sonner"); vi.doUnmock("@tanstack/react-router");
  dom.window.close();
  vi.unstubAllGlobals();
});

describe("admin product editor acknowledgement boundaries", () => {
  it("saves product limits, rejects invalid quantities and clears limits with blank fields", async () => {
    const fixture = apiFixture({ existing: true });
    await mount(fixture, true);
    await input('input[name="maxPerOrder"]', "2");
    await input('input[name="maxPerCustomer"]', "3.5");
    expect(host.querySelector('#maxPerCustomer-error')).toBeTruthy();
    await input('input[name="maxPerCustomer"]', "5");
    await save();
    expect(fixture.mutations[0]?.body).toMatchObject({ maxPerOrder: 2, maxPerCustomer: 5 });
    await input('input[name="maxPerOrder"]', "");
    await input('input[name="maxPerCustomer"]', "");
    await save();
    expect(fixture.mutations[1]?.body).toMatchObject({ maxPerOrder: null, maxPerCustomer: null });
  });

  it("assigns each image in a colour batch independently of subsequent batches", async () => {
    const fixture = apiFixture({ existing: true, secondVariant: true });
    const saved = fixture.current();
    saved.options = [{ name: "Colour", values: ["Teal", "Rose"] }];
    saved.variants[0]!.attributes = { Colour: "Teal" };
    saved.variants[1]!.attributes = { Colour: "Rose" };
    await mount(fixture, true);
    const target = host.querySelector<HTMLSelectElement>(".media-colour-batch select")!;
    for (const colour of ["Teal", "Rose"]) {
      await act(async () => {
        target.value = colour;
        target.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
      });
      await queueFiles(colour + "-front.png", colour + "-back.png");
    }
    await save();
    const batches = fixture.api.mock.calls.flatMap(([path, init]) =>
      path.endsWith("/media/upload") ? [(init!.body as FormData).get("colour")] : []);
    expect(batches).toEqual(["Teal", "Teal", "Rose", "Rose"]);
  });

  it("reuses a draft duplication request after an interrupted response and opens the copy", async () => {
    const fixture = apiFixture({ existing: true, duplicateFailure: true });
    const openCopy = vi.fn();
    await mount(fixture, true, openCopy);
    const button = [...host.querySelectorAll<HTMLButtonElement>("button")].find(candidate => candidate.textContent?.includes("Duplicate as draft"))!;
    await act(async () => { button.click(); });
    expect(host.textContent).toContain("Connection lost after duplication");
    expect(openCopy).not.toHaveBeenCalled();
    await act(async () => { button.click(); });
    expect(fixture.mutations).toHaveLength(2);
    expect(fixture.mutations[0]!.body).toEqual(fixture.mutations[1]!.body);
    expect(openCopy).toHaveBeenCalledWith("copy-product");
  });

  it("retains a new product ID and retries only the failed upload with PUT", async () => {
    const fixture = apiFixture({ uploadFailures: { "failed.png": 1 } });
    const { onClose } = await mount(fixture);
    await fillNew(); await queueFiles("first.png", "failed.png"); await save();
    expect(fixture.mutations.map(item => item.method)).toEqual(["POST"]);
    expect(host.querySelector(".product-editor-heading h2")!.textContent).toBe("Test dress");
    expect(host.querySelector('button[aria-label="Remove first.png"]')).toBeNull();
    expect(host.querySelector('button[aria-label="Remove failed.png"]')).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    await save();
    expect(fixture.mutations.map(item => item.method)).toEqual(["POST", "PUT"]);
    expect(fixture.uploads).toEqual(["first.png", "failed.png", "failed.png"]);
    expect(fixture.mutations[1]!.body.variants).toEqual(expect.arrayContaining([expect.objectContaining({ id: "saved-variant" })]));
    expect(fixture.api.mock.calls.some(([path]) => path.includes("/products/new"))).toBe(false);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("keeps successful upload media IDs and clears its file even when the final refresh fails", async () => {
    const fixture = apiFixture({ refreshFailures: 1 });
    await mount(fixture); await fillNew(); await queueFiles("acknowledged.png"); await save();
    expect(host.textContent).toContain("Confirmed uploads were kept");
    expect(host.querySelector('button[aria-label="Remove acknowledged.png"]')).toBeNull();
    await save();
    expect(fixture.uploads).toEqual(["acknowledged.png"]);
    expect(fixture.mutations[1]!.body.media).toEqual([expect.objectContaining({ id: "media-acknowledged.png" })]);
    expect(fixture.mutations.map(item => item.method)).toEqual(["POST", "PUT"]);
  });

  it("keeps pending inventory targets and their idempotency key after a rejected adjustment", async () => {
    const fixture = apiFixture({ existing: true, inventoryFailures: 1 });
    await mount(fixture, true);
    await input('input[aria-label="Default on hand"]', "8");
    await queueFiles("later.png"); await save();
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Default on hand"]')!.value).toBe("8");
    expect(fixture.uploads).toEqual([]);
    await save();
    expect(fixture.inventoryKeys).toHaveLength(2);
    expect(fixture.inventoryKeys[0]).toBe(fixture.inventoryKeys[1]);
    expect(fixture.current().variants[0]!.inventory.onHand).toBe(8);
    expect(fixture.uploads).toEqual(["later.png"]);
  });

  it("disables form edits while a metadata save is in flight", async () => {
    const gate = deferred<void>();
    const fixture = apiFixture({ existing: true, metadataGate: gate.promise });
    await mount(fixture, true); await save();
    expect(host.querySelector('input[placeholder="e.g. Handloom wrap dress"]')!.matches(":disabled")).toBe(true);
    expect(host.querySelector(".catalog-back")!.matches(":disabled")).toBe(true);
    await act(async () => { gate.resolve(); });
    expect(host.querySelector('input[placeholder="e.g. Handloom wrap dress"]')!.matches(":disabled")).toBe(false);
  });

  it("retains successful inventory acknowledgements while retrying the next failed variant", async () => {
    const fixture = apiFixture({ existing: true, secondVariant: true, inventoryFailures: 1, inventoryFailVariant: "saved-second" });
    await mount(fixture, true);
    await input('input[aria-label="Default on hand"]', "8");
    await input('input[aria-label="Second on hand"]', "9");
    await save();
    expect(fixture.current().variants.map(variant => variant.inventory.onHand)).toEqual([8, 5]);
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Default on hand"]')!.value).toBe("8");
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Second on hand"]')!.value).toBe("9");
    await save();
    expect(fixture.current().variants.map(variant => variant.inventory.onHand)).toEqual([8, 9]);
    expect(fixture.inventoryKeys).toHaveLength(3);
    expect(fixture.inventoryKeys[1]).toBe(fixture.inventoryKeys[2]);
    expect(fixture.inventoryKeys[0]).not.toBe(fixture.inventoryKeys[1]);
  });

  it("disables unavailable uploads while allowing image URLs and product metadata to save", async () => {
    const fixture = apiFixture({ storage: { ...localStorageStatus, provider: "s3", configured: false, uploadsEnabled: false, durable: false, reason: "S3_CONFIGURATION_INCOMPLETE" } });
    await mount(fixture); await fillNew();
    expect(host.querySelector('input[type="file"]')!.matches(":disabled")).toBe(true);
    expect(host.textContent).toContain("Uploads are disabled until the S3 configuration is complete");
    await input('input[placeholder="https://example.com/product.webp"]', "https://images.example/linked.webp");
    await act(async () => { Array.from(host.querySelectorAll("button")).find(button => button.textContent?.trim() === "Add image URL")!.click(); });
    await save();
    expect(fixture.mutations[0]!.body.media).toEqual([expect.objectContaining({ url: "https://images.example/linked.webp" })]);
    expect(fixture.uploads).toEqual([]);
  });

  it("retries a storage readiness error without describing configuration as a connection", async () => {
    const fixture = apiFixture({ firstStorageFailure: true, storage: { ...localStorageStatus, provider: "s3" } });
    await mount(fixture);
    expect(host.querySelector('input[type="file"]')!.matches(":disabled")).toBe(true);
    expect(host.textContent).toContain("Storage status temporarily unavailable");
    await act(async () => { Array.from(host.querySelectorAll("button")).find(button => button.textContent === "Check again")!.click(); });
    expect(host.querySelector('input[type="file"]')!.matches(":disabled")).toBe(false);
    expect(host.textContent).toContain("Connectivity has not been tested");
    expect(host.textContent).not.toContain("connected");
  });

  it("keeps branding URL fields editable when storage is disabled and explains retained assets", async () => {
    const fixture = apiFixture({ storage: { ...localStorageStatus, uploadsEnabled: false, durable: false, reason: "EPHEMERAL_LOCAL_STORAGE" } });
    vi.doMock(apiSource, () => ({ commerceApi: fixture.api }));
    vi.doMock("@tanstack/react-router", () => ({ Link: ({ children }: { children: unknown }) => createElement("a", { href: "/admin/marketing" }, children as string) }));
    const component = await import(brandingSource);
    const config = await import(configSource);
    const { createRoot } = await import("react-dom/client");
    root = createRoot(host);
    await act(async () => { root!.render(createElement(component.BrandingSettingsForm, { form: config.defaultStorefrontConfig, error: "", saving: false, onChange: vi.fn(), onSave: vi.fn(), onUpload: vi.fn() })); });
    expect(Array.from(host.querySelectorAll('input[type="file"]')).every(input => input.matches(":disabled"))).toBe(true);
    expect(host.querySelector('input[placeholder="https://… or /uploads/…"]')!.matches(":disabled")).toBe(false);
    expect(host.textContent).toContain("Published files are retained to protect shared assets");
    expect(host.textContent).not.toContain("uploads are deleted");
  });
});
