import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({ api: vi.fn(), download: vi.fn() }));
vi.mock("../../src/lib/commerce-api.ts", () => ({ commerceApi: mocked.api, commerceDownload: mocked.download }));
const reportComponent = "../../src/components/portal/AdminCommerceReport.tsx";

it("renders the filtered delivery report and hands the same date and status filters to CSV export", async () => {
  const dom = new JSDOM('<div id="report"></div>', { url: "https://pikaanghana.example", pretendToBeVisual: true });
  const { window } = dom;
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("Event", window.Event);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const blob = new Blob(["csv fixture"], { type: "text/csv" });
  const createObjectUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:report");
  const anchor = vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const host = window.document.getElementById("report")!;
  const root = createRoot(host);
  mocked.api.mockResolvedValue({
    kind: "shipping", orderCount: 1, shippingCharged: 59, currency: "INR", states: { EXCEPTION: 1 },
    rows: [{ orderNumber: "REPORT-42", placedAt: "2030-01-12T12:00:00Z", orderStatus: "SHIPPED", provider: "shiprocket", shipmentStatus: "UNDELIVERED", shipmentState: "EXCEPTION", shippingCharged: 59 }],
  });
  mocked.download.mockResolvedValue(blob);
  try {
    const { AdminCommerceReport } = await import(reportComponent);
    await act(async () => { root.render(createElement(AdminCommerceReport, { kind: "shipping", canExport: false })); });
    const select = host.querySelector("select")!;
    const fields = [...host.querySelectorAll("input[type=date]")].map(input => (input as HTMLInputElement).value);
    await act(async () => { select.value = "EXCEPTION"; select.dispatchEvent(new window.Event("change", { bubbles: true })); });
    const filters = `from=${fields[0]}&to=${fields[1]}&state=EXCEPTION`;
    const form = host.querySelector("form")!;
    await act(async () => { form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); });
    expect(mocked.api).toHaveBeenCalledWith(`/api/v1/admin/shipping/report?${filters}`);
    expect(host.querySelector("tbody")?.textContent).toMatch(/REPORT-42.*Undelivered.*59/);
    expect(host.textContent).toContain("Delivery exception");
    expect(host.textContent).not.toContain("Export report CSV");

    await act(async () => { root.render(createElement(AdminCommerceReport, { kind: "shipping", canExport: true })); });
    const button = [...host.querySelectorAll("button")].find(element => element.textContent?.includes("Export report CSV"))!;
    expect(button).toBeTruthy();
    await act(async () => { button.click(); });
    expect(mocked.download).toHaveBeenCalledWith(`/api/v1/admin/shipping/report/export?${filters}`);
    expect(createObjectUrl).toHaveBeenCalledWith(blob);
    expect(anchor.mock.contexts[0]).toMatchObject({ download: "pikaanghana-shipping-report.csv" });
  } finally {
    await act(async () => { root.unmount(); });
    window.close();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});
