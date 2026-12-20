import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const apiSource = "../../src/lib/commerce-api.ts";
const couponsSource = "../../src/components/portal/AdminCouponsWorkspace.tsx";
const promotionsSource = "../../src/components/portal/AdminPromotionsWorkspace.tsx";
let dom: JSDOM, host: HTMLDivElement, root: Root | undefined;

function gate() {
  let resolve!: () => void;
  return { promise: new Promise<void>(done => { resolve = done; }), finish: () => resolve() };
}
const coupon = (code = "EXISTING") => ({ code, type: "PERCENTAGE", value: 10, minimumSpend: 0, minimumQuantity: 0, startsAt: Date.now() - 60_000, endsAt: Date.now() + 86_400_000, enabled: true, used: 0, perUserLimit: 1, appliesTo: "ALL_PRODUCTS", productIds: [] });
const campaigns = { welcomePopupEnabled: false, announcementBars: [], banners: [], popups: [] };

async function mount(kind: "coupons" | "promotions", api: ReturnType<typeof vi.fn>) {
  vi.doMock(apiSource, () => ({ commerceApi: api }));
  vi.doMock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
  const source = kind === "coupons" ? couponsSource : promotionsSource;
  const component = await import(source);
  const { createRoot } = await import("react-dom/client");
  root = createRoot(host);
  await act(async () => { root!.render(createElement(kind === "coupons" ? component.AdminCouponsWorkspace : component.AdminPromotionsWorkspace)); });
}
async function enter(selector: string, value: string) {
  const field = host.querySelector<HTMLInputElement>(selector)!;
  expect(field).toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
}
const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent?.trim() === label)!;
async function submitCoupon() { await act(async () => { host.querySelector("form")!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })); }); }

beforeEach(() => {
  vi.resetModules();
  dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://pikaanghana.example" });
  vi.stubGlobal("window", dom.window); vi.stubGlobal("document", dom.window.document);
  vi.stubGlobal("navigator", dom.window.navigator); vi.stubGlobal("HTMLElement", dom.window.HTMLElement);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host);
});
afterEach(async () => {
  if (root) await act(async () => { root!.unmount(); });
  root = undefined; vi.doUnmock(apiSource); vi.doUnmock("sonner");
  dom.window.close(); vi.unstubAllGlobals();
});

it("uses create-only coupon writes, then deliberate edit writes without replacing the code", async () => {
  const writes: Array<{ headers: Headers; body: ReturnType<typeof coupon> }> = [];
  let items: ReturnType<typeof coupon>[] = [];
  const api = vi.fn(async (path: string, init: RequestInit = {}) => {
    if (path.startsWith("/api/v1/admin/products?")) return { items: [], pagination: { totalPages: 0 } };
    if (path === "/api/v1/admin/coupons" && init.method === "PUT") {
      const body = JSON.parse(String(init.body)); writes.push({ headers: new Headers(init.headers), body });
      const saved = { ...coupon(body.code), ...body }; items = [saved]; return saved;
    }
    if (path === "/api/v1/admin/coupons") return structuredClone(items);
    throw new Error(`Unexpected request: ${path}`);
  });
  await mount("coupons", api); await enter('input[placeholder="WELCOME10"]', "NEW10"); await enter('input[placeholder="No minimum"]', "3"); await submitCoupon();
  expect(writes[0]!.headers.get("If-None-Match")).toBe("*");
  expect(writes[0]!.body.minimumQuantity).toBe(3);
  await act(async () => { host.querySelector<HTMLButtonElement>(".coupon-edit")!.click(); });
  expect(host.querySelector<HTMLInputElement>('input[placeholder="WELCOME10"]')!.disabled).toBe(true);
  await submitCoupon();
  expect(writes).toHaveLength(2);
  expect(writes[1]!.headers.get("If-None-Match")).toBeNull();
  expect(writes[1]!.body.code).toBe("NEW10");
  expect(writes[1]!.body.minimumQuantity).toBe(3);
});

it("shows coupon performance for the selected date range", async () => {
  const api = vi.fn(async (path: string) => {
    if (path.startsWith("/api/v1/admin/products?")) return { items: [], pagination: { totalPages: 0 } };
    if (path.startsWith("/api/v1/admin/coupons/performance?")) return { truncated: false, rows: [{ code: "REPORT10", currency: "INR", placed: 3, unpaid: 1, closed: 0, orders: 2, orderValue: 1090, itemDiscount: 100, itemDiscountUnknown: 1, freeShippingOrders: 1 }] };
    return [];
  });
  await mount("coupons", api);
  await enter('.coupon-performance label:first-child input', "2026-12-01");
  await enter('.coupon-performance label:nth-child(2) input', "2026-12-20");
  await act(async () => { host.querySelector('.coupon-performance form')!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })); });
  expect(api).toHaveBeenCalledWith("/api/v1/admin/coupons/performance?from=2026-12-01&to=2026-12-20");
  expect(host.querySelector(".coupon-performance-results")?.textContent).toContain("REPORT10");
  expect(host.querySelector(".coupon-performance-results")?.textContent).toContain("1 older order has no recorded coupon amount.");
});

it("locks coupon edits during saves and retains the draft after a rejected write", async () => {
  const pending = gate(); let writes = 0;
  const api = vi.fn(async (path: string, init: RequestInit = {}) => {
    if (path.startsWith("/api/v1/admin/products?")) return { items: [], pagination: { totalPages: 0 } };
    if (init.method === "PUT") { writes++; await pending.promise; throw new Error("Fixture write rejected"); }
    return [];
  });
  await mount("coupons", api); await enter('input[placeholder="WELCOME10"]', "RETRY10");
  await submitCoupon();
  expect(button("New coupon").disabled).toBe(true);
  expect(host.querySelector('input[placeholder="WELCOME10"]')!.matches(":disabled")).toBe(true);
  await submitCoupon(); expect(writes).toBe(1);
  await act(async () => { pending.finish(); });
  expect(host.querySelector<HTMLInputElement>('input[placeholder="WELCOME10"]')!.value).toBe("RETRY10");
  expect(host.textContent).toContain("Fixture write rejected");
  expect(button("New coupon").disabled).toBe(false);
});

it("does not falsely display a paused coupon when the pause request fails", async () => {
  dom.window.confirm = () => true;
  const api = vi.fn(async (path: string, init: RequestInit = {}) => {
    if (path.startsWith("/api/v1/admin/products?")) return { items: [], pagination: { totalPages: 0 } };
    if (init.method === "DELETE") throw new Error("Fixture pause rejected");
    return [coupon()];
  });
  await mount("coupons", api);
  await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Pause coupon EXISTING"]')!.click(); });
  expect(host.querySelector(".coupon-status")!.textContent).toBe("Active");
  expect(host.textContent).toContain("Fixture pause rejected");
});

it("creates collision-resistant quick coupons with a conditional write and prevents overlapping promotion edits", async () => {
  const pending = gate(); const writes: RequestInit[] = [];
  const api = vi.fn(async (path: string, init: RequestInit = {}) => {
    if (path === "/api/v1/admin/promotions") return campaigns;
    if (!init.method) return [coupon("OFFER10")];
    writes.push(init); await pending.promise;
    return { ...coupon(), ...JSON.parse(String(init.body)) };
  });
  await mount("promotions", api);
  await act(async () => { button("Quick coupon").click(); });
  const body = JSON.parse(String(writes[0]!.body));
  expect(body.code).toMatch(/^OFFER[A-F0-9]{12}$/);
  expect(new Headers(writes[0]!.headers).get("If-None-Match")).toBe("*");
  expect(button("Popup").disabled).toBe(true);
  expect(button("Quick coupon").matches(":disabled")).toBe(true);
  await act(async () => { button("Quick coupon").click(); });
  expect(writes).toHaveLength(1);
  await act(async () => { pending.finish(); });
  expect(host.textContent).toContain(body.code);
  expect(host.textContent).toContain("OFFER10");
});

it("retains an unsaved offer when its publication fails", async () => {
  const api = vi.fn(async (path: string, init: RequestInit = {}) => {
    if (init.method === "PUT") throw new Error("Fixture promotion rejected");
    return path === "/api/v1/admin/promotions" ? campaigns : [];
  });
  await mount("promotions", api);
  await act(async () => { button("Popup").click(); });
  expect(host.querySelector<HTMLInputElement>('.campaign-edit-fields input[value="Welcome offer"]')!.value).toBe("Welcome offer");
  await act(async () => { button("Publish all").click(); });
  expect(host.textContent).toContain("Fixture promotion rejected");
  expect(host.querySelector<HTMLInputElement>('.campaign-edit-fields input[value="Welcome offer"]')!.value).toBe("Welcome offer");
  expect(button("Publish all").disabled).toBe(false);
});

it.each(["Scheduled", "Expired"])("shows %s coupon timing rather than calling every enabled offer active", async state => {
  const timing = state === "Scheduled" ? { startsAt: Date.now() + 86_400_000 } : { endsAt: Date.now() - 86_400_000 };
  const api = vi.fn(async (path: string) => path === "/api/v1/admin/promotions" ? campaigns : [{ ...coupon(), ...timing }]);
  await mount("promotions", api);
  expect(host.querySelector(".campaign-list em")!.textContent).toBe(state);
});
