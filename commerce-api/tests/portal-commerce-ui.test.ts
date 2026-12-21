import { JSDOM } from "jsdom";
import { act, createElement, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiSource = "../../src/lib/commerce-api.ts";
const authSource = "../../src/lib/portal-auth.ts";
const firebaseSource = "../../src/lib/firebase-auth.ts";
const configSource = "../../src/lib/storefront-config.tsx";
const wishlistSource = "../../src/lib/commerce-wishlist.ts";
const ordersSource = "../../src/components/portal/AdminPortal.tsx";
const customerSource = "../../src/components/portal/CustomerPortal.tsx";
const returnsSource = "../../src/components/portal/customer-ops/ReturnsWorkspace.tsx";
const createReturnSource = "../../src/components/portal/customer-ops/CreateReturnForm.tsx";
const reasonCatalogSource = "../../src/components/portal/customer-ops/ReturnReasonCatalog.tsx";
const customerReturnsSource = "../../src/components/portal/customer-service/CustomerReturnsWorkspace.tsx";
const trackSource = "../../src/components/store/CommerceFlowPages.tsx";
const storeHeaderSource = "../../src/components/store/StoreHeader.tsx";
const shellSource = "../../src/components/portal/PortalShell.tsx";
const invoicingSource = "../../src/components/portal/AdminInvoicing.tsx";
const heroEditorSource = "../../src/components/portal/AdminHeroSlides.tsx";
let dom: JSDOM;
let host: HTMLDivElement;
let root: Root | undefined;
let query = "";
let media: { matches: boolean; addEventListener: (name: string, callback: () => void) => void; removeEventListener: (name: string, callback: () => void) => void; change: (value: boolean) => void };

function order(id = "order-42") {
  return { id, number: id === "order-42" ? "PG-42" : "PG-99", status: "RETURNED", createdAt: "2026-12-07T00:00:00Z", customer: { name: "Fixture buyer", email: "buyer@example.test" }, address: {}, lineItems: [{ variantId: "v1", name: "Fixture dress", sku: "DRESS", quantity: 1, unitPrice: 100, tax: 18, lineTotal: 118 }], totals: { subtotal: 100, tax: 18, shipping: 0, discount: 0, total: 118, currency: "INR" }, payment: { provider: "cashfree", status: "SUCCEEDED", refundedAmount: 0, refundableAmount: 118, refunds: [], amount: 118, currency: "INR" }, shipping: { shipment: null, selection: null }, history: [] };
}
function receivedReturn(orderId = "order-42") {
  return { id: "return-42", status: "RECEIVED", order: { id: orderId, number: "PG-42", total: 118, currency: "INR" }, customer: { id: "customer", name: "Fixture buyer", email: "buyer@example.test", mobile: null }, reason: "Damaged garment", notes: null, createdAt: "2026-12-07T00:00:00Z", updatedAt: "2026-12-07T00:00:00Z", itemCount: 1, refund: null, items: [{ id: "line", orderItemId: "line", name: "Fixture dress", sku: "DRESS", quantity: 1, condition: null }] };
}
async function mockBoundary(api: ReturnType<typeof vi.fn>) {
  vi.doMock(apiSource, () => ({ commerceApi: api, commerceDownload: vi.fn(), clearAccessToken: vi.fn(), sessionExpiredEvent: "fixture-session-expired", CommerceApiError: class extends Error { status = 500; code = "FIXTURE"; } }));
  vi.doMock(authSource, () => ({ hasPortalPermission: () => true, loadPortalSession: vi.fn(), logoutPortalSession: vi.fn() }));
  vi.doMock(firebaseSource, () => ({ prepareFirebaseAuth: vi.fn(), firebaseGoogleCredential: vi.fn(), firebaseAuthMessage: vi.fn() }));
  vi.doMock(wishlistSource, () => ({ removeWishlistProduct: vi.fn() }));
  vi.doMock(configSource, () => ({ useStorefrontConfig: () => ({ storeName: "pikaanghana", logoUrl: "" }), defaultStorefrontConfig: { storeName: "pikaanghana" }, publishStorefrontConfig: vi.fn() }));
  vi.doMock(storeHeaderSource, () => ({ StorePage: ({ children }: { children: ReactNode }) => children }));
  vi.doMock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
  vi.doMock("@tanstack/react-router", () => ({
    useLocation: () => ({ searchStr: query, pathname: "/admin/orders" }), useNavigate: () => vi.fn(),
    Link: (props: Record<string, unknown>) => {
      const target = props.to === "/admin/$section" ? "/admin/" + (props.params as { section: string }).section : String(props.to || "/");
      const search = props.search ? "?" + new URLSearchParams(props.search as Record<string, string>).toString() : "";
      return createElement("a", { href: target + search, className: props.className as string, onClick: props.onClick as () => void, "aria-label": props["aria-label"] as string, "aria-current": props["aria-current"] as "page" | undefined }, props.children as ReactNode);
    },
  }));
}
async function mount(path: string, name: string, props: Record<string, unknown> = {}) {
  const component = await import(path);
  const { createRoot } = await import("react-dom/client");
  root = createRoot(host);
  await act(async () => { root!.render(createElement(component[name], props)); });
}
async function setValue(selector: string, value: string) {
  const element = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
  expect(element, selector).toBeTruthy();
  await act(async () => {
    const prototype = element instanceof dom.window.HTMLTextAreaElement ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    element.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  });
}
async function click(selector: string) { await act(async () => { host.querySelector<HTMLButtonElement>(selector)!.click(); }); }
async function settle() { await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); }); }

beforeEach(() => {
  vi.resetModules(); query = "";
  dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://pikaanghana.example", pretendToBeVisual: true });
  for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "Node", "NodeFilter", "Element", "MutationObserver", "CustomEvent", "Event", "KeyboardEvent", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const) vi.stubGlobal(name, name === "window" ? dom.window : (dom.window as unknown as Record<string, unknown>)[name]);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("sessionStorage", dom.window.sessionStorage);
  vi.stubGlobal("localStorage", dom.window.localStorage);
  const listeners = new Set<() => void>();
  media = { matches: true, addEventListener: (_name, listener) => { listeners.add(listener); }, removeEventListener: (_name, listener) => { listeners.delete(listener); }, change: value => { media.matches = value; listeners.forEach(listener => listener()); } };
  Object.defineProperty(dom.window, "matchMedia", { value: () => media });
  host = document.createElement("div"); document.body.append(host);
});
afterEach(async () => {
  if (root) await act(async () => { root!.unmount(); });
  root = undefined;
  for (const path of [apiSource, authSource, firebaseSource, configSource, wishlistSource, storeHeaderSource, "sonner", "@tanstack/react-router"]) vi.doUnmock(path);
  dom.window.close(); vi.unstubAllGlobals();
});

describe("portal commerce UI boundaries", () => {
  it("requires confirmation before removing an owned homepage slide", async () => {
    const slide = { id: "slide-1", alt: "Rose kurta on a neutral background", imageUrl: "/api/v1/storefront/hero-slides/slide-1/image" };
    const api = vi.fn(async (_path: string, options?: RequestInit) => ({ slides: options?.method === "DELETE" ? [] : [slide] }));
    await mockBoundary(api);
    await mount(heroEditorSource, "AdminHeroSlides", { editable: true });
    await click('button[aria-label="Delete slide 1"]');
    expect(host.querySelector('[aria-label="Confirm deletion of slide 1"]')).toBeTruthy();
    expect(api).toHaveBeenCalledTimes(1);
    await click(".hero-slide-admin-confirm .primary");
    expect(api).toHaveBeenLastCalledWith("/api/v1/admin/hero-slides/slide-1", { method: "DELETE" });
    expect(host.querySelector('img[alt="Rose kurta on a neutral background"]')).toBeNull();
    expect(host.textContent).toContain("Slide and image permanently deleted.");
  });

  it("previews unsaved seller edits without publishing them and saves only changed identity fields", async () => {
    const seller = { storeName: "pikaanghana", legalName: "", businessGstin: "", businessAddress: "", email: "", phone: "", logoUrl: "" };
    const saveCommerceDownload = vi.fn();
    const api = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api/v1/admin/gst") return { policy: { categoryRules: [] } };
      return init?.method === "PATCH" ? { ...seller, ...JSON.parse(String(init.body)) } : seller;
    });
    await mockBoundary(api);
    vi.doMock(apiSource, () => ({ commerceApi: api, saveCommerceDownload }));
    await mount(invoicingSource, "AdminInvoicing", { canReadSettings: true, canEditSettings: true });
    await setValue('input[autocomplete="organization"]', "Sample Firm");
    expect(host.querySelector(".invoice-paper")?.textContent).toContain("Sample Firm");
    await click('button[value="preview"]');
    expect(saveCommerceDownload).toHaveBeenCalledWith("/api/v1/admin/invoicing/preview", "sample-invoice.pdf", { method: "POST", body: '{"legalName":"Sample Firm"}' });
    expect(api.mock.calls.some(([, options]) => options?.method === "PATCH")).toBe(false);
    await click(".invoice-form button.primary");
    expect(api).toHaveBeenCalledWith("/api/v1/admin/invoicing", { method: "PATCH", body: '{"legalName":"Sample Firm"}' });
    expect(host.querySelector('[role="status"]')?.textContent).toBe("Seller details saved.");
  });

  it("lets order staff find invoices without fetching firm settings", async () => {
    const api = vi.fn(async () => ({ items: [order()], pagination: { totalPages: 1 } }));
    const saveCommerceDownload = vi.fn();
    await mockBoundary(api);
    vi.doMock(apiSource, () => ({ commerceApi: api, saveCommerceDownload }));
    await mount(invoicingSource, "AdminInvoicing", { canReadOrders: true });
    expect(host.querySelector('input[autocomplete="organization"]')).toBeNull();
    expect(api.mock.calls).toHaveLength(1);
    expect(api).toHaveBeenCalledWith(expect.stringContaining("/api/v1/admin/orders?"), expect.any(Object));
    expect(host.querySelector('a[href="/admin/orders?orderId=order-42"]')).toBeTruthy();
    await click(".invoice-order-list button");
    expect(saveCommerceDownload).toHaveBeenCalledWith("/api/v1/orders/order-42/invoice", "invoice-PG-42.pdf");
  });

  it("combines payment, fulfilment, channel and customer filters and shows their order badges", async () => {
    const item = { ...order(), orderView: { payment: "PARTIALLY_PAID", fulfilment: "PARTIALLY_FULFILLED", channel: "ONLINE_STORE" } };
    const api = vi.fn(async () => ({ items: [item], pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 }, summary: { totalOrders: 1, activeCount: 1, readyToShip: 0, orderValue: 118, currency: "INR" } }));
    await mockBoundary(api); await mount(ordersSource, "AdminOrdersPanel");
    const filters = [...host.querySelectorAll<HTMLSelectElement>(".admin-order-view-filters select")];
    const choose = async (label: string, value: string) => {
      const field = filters.find(element => element.parentElement?.textContent?.startsWith(label));
      expect(field).toBeDefined();
      await act(async () => { field!.value = value; field!.dispatchEvent(new dom.window.Event("change", { bubbles: true })); });
    };
    await choose("Payment", "PARTIALLY_PAID");
    await choose("Fulfilment", "PARTIALLY_FULFILLED");
    await choose("Sales channel", "ONLINE_STORE");
    await setValue('input[placeholder="Name, email or phone"]', "buyer@example.test");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 320)); });
    const lastCall = api.mock.calls.at(-1) as unknown as [string];
    const params = new URL(lastCall[0], "https://pikaanghana.example").searchParams;
    expect(Object.fromEntries(params)).toMatchObject({ page: "1", customer: "buyer@example.test", payment: "PARTIALLY_PAID", fulfilment: "PARTIALLY_FULFILLED", channel: "ONLINE_STORE" });
    const row = host.querySelector('[aria-label="Order list"] button');
    expect(row?.textContent).toContain("Partially paid · Partially fulfilled");
    expect(row?.textContent).toContain("Online store");
  });

  it("loads an exact order in Admin Returns and submits only the selected quantities with its policy reason", async () => {
    const onCreated = vi.fn();
    const lookup = {
      order: { id: "order-42", number: "PG-42", status: "DELIVERED", guest: true },
      eligibility: { eligible: true, reason: null, remainingItems: [
        { variantId: "v1", name: "Fixture dress", sku: "DRESS", quantity: 2 },
        { variantId: "v2", name: "Fixture kurta", sku: "KURTA", quantity: 1 },
      ] },
      reasons: [{ code: "WRONG_ITEM", label: "Wrong item delivered" }],
    };
    const api = vi.fn(async (path: string, _init?: RequestInit) => path.includes("order-lookup") ? lookup : { ...receivedReturn(), status: "REQUESTED" });
    await mockBoundary(api);
    await mount(createReturnSource, "CreateReturnForm", { initialNumber: "#PG-42", onCreated });
    const forms = () => [...host.querySelectorAll("form")];
    const submit = (form: HTMLFormElement) => act(async () => { form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })); });
    await submit(forms()[0]!);
    expect(api.mock.calls[0]).toEqual(["/api/v1/admin/returns/order-lookup?number=%23PG-42"]);
    expect(host.textContent).toContain("Guest checkout");
    await setValue('input[aria-label="Quantity to return for Fixture dress (DRESS)"]', "1");
    const select = host.querySelector("select")!;
    await act(async () => { select.value = "WRONG_ITEM"; select.dispatchEvent(new dom.window.Event("change", { bubbles: true })); });
    await act(async () => {
      const details = host.querySelector("textarea")!;
      Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value")!.set!.call(details, "Customer reports the wrong item");
      details.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    await submit(forms()[1]!);
    expect(api.mock.calls[1]).toEqual(["/api/v1/admin/returns", {
      method: "POST", headers: { "Idempotency-Key": expect.any(String) },
      body: JSON.stringify({ orderId: "order-42", reasonCode: "WRONG_ITEM", details: "Customer reports the wrong item", items: [{ variantId: "v1", quantity: 1 }] }),
    }]);
    expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: "return-42", status: "REQUESTED" }));
  });

  it("shows verified guest shipment events after requiring the checkout contact", async () => {
    query = "?orderNumber=PG-42";
    const api = vi.fn(async () => ({ number: "PG-42", status: "OUT_FOR_DELIVERY", history: [{ to: "SHIPPED", at: "2026-12-07T00:00:00Z" }], shipment: { courier: "Fixture courier", status: "OUT_FOR_DELIVERY", events: [{ status: "AT LOCAL DEPOT", occurredAt: "2026-12-07T03:00:00Z" }] } }));
    await mockBoundary(api); await mount(trackSource, "TrackPage");
    const inputs = host.querySelectorAll("input");
    expect(inputs[0]?.value).toBe("PG-42");
    expect(inputs[1]?.value).toBe("");
    expect(api).not.toHaveBeenCalled();
    await setValue("form label:nth-child(2) input", "fixture@example.test");
    await act(async () => { host.querySelector("form")!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })); });
    expect(api).toHaveBeenCalledWith("/api/v1/orders/track", { method: "POST", body: JSON.stringify({ orderNumber: "PG-42", contact: "fixture@example.test" }) });
    expect(host.querySelector('[aria-label="Shipment information"]')?.textContent).toContain("Fixture courier");
    expect(host.querySelector('[aria-label="Courier updates"]')?.textContent).toContain("At Local Depot");
    expect(host.textContent).not.toContain("Download invoice PDF");
    await setValue("form label:nth-child(2) input", "someone-else@example.test");
    expect(host.querySelector(".tracking-result")).toBeNull();
  });

  it("tracks through the signed-in account and links its exact order to support and invoice", async () => {
    query = "?orderNumber=PG-42";
    const api = vi.fn(async () => ({ number: "PG-42", status: "DELIVERED", history: [], invoiceId: "order-42", supportOrderId: "order-42" }));
    await mockBoundary(api); await mount(trackSource, "TrackPage");
    const track = [...host.querySelectorAll("button")].find(button => button.textContent === "Track from my account");
    await act(async () => track!.click());
    expect(api).toHaveBeenCalledWith("/api/v1/account/orders/track", { method: "POST", body: JSON.stringify({ orderNumber: "PG-42" }) });
    expect(host.querySelector('a[href="/account?tab=Support&orderId=order-42"]')?.textContent).toContain("Contact customer support");
    expect(host.textContent).toContain("Download invoice PDF");
  });

  it("lets an authenticated customer track and return the exact order from the order card", async () => {
    const api = vi.fn(async () => [{
      id: "order-42", number: "PG-42", status: "DELIVERED", createdAt: "2026-12-07T00:00:00Z", lines: [], total: 118,
      returnEligibility: { eligible: true, remainingItems: [{ variantId: "v1", quantity: 1 }], reason: null },
      history: [{ to: "DELIVERED", at: "2026-12-08T00:00:00Z" }],
      shipment: { courier: "Fixture courier", status: "DELIVERED", awb: "AWB-42", trackingUrl: "https://carrier.example.test/awb-42" },
    }]);
    await mockBoundary(api); await mount(customerSource, "CustomerOrdersPanel");
    const tracking = host.querySelector<HTMLDetailsElement>(".customer-order-tracking")!;
    expect(tracking.querySelector("summary")?.textContent).toBe("Track order");
    expect(tracking.textContent).toContain("AWB-42");
    expect(tracking.querySelector("a")?.href).toBe("https://carrier.example.test/awb-42");
    expect(host.querySelector('a[href="/account?tab=Returns&orderId=order-42"]')?.textContent).toContain("Request a return");
    expect(api.mock.calls).toEqual([["/api/v1/account/orders"]]);
  });

  it("shows self-service cancellation only when the API permits it and requires an explicit confirmation", async () => {
    const initial = { id: "order-42", number: "PG-42", status: "CONFIRMED", createdAt: "2026-12-07T00:00:00Z", lines: [], total: 118, canCancel: true };
    let cancelled = false;
    const api = vi.fn(async (path: string) => {
      if (path.endsWith("/cancel")) { cancelled = true; return { status: "CANCELLED" }; }
      return [cancelled ? { ...initial, status: "CANCELLED", canCancel: false } : initial, { ...initial, id: "packed", number: "PG-44", status: "PACKED", canCancel: false }];
    });
    await mockBoundary(api);
    await mount(customerSource, "CustomerOrdersPanel");
    const buttons = [...host.querySelectorAll<HTMLButtonElement>("button")].filter(button => button.textContent === "Cancel order");
    expect(buttons).toHaveLength(1);
    await act(async () => buttons[0]!.click());
    expect(api.mock.calls).toEqual([["/api/v1/account/orders"]]);
    const dialog = document.body.querySelector('[role="dialog"]');
    const confirm = [...dialog?.querySelectorAll<HTMLButtonElement>("button") || []].find(button => button.textContent === "Confirm cancellation");
    expect(confirm).toBeDefined();
    await act(async () => confirm!.click());
    expect(api).toHaveBeenCalledWith("/api/v1/account/orders/order-42/cancel", { method: "POST" });
    expect(host.textContent).toContain("Cancelled");
    expect(host.textContent).not.toContain("Cancel order");
  });

  it("submits a customer replacement selection and shows its pending status", async () => {
    const customerOrder = { id: "order-42", number: "PG-42", status: "DELIVERED", createdAt: "2026-12-07T00:00:00Z", total: 118,
      lines: [{ variantId: "original-variant", name: "Fixture dress", sku: "DRESS", quantity: 1 }],
      returnEligibility: { eligible: true, remainingItems: [{ variantId: "original-variant", quantity: 1 }] } };
    let created: unknown;
    const api = vi.fn(async (path: string, init?: RequestInit) => {
      if (path.endsWith("/exchange-options")) return [{ id: "replacement-variant", name: "Fixture dress", title: "Large", sku: "DRESS-L", available: 2, returnVariantIds: ["original-variant"] }];
      if (path.endsWith("/orders")) return [customerOrder];
      if (path.endsWith("/returns/reasons")) return [{ code: "CUSTOM_DAMAGE", label: "Damage on delivery" }];
      if (init?.method === "POST") {
        created = { id: "request-42", orderId: "order-42", reason: "The original arrived damaged", status: "REQUESTED", items: [], createdAt: customerOrder.createdAt, updatedAt: customerOrder.createdAt,
          exchange: { name: "Fixture dress", sku: "DRESS-L", quantity: 1, status: "REQUESTED", differenceMinor: null } };
        return created;
      }
      return created ? [created] : [];
    });
    await mockBoundary(api);
    await mount(customerReturnsSource, "CustomerReturnsWorkspace", { initialOrderId: customerOrder.id });
    expect(host.querySelector('#customer-return-form button[type=submit]')?.hasAttribute("disabled")).toBe(true);
    await act(async () => { const field = host.querySelector<HTMLSelectElement>('[name="reasonCode"]')!; field.value = "CUSTOM_DAMAGE"; field.dispatchEvent(new Event("change", { bubbles: true })); });
    await setValue("#customer-return-form textarea", "The original arrived damaged");
    const checkbox = [...host.querySelectorAll<HTMLLabelElement>("label")].find(label => label.textContent?.includes("Request a replacement"))?.querySelector("input");
    expect(checkbox).toBeDefined();
    await act(async () => checkbox!.click());
    const select = [...host.querySelectorAll<HTMLSelectElement>("select")].find(element => element.textContent?.includes("DRESS-L"));
    expect(select).toBeDefined();
    await act(async () => { select!.value = "replacement-variant"; select!.dispatchEvent(new Event("change", { bubbles: true })); });
    const submit = host.querySelector<HTMLButtonElement>("#customer-return-form button[type=submit]");
    expect(submit?.disabled).toBe(false);
    await act(async () => submit!.click());
    expect(api).toHaveBeenCalledWith("/api/v1/account/returns", { method: "POST", body: JSON.stringify({ orderId: customerOrder.id, reason: "The original arrived damaged", reasonCode: "CUSTOM_DAMAGE", items: [{ variantId: "original-variant", quantity: 1 }], replacementVariantId: "replacement-variant" }), headers: { "Idempotency-Key": expect.any(String) } });
    expect(host.textContent).toContain("Replacement · requested");
  });

  it("lets staff add a reason while retaining its revision and hides editing controls from viewers", async () => {
    const existing = { code: "DAMAGED", label: "Damaged product", enabled: true };
    const newReason = { code: "MISSING_ITEM", label: "Parcel missing an item", enabled: true };
    const endpoint = "/api/v1/admin/returns/reason-catalog";
    const api = vi.fn(async (_path: string, init?: RequestInit) => init?.method === "PUT" ? { revision: 2, reasons: [existing, newReason] } : { revision: 1, reasons: [existing] });
    await mockBoundary(api);
    await mount(reasonCatalogSource, "ReturnReasonCatalog", { canEdit: false });
    await act(async () => { host.querySelector("details")!.open = true; });
    await settle();
    expect(host.textContent).not.toContain("Save return reasons");
    expect(host.querySelector<HTMLInputElement>('input[value="DAMAGED"]')?.readOnly).toBe(true);
    await act(async () => root!.unmount());
    await mount(reasonCatalogSource, "ReturnReasonCatalog", { canEdit: true });
    await act(async () => { host.querySelector("details")!.open = true; });
    await settle();
    const add = [...host.querySelectorAll("button")].find(button => button.textContent?.includes("Add reason"));
    expect(add).toBeDefined();
    await act(async () => add!.click());
    await setValue('.return-reason-catalog-row:last-child input[pattern]', newReason.code);
    await setValue('.return-reason-catalog-row:last-child input[minlength]', newReason.label);
    await act(async () => host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    expect(api).toHaveBeenCalledWith(endpoint, { method: "PUT", body: JSON.stringify({ revision: 1, reasons: [existing, newReason] }) });
    expect(host.textContent).toContain("Return reasons saved.");
  });

  it.each(["order-42", "stale-order"])("opens the return form for %s only when that order remains eligible", async (initialOrderId) => {
    const api = vi.fn(async (path: string) => path.endsWith("/orders") ? ["other", "order-42"].map(id => ({
      id, number: id, status: "DELIVERED", createdAt: id === "other" ? "2026-12-08T00:00:00Z" : "2026-12-07T00:00:00Z", total: 118, lines: [],
      returnEligibility: { eligible: true, remainingItems: [{ variantId: "v1", quantity: 1 }], reason: null },
    })) : []);
    await mockBoundary(api); await mount(customerReturnsSource, "CustomerReturnsWorkspace", { initialOrderId });
    const selector = host.querySelector<HTMLSelectElement>("#customer-return-form select");
    if (initialOrderId === "order-42") expect(selector?.value).toBe("order-42");
    else { expect(selector).toBeNull(); expect(host.textContent).toContain("selected order is no longer eligible"); }
  });

  it("does not expose status, dispatch, or refund reconciliation to a read-only staff member", async () => {
    const fixture = { ...order(), status: "PACKED", payment: { ...order().payment, refunds: [{ id: "refund-fixture", amount: 1, status: "PENDING" }] }, shipping: { shipment: null, selection: { provider: "manual" } } };
    const api = vi.fn(async () => ({ items: [fixture], pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 }, summary: { totalOrders: 1 } }));
    await mockBoundary(api); await mount(ordersSource, "AdminOrdersPanel");
    expect(host.querySelector(".manual-shipment-fields")).toBeNull();
    expect(host.textContent).toContain("with shipping permission");
    expect(host.textContent).not.toContain("Check refund status");
    const sections = [...host.querySelectorAll(".admin-order-actions")];
    const mutations = sections.find(section => section.querySelector("h3")?.textContent === "Next action");
    const documents = sections.find(section => section.querySelector("h3")?.textContent === "Order documents");
    expect(mutations).toBeDefined();
    expect(mutations?.querySelector("button")).toBeNull();
    expect([...documents?.querySelectorAll("button") || []].map(button => button.textContent)).toEqual(["Invoice PDF", "Packing slip PDF"]);
  });

  it("allows a shipping manager to resume a packed shipment awaiting an AWB", async () => {
    const fixture = { ...order(), status: "PACKED", shipping: { shipment: { status: "AWAITING_AWB" }, selection: { provider: "shiprocket" } } };
    const api = vi.fn(async () => ({ items: [fixture], pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 }, summary: { totalOrders: 1 } }));
    await mockBoundary(api); await mount(ordersSource, "AdminOrdersPanel", { canDispatch: true });
    const retry = host.querySelector<HTMLButtonElement>(".admin-order-actions button");
    expect(retry?.textContent).toContain("Retry AWB assignment");
    expect(retry?.disabled).toBe(false);
  });

  it("starts the Shipping queue at packed orders and submits dispatch through the shipment endpoint", async () => {
    const fixture = { ...order(), status: "PACKED", shipping: { shipment: null, selection: { provider: "manual", service: "STANDARD" } } };
    const api = vi.fn(async (path: string, init?: RequestInit) => {
      if (init?.method === "POST") return { shipment: { status: "SHIPPED" }, order: { ...fixture, status: "SHIPPED" } };
      expect(new URL(path, "https://pikaanghana.example").searchParams.get("status")).toBe("PACKED");
      return { items: [fixture], pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 }, summary: { totalOrders: 1 } };
    });
    await mockBoundary(api); await mount(ordersSource, "AdminOrdersPanel", { shippingQueue: true, canDispatch: true });
    expect(host.querySelector(".admin-orders-heading h2")?.textContent).toBe("Shipping queue");
    expect(host.querySelector<HTMLSelectElement>('.admin-order-toolbar select')?.value).toBe("PACKED");
    await setValue(".manual-shipment-fields input[required]", "Fixture courier");
    await setValue(".manual-shipment-fields input[pattern]:not([type])", "AWB-42");
    await click('.manual-shipment-fields button[type="submit"]');
    expect(api).toHaveBeenCalledWith("/api/v1/admin/orders/order-42/shipment", {
      method: "POST", body: JSON.stringify({ service: "STANDARD", courier: "Fixture courier", awb: "AWB-42" }),
    });
  });

  it("dispatches the selected parcel quantity and displays the returned parcel controls", async () => {
    const previous = order();
    const fixture = { ...previous, status: "PACKED", lineItems: [{ ...previous.lineItems[0]!, orderItemId: "line-1", quantity: 3 }],
      shipping: { shipment: null, selection: { provider: "manual", service: "STANDARD" }, parcels: [] as Array<unknown> },
    };
    const api = vi.fn(async (_path: string, init?: RequestInit) => {
      if (init?.method === "POST") fixture.shipping.parcels = [{ id: "parcel-1", status: "SHIPPED", courier: "Local courier", items: [{ orderItemId: "line-1", name: "Fixture dress", quantity: 1 }] }];
      return { items: [fixture], pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 }, summary: { totalOrders: 1 } };
    });
    await mockBoundary(api); await mount(ordersSource, "AdminOrdersPanel", { canDispatch: true });
    await click('.admin-order-parcels button[aria-expanded="false"]');
    await setValue('.admin-order-parcels input[type="number"]', "1");
    await setValue(".admin-order-parcels input[required]", "Local courier");
    await click('.admin-order-parcels button[type="submit"]');
    expect(api).toHaveBeenCalledWith("/api/v1/admin/orders/order-42/parcels", {
      method: "POST", body: JSON.stringify({ courier: "Local courier", items: [{ orderItemId: "line-1", quantity: 1 }] }),
      headers: { "idempotency-key": expect.any(String) },
    });
    const parcels = host.querySelector(".admin-order-parcels");
    expect(parcels?.textContent).toContain("1 of 3 units dispatched");
    expect(parcels?.textContent).toContain("Mark delivered");
    expect(host.querySelector(".manual-shipment-fields")).toBeNull();
  });

  it.each(["CAPTURED", "REFUNDED"])("offers cancellation after a full refund only (%s)", async paymentStatus => {
    const fixture = { ...order(), status: "CONFIRMED", payment: { ...order().payment, status: paymentStatus } };
    const api = vi.fn(async () => ({ items: [fixture], pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 }, summary: { totalOrders: 1 } }));
    await mockBoundary(api); await mount(ordersSource, "AdminOrdersPanel", { canUpdate: true });
    const actions = host.querySelector(".admin-order-actions");
    const buttons = Array.from(actions?.querySelectorAll("button") || []).map(button => button.textContent);
    if (paymentStatus === "CAPTURED") {
      expect(buttons).toEqual(["Start processing"]);
      expect(actions?.textContent).toContain("complete the online refund first");
    } else expect(buttons).toEqual(["Cancel order"]);
  });

  it("keeps the order list usable when a bookmarked order no longer exists", async () => {
    query = "?orderId=gone";
    const api = vi.fn(async (path: string) => {
      if (path.endsWith("/gone")) throw new Error("Order not found");
      return { items: [order()], pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 }, summary: { totalOrders: 1 } };
    });
    await mockBoundary(api); await mount(ordersSource, "AdminOrdersPanel");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Linked order unavailable");
    expect(host.querySelector(".admin-order-detail h2")?.textContent).toBe("PG-42");
  });

  it("shows the customer's recorded COD reimbursement separately from gateway payments", async () => {
    const fixture = order();
    const api = vi.fn(async () => [{ id: fixture.id, number: fixture.number, status: fixture.status, createdAt: fixture.createdAt, lines: fixture.lineItems, total: 118, currency: "INR", payment: null,
      manualReimbursement: { method: "MANUAL_COD", amount: 30, currency: "INR", status: "PARTIAL", recordedAt: "2026-12-07T00:00:00Z" } }]);
    await mockBoundary(api); await mount(customerSource, "CustomerOrdersPanel");
    const summary = host.querySelector('[aria-label="Recorded COD reimbursement"]')!;
    expect(summary.textContent).toContain("₹30.00");
    expect(summary.textContent).toContain("completed outside the website");
    expect(host.querySelector(".customer-order-summary")!.textContent).toContain("Cash on delivery");
    expect(host.querySelector(".customer-order-lines strong")!.textContent).toBe("₹118.00");
    expect(host.textContent).not.toContain("SUCCEEDED");
    expect(api).toHaveBeenCalledWith("/api/v1/account/orders");
  });

  it("shows the admin a recorded COD reimbursement without inventing a gateway transaction or refund action", async () => {
    query = "?orderId=order-42";
    const fixture = { ...order(), payment: { provider: "COD", status: "NOT_RECORDED", amount: 0, currency: "INR", refundedAmount: 0, refundableAmount: 0, refunds: [] },
      manualReimbursement: { method: "MANUAL_COD", amount: 30, currency: "INR", status: "PARTIAL", recordedAt: "2026-12-07T00:00:00Z" } };
    const api = vi.fn(async (path: string) => path.startsWith("/api/v1/admin/orders?") ? { items: [fixture], pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 }, summary: { totalOrders: 1 } } : fixture);
    await mockBoundary(api); await mount(ordersSource, "AdminOrdersPanel", { canRefund: true });
    expect(host.querySelector('[aria-label="Recorded COD reimbursement"]')!.textContent).toContain("₹30.00");
    expect(host.textContent).toContain("No gateway transaction ID");
    expect(host.querySelector(".admin-refund-submit")).toBeNull();
  });

  it("uses each saved product's GST rate and available variant for wishlist prices", async () => {
    const api = vi.fn(async () => [
      { id: "dress", slug: "dress", name: "Taxed dress", category: "Dresses", taxRate: 18, variants: [{ price: 1, mrp: 1, stock: 0 }, { price: 100, mrp: 100, stock: 2 }] },
      { id: "saree", slug: "saree", name: "Five percent saree", category: "Sarees", taxRate: 5, variants: [{ price: 200, mrp: 200, stock: 2 }] },
    ]);
    await mockBoundary(api); await mount(customerSource, "WishlistPanel");
    const prices = Array.from(host.querySelectorAll(".customer-wishlist article > a > b")).map(node => node.textContent);
    expect(prices).toEqual([expect.stringContaining("118"), expect.stringContaining("210")]);
    expect(api).toHaveBeenCalledWith("/api/v1/wishlist");
  });

  it("links a received return to its exact order and return request without issuing a refund", async () => {
    const api = vi.fn(async (_path: string, _init?: RequestInit) => receivedReturn());
    await mockBoundary(api); await mount(returnsSource, "ReturnDetailContent", { returnId: "return-42", onChanged: vi.fn() });
    const link = host.querySelector<HTMLAnchorElement>('a[href^="/admin/orders"]')!;
    expect(link).toBeTruthy();
    expect(new URL(link.href).searchParams.get("orderId")).toBe("order-42");
    expect(new URL(link.href).searchParams.get("returnRequestId")).toBe("return-42");
    expect(api.mock.calls.every(call => !call[1])).toBe(true);
  });

  it.each(["PENDING", "FAILED"])("loads the linked order, binds its return and reports a %s gateway result accurately", async resultStatus => {
    query = "?orderId=order-42&returnRequestId=return-42";
    const posts: Array<{ body: Record<string, unknown>; key: string | null }> = [];
    const api = vi.fn(async (path: string, init: RequestInit = {}) => {
      if (path.startsWith("/api/v1/admin/orders?")) return { items: [order("other")], pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 }, summary: { totalOrders: 1, activeCount: 0, readyToShip: 0, orderValue: 118, currency: "INR" } };
      if (path === "/api/v1/admin/orders/order-42") return order();
      if (path === "/api/v1/admin/returns/return-42") return receivedReturn();
      if (path.endsWith("/refunds")) { posts.push({ body: JSON.parse(String(init.body)), key: new Headers(init.headers).get("Idempotency-Key") }); return { refund: { status: resultStatus } }; }
      throw new Error("Unexpected fixture request " + path);
    });
    await mockBoundary(api); await mount(ordersSource, "AdminOrdersPanel", { canRefund: true });
    expect(host.querySelector(".admin-order-detail h2")!.textContent).toBe("PG-42");
    await setValue('.admin-refund-amount input', "50");
    await setValue('.admin-refund-form textarea', "Returned damaged garment");
    await click('.admin-refund-confirm input');
    await click('.admin-refund-submit');
    expect(posts).toHaveLength(1);
    expect(posts[0]!.body).toEqual({ amount: 50, reason: "Returned damaged garment", returnRequestId: "return-42" });
    expect(posts[0]!.key!.length).toBeGreaterThan(8);
    if (resultStatus === "FAILED") expect(host.querySelector(".admin-order-alert.error")!.textContent).toContain("rejected by the payment provider");
  });

  it.each(["permission", "mismatched return"])("does not present a gateway refund action for %s", async mode => {
    query = "?orderId=order-42&returnRequestId=return-42";
    const api = vi.fn(async (path: string) => path.startsWith("/api/v1/admin/orders?") ? { items: [order()], pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 }, summary: { totalOrders: 1 } } : receivedReturn(mode === "mismatched return" ? "other" : "order-42"));
    await mockBoundary(api); await mount(ordersSource, "AdminOrdersPanel", { canRefund: mode !== "permission" });
    expect(host.querySelector(".admin-refund-submit")).toBeNull();
    expect(host.textContent).toContain(mode === "permission" ? "does not have permission" : "does not belong to the selected order");
  });

  it("retries a manual reimbursement record with the same key and never calls a provider refund", async () => {
    const detail = { ...receivedReturn(), manualReimbursement: { available: true, eligibleAmount: 118, recordedAmount: 0, remainingAmount: 118, currency: "INR", reason: null, records: [] } };
    const writes: Array<{ path: string; body: Record<string, unknown>; key: string | null }> = [];
    const api = vi.fn(async (path: string, init: RequestInit = {}) => {
      if (!init.method) return detail;
      writes.push({ path, body: JSON.parse(String(init.body)), key: new Headers(init.headers).get("Idempotency-Key") });
      if (writes.length === 1) throw new Error("Record write temporarily unavailable");
      return { ...detail, manualReimbursement: { ...detail.manualReimbursement, recordedAmount: 30, remainingAmount: 88, records: [{ id: "manual-record", amount: 30, currency: "INR", reference: "BANK-REF-1", reason: "External reimbursement completed", recordedAt: "2026-12-07T00:00:00Z", recordedBy: "staff" }] } };
    });
    await mockBoundary(api); await mount(returnsSource, "ReturnDetailContent", { returnId: "return-42", onChanged: vi.fn(), canRefund: true });
    await setValue('.ops-manual-reimbursement input[type="number"]', "30");
    await setValue('.ops-manual-reimbursement input:not([type])', "BANK-REF-1");
    await setValue('.ops-manual-reimbursement textarea', "External reimbursement completed");
    await click('.ops-manual-reimbursement input[type="checkbox"]');
    const submit = async () => { await act(async () => { host.querySelector(".ops-manual-reimbursement")!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })); }); };
    await submit();
    expect(host.textContent).toContain("Record write temporarily unavailable");
    await submit();
    expect(writes).toHaveLength(2);
    expect(writes[0]!.key).toBe(writes[1]!.key);
    expect(writes[1]!.path).toBe("/api/v1/admin/returns/return-42/reimbursements");
    expect(writes[1]!.body).toEqual({ amount: 30, reference: "BANK-REF-1", reason: "External reimbursement completed", confirmedReimbursed: true });
    expect(host.textContent).toContain("BANK-REF-1");
    expect(host.textContent).toContain("does not transfer money");
  });

  it("allows a remaining-quantity return after a prior partial return completed", async () => {
    const previous = { id: "old-return", orderId: "order-42", status: "REFUNDED", reason: "Previously returned one", items: [{ id: "old-line", variantId: "v1", name: "Fixture dress", sku: "DRESS", quantity: 1 }], createdAt: "2026-12-06T00:00:00Z", updatedAt: "2026-12-06T00:00:00Z" };
    const writes: Record<string, unknown>[] = [];
    const api = vi.fn(async (path: string, init: RequestInit = {}) => {
      if (path === "/api/v1/account/orders") return [{ id: "order-42", number: "PG-42", status: "RETURNED", createdAt: "2026-12-05T00:00:00Z", total: 354, lines: [{ variantId: "v1", name: "Fixture dress", sku: "DRESS", quantity: 3, unitPrice: 100, tax: 54 }], returnEligibility: { eligible: true, remainingItems: [{ variantId: "v1", quantity: 2 }], reason: null } }];
      if (path === "/api/v1/account/returns/reasons") return [{ code: "DAMAGED", label: "Item arrived damaged" }];
      if (init.method === "POST") { writes.push(JSON.parse(String(init.body))); return { ...previous, id: "new-return", status: "REQUESTED" }; }
      return [previous];
    });
    await mockBoundary(api); await mount(customerReturnsSource, "CustomerReturnsWorkspace");
    const open = Array.from(host.querySelectorAll("button")).find(button => button.textContent?.includes("Start a return"))!;
    expect(open.disabled).toBe(false);
    await act(async () => { open.click(); });
    await act(async () => { const field = host.querySelector<HTMLSelectElement>('[name="reasonCode"]')!; field.value = "DAMAGED"; field.dispatchEvent(new Event("change", { bubbles: true })); });
    await setValue('#customer-return-form textarea', "Remaining garments were damaged");
    await act(async () => { host.querySelector("#customer-return-form")!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })); });
    expect(writes).toEqual([{ orderId: "order-42", reason: "Remaining garments were damaged", reasonCode: "DAMAGED", items: [{ variantId: "v1", quantity: 2 }] }]);
  });

  it("does not expose manual reimbursement recording without refund permission", async () => {
    const api = vi.fn(async () => ({ ...receivedReturn(), manualReimbursement: { available: true, eligibleAmount: 118, recordedAmount: 0, remainingAmount: 118, currency: "INR", reason: null, records: [] } }));
    await mockBoundary(api); await mount(returnsSource, "ReturnDetailContent", { returnId: "return-42", onChanged: vi.fn(), canRefund: false });
    expect(host.querySelector(".ops-manual-reimbursement")).toBeNull();
    expect(host.textContent).toContain("staff member with refund permission");
  });

  it("rejects a manual reimbursement above the remaining balance before sending a mutation", async () => {
    const api = vi.fn(async (_path: string, _init?: RequestInit) => ({ ...receivedReturn(), manualReimbursement: { available: true, eligibleAmount: 118, recordedAmount: 88, remainingAmount: 30, currency: "INR", reason: null, records: [] } }));
    await mockBoundary(api); await mount(returnsSource, "ReturnDetailContent", { returnId: "return-42", onChanged: vi.fn(), canRefund: true });
    await setValue('.ops-manual-reimbursement input[type="number"]', "31");
    await setValue('.ops-manual-reimbursement input:not([type])', "BANK-REF-1");
    await setValue('.ops-manual-reimbursement textarea', "Completed externally");
    await click('.ops-manual-reimbursement input[type="checkbox"]');
    await act(async () => { host.querySelector(".ops-manual-reimbursement")!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })); });
    expect(host.textContent).toContain("within the remaining balance");
    expect(api.mock.calls.every(call => !call[1]?.method)).toBe(true);
  });

  it("honors an ineligible server decision even when the order is delivered", async () => {
    const api = vi.fn(async (path: string) => path === "/api/v1/account/orders" ? [{ id: "order-42", number: "PG-42", status: "DELIVERED", createdAt: "2026-12-05T00:00:00Z", total: 118, lines: [{ variantId: "v1", name: "Fixture dress", quantity: 1 }], returnEligibility: { eligible: false, remainingItems: [], reason: "A return is in progress" } }] : []);
    await mockBoundary(api); await mount(customerReturnsSource, "CustomerReturnsWorkspace");
    const open = Array.from(host.querySelectorAll("button")).find(button => button.textContent?.includes("Start a return"))!;
    expect(open.disabled).toBe(true);
  });

  it("traps mobile navigation focus, restores it on Escape, and closes safely on desktop resize", async () => {
    await mockBoundary(vi.fn());
    await mount(shellSource, "PortalShell", { title: "Orders", subtitle: "Order workspace", active: "Orders", nav: [["Orders", null], ["Returns", null]], children: createElement("button", null, "Background control") });
    const trigger = host.querySelector<HTMLButtonElement>('[aria-label="Open navigation"]')!;
    await act(async () => { trigger.focus(); trigger.click(); }); await settle();
    let dialog = host.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.contains(document.activeElement)).toBe(true);
    const controls = Array.from(dialog.querySelectorAll<HTMLElement>('a[href],button:not([disabled])'));
    await act(async () => { controls[controls.length - 1]!.focus(); controls[controls.length - 1]!.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })); });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(controls[0]);
    await act(async () => { Array.from(host.querySelectorAll<HTMLButtonElement>(".portal-main button")).find(button => button.textContent === "Background control")!.focus(); });
    expect(dialog.contains(document.activeElement)).toBe(true);
    await act(async () => { document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await settle();
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    await act(async () => { trigger.click(); }); await settle();
    dialog = host.querySelector<HTMLElement>('[role="dialog"]')!; expect(dialog).toBeTruthy();
    await act(async () => { media.change(false); }); await settle();
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(host.querySelector(".portal-titlebar h1"));
  });

  it("reports portal section search misses without navigating", async () => {
    await mockBoundary(vi.fn()); const navigate = vi.fn();
    await mount(shellSource, "PortalShell", { title: "Orders", subtitle: "Order workspace", active: "Orders", nav: [["Orders", null]], onNavigate: navigate });
    await setValue('[aria-label="Find a portal section"]', "unknown section");
    await act(async () => { host.querySelector('[aria-label="Find a portal section"]')!.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(host.querySelector('[role="status"]')!.textContent).toContain("No section matches");
    expect(navigate).not.toHaveBeenCalled();
  });
});
