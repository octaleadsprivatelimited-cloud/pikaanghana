import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { MerchandisePerformance } from "../src/merchandise-performance-contract.js";

const api = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/commerce-api.ts", () => ({ commerceApi: api }));
const componentPath = "../../src/components/portal/AdminMerchandisePerformance.tsx";

it("compares the selected periods and keeps ranking filters when paging", async () => {
  const dom = new JSDOM('<div id="report"></div>', { url: "https://pikaanghana.example", pretendToBeVisual: true });
  const { window } = dom;
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("Event", window.Event);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = window.document.getElementById("report")!;
  const root = createRoot(host);
  const page = (number: number): MerchandisePerformance => ({
    currency: "INR", group: "PRODUCT", page: number, total: 26, pages: 2,
    current: { from: "2025-01-03", to: "2025-01-04", grossMinor: "2000", units: 2, orders: 2, gatewayOrders: 1, codOrders: 1 },
    previous: { from: "2025-01-01", to: "2025-01-02", grossMinor: "754", units: 1, orders: 1, gatewayOrders: 1, codOrders: 0 },
    rows: [{ id: String(number), name: `Fixture product ${number}`, collection: "Test collection", current: { grossMinor: "2000", units: 2 }, previous: { grossMinor: "754", units: 1 } }],
  });
  api.mockImplementation(async (url: string) => page(url.endsWith("page=2") ? 2 : 1));
  const select = async (index: number, value: string) => {
    const element = host.querySelectorAll("select")[index]!;
    await act(async () => { element.value = value; element.dispatchEvent(new window.Event("change", { bubbles: true })); });
  };
  try {
    const { AdminMerchandisePerformance } = await import(componentPath);
    await act(async () => { root.render(createElement(AdminMerchandisePerformance)); });
    await select(0, "PRODUCT");
    await select(1, "UNITS");
    await select(2, "BOTTOM");
    await act(async () => { host.querySelector("form")!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); });
    const [from, to] = [...host.querySelectorAll<HTMLInputElement>("input[type=date]")].map(input => input.value);
    const query = `/api/v1/admin/analytics/merchandise-performance?from=${from}&to=${to}&group=PRODUCT&rank=UNITS&direction=BOTTOM`;
    expect(api).toHaveBeenLastCalledWith(`${query}&page=1`);
    expect(host.textContent).toContain("Previous · 2025-01-01 to 2025-01-02");
    expect(host.querySelector('[aria-label="Merchandise rankings"]')?.textContent).toContain("Fixture product 1");
    expect(host.textContent).toContain("₹7.54");

    const next = [...host.querySelectorAll("button")].find(button => button.textContent === "Next page")!;
    await act(async () => { next.click(); });
    expect(api).toHaveBeenLastCalledWith(`${query}&page=2`);
    expect(host.textContent).toContain("Fixture product 2");
    expect(host.textContent).not.toContain("Fixture product 1");
  } finally {
    await act(async () => root.unmount());
    window.close();
    vi.unstubAllGlobals();
  }
});
