import type { StorefrontLanguage } from "./local-translation-contract.js";

export const marketCountries = {
  IN: "India", US: "United States", GB: "United Kingdom", DE: "Germany",
  FR: "France", NL: "Netherlands", AE: "United Arab Emirates", CA: "Canada",
  SG: "Singapore", AU: "Australia",
} as const;
export const marketCurrencies = ["INR", "USD", "EUR", "GBP"] as const;
export type MarketCountry = keyof typeof marketCountries;
export type MarketCurrency = typeof marketCurrencies[number];
export type StoreMarket = { country: MarketCountry; name: string; language: StorefrontLanguage; currency: MarketCurrency };
export type AdminMarket = StoreMarket & { enabled: boolean; hiddenProductIds?: string[]; exclusiveCouponCodes?: string[] };
export type MarketWorkspace = { revision: number; markets: AdminMarket[] };
export const marketPaths = { admin: "/api/v1/admin/local-markets", storefront: "/api/v1/storefront/local-markets", productSearch: "/api/v1/admin/local-markets/products" } as const;
export const localMarketChanged = "pikaanghana:local-market-changed";
export const localMarketPreviewHeader = "x-pikaanghana-market-preview";
export const localMarketPreferenceCookie = "pikaanghana_local_market";

export function isMarketCountry(value: unknown): value is MarketCountry {
  return typeof value === "string" && Object.hasOwn(marketCountries, value);
}

export function appendCatalogMarket(path: string, country: MarketCountry | undefined) {
  return country ? `${path}${path.includes("?") ? "&" : "?"}market=${country}` : path;
}

export function marketFromPreviewHost(hostname: string) {
  return (Object.keys(marketCountries) as MarketCountry[]).find(country => marketPreviewHost(country) === hostname);
}

export function marketPreferenceFromCookie(cookie: string) {
  const prefix = `${localMarketPreferenceCookie}=`;
  const value = cookie.split(";").map(entry => entry.trim()).find(entry => entry.startsWith(prefix))?.slice(prefix.length);
  return isMarketCountry(value) ? value : undefined;
}

export function marketPreviewHost(country: MarketCountry) {
  return `${country.toLowerCase()}.pikaanghana.localhost`;
}

export function findMarketPreview(hostname: string, markets: readonly StoreMarket[]) {
  return markets.find(market => marketPreviewHost(market.country) === hostname);
}
