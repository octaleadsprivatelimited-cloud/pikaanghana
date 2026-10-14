import { afterEach, expect, it, vi } from "vitest";

const modulePath = "../../src/lib/commerce-service.ts";
const { commerceServiceUrl, commerceServiceHeaders } = await import(modulePath);
afterEach(() => vi.unstubAllEnvs());

it("reads the generated binding at request time and retains its path prefix", () => {
  vi.stubEnv("COMMERCE_API_URL", "https://internal.invalid/deployment/service/");
  expect(commerceServiceUrl("/api/v1/products")).toBe("https://internal.invalid/deployment/service/api/v1/products");
  vi.stubEnv("COMMERCE_API_URL", "https://preview.invalid/");
  expect(commerceServiceUrl(`api/v1/products/${encodeURIComponent("a/b ?")}`)).toBe("https://preview.invalid/api/v1/products/a%2Fb%20%3F");
});

it("fails closed on Vercel without a binding instead of calling localhost", () => {
  vi.stubEnv("VERCEL", "1"); vi.stubEnv("COMMERCE_API_URL", "");
  expect(() => commerceServiceUrl("api/v1/products")).toThrow("Missing commerce-api service binding");
});

it("preserves the separate local API server for standalone Vite development", () => {
  vi.stubEnv("VERCEL", ""); vi.stubEnv("COMMERCE_API_URL", ""); vi.stubEnv("COMMERCE_API_PORT", "4101");
  expect(commerceServiceUrl("api/v1/products")).toBe("http://127.0.0.1:4101/api/v1/products");
});

it("keeps the frontend listening port separate from the backend address", () => {
  vi.stubEnv("VERCEL", ""); vi.stubEnv("COMMERCE_API_URL", "");
  vi.stubEnv("COMMERCE_API_PORT", ""); vi.stubEnv("PORT", "5190");
  expect(commerceServiceUrl("api/v1/products")).toBe("http://127.0.0.1:4020/api/v1/products");
});

it("selects storefront settings using the configured public origin", () => {
  vi.stubEnv("APP_URL", "https://pikaanghana.com/shop");
  expect(commerceServiceHeaders()).toEqual({ Origin: "https://pikaanghana.com" });
});
