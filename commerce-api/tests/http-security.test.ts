import { afterEach, expect, it, vi } from "vitest";
import { baseSecurityHeaders, createDocumentNonce, documentSecurityHeaders, internalFailureSummary, storefrontRequestPath } from "../src/http-security.js";
afterEach(() => vi.unstubAllEnvs());

it("routes ordinary same-origin requests and leaves unsupported request forms to the 400 handler", () => {
  const origin = "https://store.example";
  expect(storefrontRequestPath("/", origin)).toBe("/");
  expect(storefrontRequestPath("/admin/invoicing?view=tax", origin)).toBe("/admin/invoicing");
  expect(storefrontRequestPath(undefined, origin)).toBeNull();
  expect(storefrontRequestPath("*", origin)).toBeNull();
  expect(storefrontRequestPath("https://store.example/shop", origin)).toBeNull();
});

it("adds narrow reCAPTCHA sources only when mobile sign-in is enabled", () => {
  vi.stubEnv("MOBILE_OTP_ENABLED", "false");
  expect(documentSecurityHeaders(createDocumentNonce(), true)["Content-Security-Policy"]).not.toContain("https://www.google.com/recaptcha/");
  vi.stubEnv("MOBILE_OTP_ENABLED", "true");
  const policy = documentSecurityHeaders(createDocumentNonce(), true)["Content-Security-Policy"]!;
  expect(policy).toContain("https://www.google.com/recaptcha/");
  expect(policy).toContain("https://recaptcha.google.com/recaptcha/");
  const scripts = policy.split("; ").find(value => value.startsWith("script-src "))!;
  expect(scripts).not.toContain("unsafe-inline"); expect(scripts).not.toContain("unsafe-eval");
  expect(scripts).not.toContain("https://www.google.com ");
});

it("uses unpredictable per-document nonces without granting arbitrary inline script execution", () => {
  const nonce = createDocumentNonce(), another = createDocumentNonce();
  expect(nonce).not.toBe(another);
  const headers = documentSecurityHeaders(nonce, true), policy = headers["Content-Security-Policy"]!;
  expect(policy).toContain(`'nonce-${nonce}'`);
  const scripts = policy.split("; ").find(value => value.startsWith("script-src "))!;
  expect(scripts).not.toContain("unsafe-inline"); expect(scripts).not.toContain("unsafe-eval");
  expect(policy).toContain("frame-ancestors 'none'"); expect(policy).toContain("object-src 'none'");
  expect(policy).toContain("https://sdk.cashfree.com"); expect(policy).toContain("https://payments-test.cashfree.com");
  expect(policy).toContain("https://identitytoolkit.googleapis.com");
  expect(headers["Cross-Origin-Opener-Policy"]).toBe("same-origin-allow-popups");
  expect(headers["Referrer-Policy"]).toBe("no-referrer"); expect(headers["Strict-Transport-Security"]).toContain("31536000");
  expect(() => documentSecurityHeaders("caller-value; script-src *", true)).toThrow();
});
it("permits local development connections without weakening production policies", () => {
  const nonce = createDocumentNonce();
  expect(documentSecurityHeaders(nonce, false)["Content-Security-Policy"]).toContain("ws:");
  expect(documentSecurityHeaders(nonce, true)["Content-Security-Policy"]).not.toContain(" ws:");
  expect(baseSecurityHeaders(false)).not.toHaveProperty("Strict-Transport-Security");
});
it("reports internal diagnostic codes without logging SQL, contacts or exception messages", () => {
  const error = { name: "PrismaClientKnownRequestError", code: "P2010", message: "private@example.com", stack: "private SQL values", meta: { code: "1054", message: "SELECT private@example.com" } };
  expect(internalFailureSummary(error)).toBe("Internal request failure: PrismaClientKnownRequestError P2010 1054");
  expect(internalFailureSummary({ name: "user@example.com", code: "secret@example.com", meta: { code: "9876543210" } })).toBe("Internal request failure: Error");
});
it("allows only configured loopback image origins in development and none in production", () => {
  vi.stubEnv("APP_URL", "http://localhost:5190");
  vi.stubEnv("PUBLIC_UPLOAD_BASE_URL", "http://127.0.0.1:4020/uploads");
  const images = (production: boolean) => documentSecurityHeaders(createDocumentNonce(), production)["Content-Security-Policy"]!.split("; ").find(value => value.startsWith("img-src "))!;
  expect(images(false)).toContain("http://localhost:5190");
  expect(images(false)).toContain("http://127.0.0.1:4020");
  expect(images(true)).not.toContain("http:");
  vi.stubEnv("APP_URL", "http://unapproved.example");
  expect(images(false)).not.toContain("unapproved.example");
});
