import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { expect, it, vi } from "vitest";
import type { CodRemittanceDetail, CodRemittancePage } from "../src/cod-remittance-contract.js";

const api = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/commerce-api.ts", () => ({ commerceApi: api }));
const componentPath = "../../src/components/portal/AdminCodRemittances.tsx";

it("keeps the active COD review across an import and offers reconciliation only to eligible staff", async () => {
  const dom = new JSDOM('<div id="remittances"></div>', { url: "https://pikaanghana.example", pretendToBeVisual: true });
  const { window } = dom;
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("Event", window.Event);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { createRoot } = await import("react-dom/client");
  const host = window.document.getElementById("remittances")!;
  const root = createRoot(host);
  const path = "/api/v1/admin/payments/cod-remittances";
  const detail: CodRemittanceDetail = {
    id: "cdf1a647-fde9-4bd2-86fc-613265a4690b", courier: "Fixture Courier", reference: "COD-UI-FIXTURE", remittedDate: "2025-01-03",
    status: "REVIEW", revision: 0, receivedMinor: 9300, feeMinor: 700, entryCount: 1, reconciledAt: null,
    collectedMinor: 10000, expectedMinor: 9300, differenceMinor: 0, canReconcile: true,
    entries: [{ awb: "COD-AWB-FIXTURE", collectedMinor: 10000, feeMinor: 700, orderNumber: "ORDER-01", orderTotalMinor: 10000, match: "MATCHED" }],
  };
  api.mockImplementation(async (endpoint: string) => {
    if (endpoint.endsWith("/reconcile")) return { ...detail, status: "RECONCILED", revision: 1, canReconcile: false };
    if (endpoint.endsWith(detail.id)) return detail;
    return { items: [detail], page: 1, pages: 1, total: 1 } satisfies CodRemittancePage;
  });
  const click = async (name: string) => {
    const button = [...host.querySelectorAll("button")].find(node => node.textContent?.trim() === name);
    expect(button).toBeDefined();
    await act(async () => button!.click());
  };
  try {
    const { AdminCodRemittances } = await import(componentPath);
    await act(async () => root.render(createElement(AdminCodRemittances, { canUpdate: false })));
    expect(api).not.toHaveBeenCalled();
    await act(async () => { host.querySelector("details")!.open = true; });
    await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 0)); });
    await click("Review");
    expect(host.textContent).toContain("COD-AWB-FIXTURE");
    expect(host.textContent).not.toContain("Reconcile remittance");

    const callsBeforeSync = api.mock.calls.length;
    await act(async () => window.dispatchEvent(new window.Event("pikaanghana:settlement-feeds-synced")));
    expect(api.mock.calls.length).toBe(callsBeforeSync + 1);
    expect(api).toHaveBeenLastCalledWith(`${path}?page=1`);
    expect(host.textContent).toContain("COD-AWB-FIXTURE");

    await act(async () => root.render(createElement(AdminCodRemittances, { canUpdate: true })));
    await click("Reconcile remittance");
    expect(api).toHaveBeenCalledWith(`${path}/${detail.id}/reconcile`, { method: "POST", body: '{"revision":0}' });
    expect(host.textContent).toContain("COD remittance reconciled.");
    expect(host.textContent).not.toContain("Reconcile remittance");
  } finally {
    await act(async () => root.unmount());
    window.close();
    vi.unstubAllGlobals();
  }
});
