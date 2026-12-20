import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { expect, it, vi } from "vitest";
import type { PaymentReviewCase } from "../src/payment-review-contract.js";

const api = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/commerce-api.ts", () => ({ commerceApi: api }));
const componentPath = "../../src/components/portal/AdminPaymentReviews.tsx";
const endpoint = "/api/v1/admin/payments/review-cases";

it("records a dispute against the selected capture and lets authorized staff save the outcome", async () => {
  const dom = new JSDOM('<div id="host"></div>', { url: "http://localhost:5190/admin/payments", pretendToBeVisual: true });
  const { window } = dom;
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("FormData", window.FormData);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { createRoot } = await import("react-dom/client");
  const host = window.document.querySelector("#host")!;
  const root = createRoot(host);
  const record: PaymentReviewCase = {
    id: "local-case", orderId: "local-order", orderNumber: "FIXTURE-ORDER-123", paymentProvider: "cashfree",
    kind: "DISPUTE", reason: "UNRECOGNIZED_CHARGE", status: "OPEN", reference: "DISPUTE-FIXTURE", amountMinor: 5501,
    dueDate: "2025-03-02", overdue: true, note: "Fixture entered for review", revision: 0, updatedAt: "2025-03-04T00:00:00Z",
  };
  let shown: PaymentReviewCase | undefined;
  api.mockImplementation(async (url: string, options?: { method: string }) => {
    if (url.startsWith(`${endpoint}/order?`)) return { id: "local-order", number: record.orderNumber, totalMinor: 10000,
      payments: [{ id: "capture-1", provider: "cashfree", amountMinor: 10000, verifiedDate: "2025-03-01" }],
    };
    if (options?.method === "POST") return shown = record;
    if (options?.method === "PATCH") return shown = { ...record, status: "WON", overdue: false, revision: 1, note: "Sample outcome confirmed" };
    return { items: shown ? [shown] : [], page: 1, pages: 1, total: shown ? 1 : 0 };
  });
  async function click(label: string) {
    const button = [...host.querySelectorAll("button")].find(element => element.textContent?.trim() === label);
    expect(button).toBeDefined();
    await act(async () => button!.click());
  }
  async function input(label: string, value: string) {
    const field = [...host.querySelectorAll("label")].find(element => element.textContent?.startsWith(label))?.querySelector("input,select,textarea");
    expect(field).toBeDefined();
    const select = field instanceof window.HTMLSelectElement;
    const prototype = select ? window.HTMLSelectElement.prototype : field instanceof window.HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    await act(async () => {
      Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(field, value);
      field!.dispatchEvent(new window.Event(select ? "change" : "input", { bubbles: true }));
    });
  }
  try {
    const { AdminPaymentReviews } = await import(componentPath);
    await act(async () => root.render(createElement(AdminPaymentReviews, { canEdit: false })));
    expect(host.textContent).not.toContain("New review case");
    await act(async () => { host.querySelector("details")!.open = true; });
    await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 0)); });
    await act(async () => root.render(createElement(AdminPaymentReviews, { canEdit: true })));
    await click("New review case");
    await input("Order number", record.orderNumber);
    await click("Find order");
    await input("Review type", "DISPUTE");
    await input("Provider dispute reference", record.reference!);
    await input("Disputed amount", "55.01");
    await input("Response due date", record.dueDate!);
    await input("Internal note", record.note);
    await click("Record case");
    expect(api).toHaveBeenCalledWith(endpoint, { method: "POST", body: JSON.stringify({ kind: "DISPUTE", orderId: "local-order", reason: record.reason, note: record.note,
      paymentId: "capture-1", amountMinor: 5501, reference: record.reference, dueDate: record.dueDate,
    }) });
    expect(host.textContent).toContain("Overdue");
    await input("Status", "WON");
    await input("Internal note", "Sample outcome confirmed");
    await click("Save review");
    expect(api).toHaveBeenCalledWith(`${endpoint}/local-case`, { method: "PATCH", body: JSON.stringify({ revision: 0, status: "WON", note: "Sample outcome confirmed" }) });
    expect(host.textContent).toContain("Sample outcome confirmed");
    expect(host.textContent).not.toContain("Save review");
  } finally {
    await act(async () => root.unmount());
    window.close();
    vi.unstubAllGlobals();
  }
});
