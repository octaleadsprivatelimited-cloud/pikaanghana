import { AsyncLocalStorage } from "node:async_hooks";
import { appendCatalogMarket, type MarketCountry } from "../../commerce-api/src/local-market-contract";

const storeGateCookie = new AsyncLocalStorage<string>();
const storefrontMarket = new AsyncLocalStorage<MarketCountry>();

export function withStoreGateCookie<T>(cookie: string | undefined, work: () => T) {
  return cookie ? storeGateCookie.run(cookie, work) : work();
}

export function withStorefrontMarket<T>(country: MarketCountry | undefined, work: () => T) {
  return country ? storefrontMarket.run(country, work) : work();
}

export function marketCatalogPath(path: string) {
  return appendCatalogMarket(path, storefrontMarket.getStore());
}

/** Server functions only. Vercel injects COMMERCE_API_URL at request time. */
export function commerceServiceUrl(path: string): string {
  const binding = process.env.COMMERCE_API_URL;
  if (!binding && process.env.VERCEL) throw new Error("Missing commerce-api service binding");
  const base = binding || `http://127.0.0.1:${process.env.COMMERCE_API_PORT || "4020"}`;
  // Retain any prefix in the generated internal URL; never replace its origin.
  return new URL(path.replace(/^\/+/, ""), `${base.replace(/\/+$/, "")}/`).href;
}

export function commerceServiceHeaders(): HeadersInit {
  // Tenant selection uses only the configured storefront origin, never a
  // caller-supplied forwarded hostname or the internal service hostname.
  const headers: Record<string, string> = {};
  if (process.env.APP_URL) headers.Origin = new URL(process.env.APP_URL).origin;
  const gate = storeGateCookie.getStore();
  if (gate) headers.Cookie = gate;
  return headers;
}
