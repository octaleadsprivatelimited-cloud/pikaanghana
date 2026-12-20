import { JSDOM } from "jsdom";
import { act, createElement, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiSource = "../../src/lib/commerce-api.ts";
const adminSource = "../../src/components/portal/customer-ops/ReturnsWorkspace.tsx";
const customerSource = "../../src/components/portal/customer-service/CustomerReturnsWorkspace.tsx";
let dom: JSDOM;
let host: HTMLDivElement;
let root: Root | undefined;

function zeroDueReturn() {
  return {
    id: "zero-return", orderId: "cod-order", status: "RECEIVED", reason: "Returned merchandise", notes: null,
    createdAt: "2026-12-07T00:00:00Z", updatedAt: "2026-12-07T00:00:00Z", itemCount: 1,
    order: { id: "cod-order", number: "COD-42", total: 95, currency: "INR" }, customer: { id: "customer", name: "Fixture buyer", email: "buyer@example.test", mobile: null },
    refund: null, items: [{ id: "line", orderItemId: "line", variantId: "v1", name: "Fixture dress", sku: "DRESS", quantity: 1, condition: null }],
    manualReimbursement: { available: false, canCompleteWithoutReimbursement: true, eligibleAmount: 0, recordedAmount: 0, remainingAmount: 0, currency: "INR", reason: null, records: [] },
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
async function boundary(api: ReturnType<typeof vi.fn>) {
  vi.doMock(apiSource, () => ({ commerceApi: api, CommerceApiError: class extends Error { status = 500; code = "FIXTURE"; } }));
  vi.doMock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
  vi.doMock("@tanstack/react-router", () => ({ Link: ({ children }: { children: ReactNode }) => createElement("a", { href: "/admin/orders" }, children) }));
}
async function mount(path: string, name: string, props: Record<string, unknown> = {}) {
  const component = await import(path), { createRoot } = await import("react-dom/client");
  root = createRoot(host);
  await act(async () => { root!.render(createElement(component[name], props)); });
}
async function input(selector: string, value: string) {
  const element = host.querySelector<HTMLTextAreaElement | HTMLSelectElement>(selector)!;
  expect(element, selector).toBeTruthy();
  await act(async () => {
    const prototype = element instanceof dom.window.HTMLSelectElement ? dom.window.HTMLSelectElement.prototype : dom.window.HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    element.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  });
}
async function confirm() { await act(async () => { host.querySelector<HTMLInputElement>('.ops-no-reimbursement-completion input[type="checkbox"]')!.click(); }); }
async function submit() { await act(async () => { host.querySelector(".ops-no-reimbursement-completion")!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })); }); }

beforeEach(() => {
  vi.resetModules();
  dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://pikaanghana.example", pretendToBeVisual: true });
  vi.stubGlobal("window", dom.window); vi.stubGlobal("document", dom.window.document); vi.stubGlobal("navigator", dom.window.navigator); vi.stubGlobal("HTMLElement", dom.window.HTMLElement); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host);
});
afterEach(async () => {
  if (root) await act(async () => { root!.unmount(); });
  root = undefined;
  vi.doUnmock(apiSource); vi.doUnmock("sonner"); vi.doUnmock("@tanstack/react-router");
  dom.window.close(); vi.unstubAllGlobals();
});

describe("explicit zero-due COD return completion UI", () => {
  it.each(["permission", "no server eligibility", "positive balance", "not received"])("does not expose completion for %s", async mode => {
    const detail = zeroDueReturn();
    if (mode === "no server eligibility") detail.manualReimbursement.canCompleteWithoutReimbursement = false;
    if (mode === "positive balance") Object.assign(detail.manualReimbursement, { available: true, eligibleAmount: 10, remainingAmount: 10 });
    if (mode === "not received") detail.status = "APPROVED";
    const api = vi.fn(async (_path: string, _init?: RequestInit) => detail);
    await boundary(api); await mount(adminSource, "ReturnDetailContent", { returnId: detail.id, onChanged: vi.fn(), canRefund: mode !== "permission" });
    expect(host.querySelector(".ops-no-reimbursement-completion")).toBeNull();
    expect(api.mock.calls.every(call => !call[1]?.method)).toBe(true);
    if (mode === "positive balance") expect(host.querySelector(".ops-manual-reimbursement")).not.toBeNull();
  });

  it("requires confirmation and retries the same completion without creating a monetary record", async () => {
    const detail = zeroDueReturn(), gate = deferred<unknown>();
    const writes: Array<{ path: string; body: Record<string, unknown>; key: string | null }> = [];
    const api = vi.fn(async (path: string, init: RequestInit = {}) => {
      if (!init.method) return detail;
      writes.push({ path, body: JSON.parse(String(init.body)), key: new Headers(init.headers).get("Idempotency-Key") });
      if (writes.length === 1) return gate.promise;
      return { ...detail, status: "COMPLETED", manualReimbursement: { ...detail.manualReimbursement, canCompleteWithoutReimbursement: false } };
    });
    await boundary(api); const onChanged = vi.fn();
    await mount(adminSource, "ReturnDetailContent", { returnId: detail.id, onChanged, canRefund: true });
    expect(host.textContent).toContain("₹0.00");
    expect(host.querySelector('.ops-no-reimbursement-completion input[type="number"]')).toBeNull();
    await input(".ops-no-reimbursement-completion textarea", "Merchandise fully discounted; delivery excluded");
    expect(host.querySelector<HTMLButtonElement>(".ops-no-reimbursement-completion button")!.disabled).toBe(true);
    await submit(); expect(writes).toHaveLength(0);
    await confirm(); await submit();
    expect(writes).toHaveLength(1);
    expect(host.querySelector(".ops-no-reimbursement-completion textarea")!.matches(":disabled")).toBe(true);
    await submit(); expect(writes).toHaveLength(1);
    await act(async () => { gate.reject(new Error("Completion temporarily unavailable")); });
    expect(host.textContent).toContain("Completion temporarily unavailable");
    expect(host.querySelector<HTMLTextAreaElement>(".ops-no-reimbursement-completion textarea")!.value).toBe("Merchandise fully discounted; delivery excluded");
    await submit();
    expect(writes).toHaveLength(2);
    expect(writes[0]!.key).toBe(writes[1]!.key);
    expect(writes[1]!.path).toBe("/api/v1/admin/returns/zero-return/complete-without-reimbursement");
    expect(writes[1]!.body).toEqual({ reason: "Merchandise fully discounted; delivery excluded", confirmedNoReimbursementDue: true });
    expect(host.querySelector(".ops-no-reimbursement-completion")).toBeNull();
    expect(host.textContent).toContain("Return completed. No reimbursement was due");
    expect(host.textContent).not.toContain("Record completed reimbursement");
    expect(onChanged).toHaveBeenCalledOnce();
  });

  it("invalidates confirmation and changes the operation key when the reason changes", async () => {
    const detail = zeroDueReturn(), keys: Array<string | null> = [];
    const api = vi.fn(async (_path: string, init: RequestInit = {}) => {
      if (!init.method) return detail;
      keys.push(new Headers(init.headers).get("Idempotency-Key"));
      throw new Error("Retry fixture");
    });
    await boundary(api); await mount(adminSource, "ReturnDetailContent", { returnId: detail.id, onChanged: vi.fn(), canRefund: true });
    await input(".ops-no-reimbursement-completion textarea", "Original completion reason"); await confirm(); await submit();
    await input(".ops-no-reimbursement-completion textarea", "Corrected completion reason");
    expect(host.querySelector<HTMLInputElement>('.ops-no-reimbursement-completion input[type="checkbox"]')!.checked).toBe(false);
    await confirm(); await submit();
    expect(keys).toHaveLength(2); expect(keys[0]).not.toBe(keys[1]);
  });

  it("filters completed returns with a label that covers both refunds and replacements", async () => {
    const api = vi.fn(async (_path: string) => ({ items: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 1 }, facets: { statuses: [] } }));
    await boundary(api); await mount(adminSource, "ReturnsWorkspace");
    expect(host.querySelector('option[value="COMPLETED"]')!.textContent).toBe("Completed");
    await input(".ops-toolbar select", "COMPLETED");
    expect(api.mock.calls.some(call => new URL(call[0], "https://fixture.example").searchParams.get("status") === "COMPLETED")).toBe(true);
  });

  it("shows truthful customer guidance and permits remaining units after zero-due completion", async () => {
    const completed = { ...zeroDueReturn(), status: "COMPLETED", reimbursement: null };
    const api = vi.fn(async (path: string) => path === "/api/v1/account/orders" ? [{ id: "cod-order", number: "COD-42", status: "RETURNED", createdAt: "2026-12-06T00:00:00Z", total: 95, lines: [{ variantId: "v1", name: "Fixture dress", sku: "DRESS", quantity: 2, unitPrice: 0, tax: 0 }], returnEligibility: { eligible: true, remainingItems: [{ variantId: "v1", quantity: 1 }], reason: null } }] : [completed]);
    await boundary(api); await mount(customerSource, "CustomerReturnsWorkspace");
    expect(host.querySelector(".customer-return-guidance")!.textContent).toBe("Return completed. No reimbursement was due for the returned merchandise.");
    expect(host.textContent).not.toContain("Manual reimbursement recorded");
    const start = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(button => button.textContent?.includes("Start a return"))!;
    expect(start.disabled).toBe(false);
    const completeMetric = Array.from(host.querySelectorAll(".customer-service-metrics article")).find(article => article.textContent?.includes("Completed"))!;
    expect(completeMetric.querySelector("b")!.textContent).toBe("1");
  });
});
