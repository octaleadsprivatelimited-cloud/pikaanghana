import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { renderEmailNotification } from "../src/notification-content.js";
import { containsEmailControl, emailActionUrl } from "../src/email-template-safety.js";
import { emailTemplateCatalog, renderEmailTemplatePreview, transactionalEmailTemplates } from "../src/email-templates.js";

const options = { appUrl: "https://pikaanghana.example" };
describe("transactional email template catalog", () => {
  it.each(emailTemplateCatalog)("renders $id with a responsive branded HTML and equivalent plain-text preview", definition => {
    const preview = renderEmailTemplatePreview(definition.id, options);
    expect(preview.id).toBe(definition.id); expect(preview.requiredFields).toEqual(definition.requiredFields);
    expect(containsEmailControl(preview.subject)).toBe(false);
    expect(preview.text.length).toBeGreaterThan(100);
    expect(preview.html).toContain('name="viewport"');
    for (const color of ["#1C0710", "#622F2E", "#777648", "#BBAA9F", "#BFC3C7"]) expect(preview.html).toContain(color);
    const document = new JSDOM(preview.html).window.document;
    expect(document.querySelectorAll("script,iframe,form,input,img,link")).toHaveLength(0);
    expect(document.querySelector("h1")?.textContent).toBeTruthy();
    for (const anchor of document.querySelectorAll("a")) {
      expect(new URL(anchor.href).origin).toBe(options.appUrl);
      expect(preview.text).toContain(anchor.href);
    }
  });

  it("escapes arbitrary customer, item, store, reference and support-message text", () => {
    const sample = structuredClone(emailTemplateCatalog.find(item => item.id === "order.confirmed")!.samplePayload);
    sample.storeName = 'pikaanghana <img src=x onerror="steal()">';
    sample.customer.name = '<Buyer & "Family">'; sample.items[0]!.name = '<script>steal()</script>';
    const order = renderEmailNotification("order.confirmed", sample, options);
    expect(order.html).toContain("&lt;Buyer &amp; &quot;Family&quot;&gt;");
    expect(order.html).toContain("&lt;script&gt;steal()&lt;/script&gt;");
    expect(new JSDOM(order.html).window.document.querySelectorAll("script,img,[onerror]")).toHaveLength(0);
    const support = renderEmailNotification("support.reply", { ticketNumber: '<ticket "42">', message: '<a href="javascript:steal()">unsafe</a>' }, options);
    expect(support.html).toContain("&lt;a href=&quot;javascript:steal()&quot;&gt;");
    expect(new JSDOM(support.html).window.document.querySelectorAll('a[href^="javascript:"]')).toHaveLength(0);
  });

  it("removes control characters from subjects and ignores payload-supplied action URLs", () => {
    const content = renderEmailNotification("account.registered", { name: "Ananya", storeName: "pikaanghana\r\nBcc:hidden@example.com\u0000", actionUrl: "javascript:steal()", trackingUrl: "https://evil.example/" }, options);
    expect(containsEmailControl(content.subject)).toBe(false);
    expect(content.html).not.toContain("evil.example");
    expect(content.html).not.toContain("javascript:");
  });

  it.each(["javascript:alert(1)", "https://user:pass@pikaanghana.example", "http://evil.example", "https://pikaanghana.example/path", "https://pikaanghana.example?next=evil", "bad-url"])("omits action links for invalid approved origin %s", appUrl => {
    const result = renderEmailNotification("account.registered", { name: "Ananya" }, { appUrl });
    expect(new JSDOM(result.html).window.document.querySelectorAll("a")).toHaveLength(0);
  });

  it("supports local previews and prevents action paths escaping the configured origin", () => {
    expect(emailActionUrl("/account?tab=Returns", { appUrl: "http://localhost:5190" })).toBe("http://localhost:5190/account?tab=Returns");
    for (const path of ["//evil.example", "/\\evil.example", "javascript:alert(1)", "/account\n"]) expect(emailActionUrl(path, options)).toBeNull();
    expect(emailActionUrl("/account", {})).toBeNull();
  });

  it("rejects unknown templates and incomplete required payloads instead of falling back to an invented update", () => {
    expect(() => renderEmailNotification("auth.mobile_otp", { code: "123456" })).toThrow("Unsupported");
    expect(() => renderEmailTemplatePreview("unknown")).toThrow("Unsupported");
    for (const template of emailTemplateCatalog) expect(() => renderEmailNotification(template.id, {})).toThrow("requires a valid");
    expect(transactionalEmailTemplates).toEqual(expect.arrayContaining(["order.invoice", "order.processing", "order.out_for_delivery", "return.pickup_updated", "return.exchange_updated"]));
    expect(new Set(transactionalEmailTemplates).size).toBe(transactionalEmailTemplates.length);
  });

  it("preserves GST, seller details and separate coupon/online-payment discounts without recomputing the invoice", () => {
    const sample = emailTemplateCatalog.find(item => item.id === "order.confirmed")!.samplePayload;
    const result = renderEmailNotification("order.confirmed", sample, options);
    for (const value of ["Tax (GST): INR 100.00", "Coupon discount: -INR 100.00", "Online-payment discount: -INR 50.00", "Shipping charges: INR 59.00", "Grand total: INR 2009.00", "GSTIN: PREVIEW-GSTIN", "2 × INR 1000.00 = INR 2000.00"]) expect(result.text).toContain(value);
    expect(() => renderEmailNotification("order.confirmed", { ...sample, charges: { ...sample.charges, total: 1 } })).toThrow("grand total");
    expect(() => renderEmailNotification("order.confirmed", { ...sample, items: [{ name: "Invalid", quantity: 1, unitPrice: Infinity }] })).toThrow("valid item");
  });

  it.each([
    ["payment.pending", "PENDING", "SUCCEEDED"], ["refund.pending", "PENDING", "SUCCEEDED"],
    ["refund.failed", "FAILED", "SUCCEEDED"], ["order.delivered", "DELIVERED", "SHIPPED"],
    ["return.completed_no_due", "COMPLETED", "REFUNDED"],
  ])("keeps %s content tied to its confirmed status", (template, correct, incorrect) => {
    const sample = emailTemplateCatalog.find(item => item.id === template)!.samplePayload;
    expect(() => renderEmailNotification(template, { ...sample, status: incorrect })).toThrow("confirmed event status");
    expect(renderEmailNotification(template, { ...sample, status: correct }).text).toBeTruthy();
  });

  it("never describes pending or failed refunds as funds already returned", () => {
    expect(renderEmailTemplatePreview("refund.pending").text).toContain("not confirmation that the funds have been returned");
    expect(renderEmailTemplatePreview("refund.failed").text).toContain("did not complete");
    expect(renderEmailTemplatePreview("order.cancelled").text).toContain("Cancellation alone does not confirm a refund");
    expect(renderEmailTemplatePreview("return.requested").text).toContain("not an automatic return or refund approval");
    expect(renderEmailTemplatePreview("return.completed_no_due").text).toContain("No money was transferred");
  });

  it("requires a real positive refund and explicit confirmation for an external COD record, and hides its private reference", () => {
    const sample = emailTemplateCatalog.find(item => item.id === "refund.succeeded")!.samplePayload;
    expect(() => renderEmailNotification("refund.succeeded", { ...sample, amount: 0 })).toThrow("valid amount");
    expect(() => renderEmailNotification("refund.succeeded", { ...sample, refundMethod: "MANUAL_COD" })).toThrow("must be confirmed");
    const external = renderEmailNotification("refund.succeeded", { ...sample, refundMethod: "MANUAL_COD", confirmedReimbursed: true, reference: "PRIVATE-BANK-REFERENCE" });
    expect(external.text).toContain("already completed outside the website");
    expect(external.text).not.toContain("PRIVATE-BANK-REFERENCE");
    expect(external.html).not.toContain("PRIVATE-BANK-REFERENCE");
  });
});
