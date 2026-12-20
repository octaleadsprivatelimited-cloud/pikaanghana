import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { SettlementReport, SettlementReportTotals } from "../src/settlement-report-contract.js";

const mocked = vi.hoisted(() => ({ api: vi.fn(), download: vi.fn() }));
vi.mock("../../src/lib/commerce-api.ts", () => ({ commerceApi: mocked.api, commerceDownload: mocked.download }));
const reportComponent = "../../src/components/portal/AdminSettlementReport.tsx";

it("renders paged settlement evidence and exports the same filters without the page for eligible staff", async () => {
  const dom = new JSDOM('<div id="report"></div>', { url: "https://pikaanghana.example", pretendToBeVisual: true });
  const { window } = dom;
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("Event", window.Event);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const anchor = vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:settlement-report");
  const host = window.document.getElementById("report")!;
  const root = createRoot(host);
  const zero: SettlementReportTotals = { count: 0, reconciledCount: 0, reviewCount: 0, matchedCount: 0, awaitingBankCount: 0, manualCount: 0, discrepancyCount: 0,
    grossMinor: "0", refundsMinor: "0", feesMinor: "0", expectedMinor: "0", reportedMinor: "0", bankConfirmedMinor: "0",
    reconciledMinor: "0", reviewMinor: "0", excessMinor: "0", shortfallMinor: "0" };
  const page = (number: number): SettlementReport => ({
    from: "2025-01-01", to: "2025-01-09", currency: "INR", page: number, pageSize: 1, pages: 2, total: 2,
    totals: { GATEWAY: zero, COD: { ...zero, count: 2, grossMinor: "20000", reportedMinor: "18600", feesMinor: "1400", expectedMinor: "18600", bankConfirmedMinor: "9300", reviewCount: 2, reviewMinor: "18600", matchedCount: 1, awaitingBankCount: 1 } },
    rows: [{ id: `id-${number}`, kind: "COD", source: "Fixture Courier", reference: `COD-TEST-${number}`, date: "2025-01-02", status: "REVIEW",
      bankStatus: number === 1 ? "AWAITING" : "MATCHED", bankReference: `BANK-TEST-${number}`, bookedDate: number === 1 ? null : "2025-01-03",
      bankConfirmedMinor: number === 1 ? null : "9300", grossMinor: "10000", refundMinor: "0", feesMinor: "700", expectedMinor: "9300", reportedMinor: "9300", differenceMinor: "0" }],
  });
  mocked.api.mockImplementation(async (url: string) => page(url.endsWith("page=2") ? 2 : 1));
  mocked.download.mockResolvedValue(new Blob(["csv fixture"], { type: "text/csv" }));
  const select = async (index: number, value: string) => {
    const input = host.querySelectorAll("select")[index]!;
    await act(async () => { input.value = value; input.dispatchEvent(new window.Event("change", { bubbles: true })); });
  };
  const button = (label: string) => [...host.querySelectorAll("button")].find(element => element.textContent?.trim() === label);
  try {
    const { AdminSettlementReport } = await import(reportComponent);
    await act(async () => { root.render(createElement(AdminSettlementReport, { canExport: false })); });
    await select(0, "COD");
    await select(1, "REVIEW");
    const [from, to] = [...host.querySelectorAll<HTMLInputElement>("input[type=date]")].map(input => input.value);
    const query = `from=${from}&to=${to}&kind=COD&status=REVIEW`;
    const endpoint = "/api/v1/admin/payments/settlement-report";
    await act(async () => { host.querySelector("form")!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); });
    expect(mocked.api).toHaveBeenCalledWith(`${endpoint}?${query}&page=1`);
    expect(host.querySelector("tbody")?.textContent).toContain("Awaiting bank match");
    expect(button("Export settlement CSV")).toBeUndefined();

    await act(async () => { button("Next")!.click(); });
    expect(mocked.api).toHaveBeenLastCalledWith(`${endpoint}?${query}&page=2`);
    expect(host.querySelector("tbody")?.textContent).toMatch(/COD-TEST-2.*Bank matched.*₹93.00/u);
    await act(async () => { root.render(createElement(AdminSettlementReport, { canExport: true })); });
    await act(async () => { button("Export settlement CSV")!.click(); });
    expect(mocked.download).toHaveBeenCalledWith(`${endpoint}/export?${query}`);
    expect(anchor.mock.contexts[0]).toMatchObject({ download: "pikaanghana-settlement-report.csv" });
  } finally {
    await act(async () => root.unmount());
    window.close();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});
