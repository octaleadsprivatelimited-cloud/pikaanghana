import { commerceApi, CommerceApiError } from "@/lib/commerce-api";
import { storefrontPreview } from "@/lib/storefront-preview";
import type { ContentLayout } from "../../commerce-api/src/content-layout-contract";
import { marketCountries, marketPreviewHost, type MarketCountry } from "../../commerce-api/src/local-market-contract";

export type ContentPageCopy = ContentLayout & { landing?: { description: string; productIds?: string[]; suggested?: boolean; showSaleTag?: boolean; saleOnly?: boolean }; title: string; body: string; seoTitle: string; seoDescription: string };
export type PublishedContentPage = ContentPageCopy & { slug: string; publishedAt: string };
const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
const marketPreviewHosts = new Set((Object.keys(marketCountries) as MarketCountry[]).map(marketPreviewHost));

export function localJournalAvailable(hostname?: string) {
  const host = hostname ?? (typeof window === "undefined" ? "" : window.location.hostname);
  return import.meta.env.DEV && !storefrontPreview && (localHosts.has(host) || marketPreviewHosts.has(host));
}

export async function loadContentPage(slug: string): Promise<PublishedContentPage | null> {
  if (storefrontPreview) return null;
  if (import.meta.env.SSR) return (await import("./public-content-page-reader")).readPublicContentPage(slug);
  try {
    return await commerceApi<PublishedContentPage>(`/api/v1/storefront/pages/${encodeURIComponent(slug)}`);
  } catch (error) {
    if (error instanceof CommerceApiError && error.status === 404) return null;
    throw error;
  }
}
