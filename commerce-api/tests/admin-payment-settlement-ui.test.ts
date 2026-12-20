import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { expect, it, vi } from "vitest";
import type { SettlementDetail, SettlementPage } from "../src/payment-settlement-contract.js";

const api = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/commerce-api.ts", () => ({ commerceApi: api, CommerceApiError: Error }));
const settlementComponent = "../../src/components/portal/AdminPaymentSettlements.tsx";

it("saves and reconciles a statement through Payments using normalized statement lines", async () => {
  const dom = new JSDOM('<div id="settlements"></div>', { url: "https://pikaanghana.example", pretendToBeVisual: true });
  const { window } = dom;
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("Event", window.Event);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { createRoot } = await import("react-dom/client");
  const host = window.document.getElementById("settlements")!;
  const root = createRoot(host);
  const path = "/api/v1/admin/payments/settlements";
  const detail: SettlementDetail = {
    id: "cdf1a647-fde9-4bd2-86fc-613265a4690b", provider: "cashfree", reference: "PAYOUT-FIXTURE", payoutDate: "2025-01-03",
    status: "REVIEW", revision: 0, bankMinor: 8970, feeMinor: 530, entryCount: 2, reconciledAt: null,
    captureMinor: 12000, refundMinor: 2500, expectedBankMinor: 8970, differenceMinor: 0, canReconcile: true,
    entries: [
      { kind: "CAPTURE", reference: "CAPTURE-FIXTURE", amountMinor: 12000, match: "MATCHED", orderNumber: "ORDER-01" },
      { kind: "REFUND", reference: "REFUND-FIXTURE", amountMinor: 2500, match: "MATCHED", orderNumber: "ORDER-01" },
    ],
  };
  api.mockImplementation(async (endpoint: string) => {
    if (endpoint.endsWith("/reconcile")) return { ...detail, status: "RECONCILED", revision: 1, canReconcile: false };
    if (endpoint === path) return detail;
    return { items: [], page: 1, pages: 1, total: 0 } satisfies SettlementPage;
  });
  const click = async (name: string) => {
    const button = [...host.querySelectorAll("button")].find(node => node.textContent?.trim() === name);
    expect(button).toBeDefined();
    await act(async () => button!.click());
  };
  const input = async (label: string, value: string) => {
    const field = [...host.querySelectorAll("label")].find(node => node.textContent?.startsWith(label))?.querySelector("input,textarea");
    expect(field).toBeDefined();
    const prototype = field instanceof window.HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    await act(async () => {
      Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(field, value);
      field!.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
  };
  try {
    const { AdminPaymentSettlements } = await import(settlementComponent);
    await act(async () => root.render(createElement(AdminPaymentSettlements, { canUpdate: false })));
    expect(host.textContent).not.toContain("Record settlement");
    await act(async () => root.render(createElement(AdminPaymentSettlements, { canUpdate: true })));
    await click("Record settlement");
    await input("Payout reference", "PAYOUT-FIXTURE");
    await input("Bank payout date", "2025-01-03");
    await input("Bank amount", "89.70");
    await input("Fees and taxes", "5.30");
    await input("Statement lines", "capture, CAPTURE-FIXTURE, 120.00\nrefund, REFUND-FIXTURE, 25.00");
    await act(async () => { host.querySelector("form")!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); });
    expect(api).toHaveBeenCalledWith(path, expect.objectContaining({ method: "POST", headers: { "Idempotency-Key": expect.any(String) } }));
    const recorded = api.mock.calls.find(call => call[0] === path)!;
    expect(JSON.parse(recorded[1].body)).toEqual({
      provider: "cashfree", reference: "PAYOUT-FIXTURE", payoutDate: "2025-01-03", bankMinor: 8970, feeMinor: 530,
      entries: [{ kind: "CAPTURE", reference: "CAPTURE-FIXTURE", amountMinor: 12000 }, { kind: "REFUND", reference: "REFUND-FIXTURE", amountMinor: 2500 }],
    });
    expect(host.textContent).toContain("Statement saved for review.");
    await click("Reconcile statement");
    expect(api).toHaveBeenCalledWith(`${path}/${detail.id}/reconcile`, { method: "POST", body: '{"revision":0}' });
    expect(host.textContent).toContain("Statement reconciled.");
    expect(host.textContent).not.toContain("Correct statement");
  } finally {
    await act(async () => root.unmount());
    window.close();
    vi.unstubAllGlobals();
  }
});
