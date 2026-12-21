import type { StoreProduct } from "./store-products";
import { commerceServiceUrl, commerceServiceHeaders, marketCatalogPath } from "./commerce-service";
import { storefrontPreview, previewCatalog } from "./storefront-preview";

// Hostinger runs the public API and SSR in one process. Read the public DTOs
// directly: a request to the externally reachable app need not have loopback HTTP.
const readerKey = Symbol.for("pikaanghana.publicCatalogReader");
const productReaderKey = Symbol.for("pikaanghana.publicProductReader");
type CatalogReader = () => StoreProduct[] | Promise<StoreProduct[]>;
const inProcessReader = () => (globalThis as unknown as Record<symbol, CatalogReader | undefined>)[readerKey];

/** The HTTP fallback is for Vite development with its separate API process. */
export async function readPublicCatalog(): Promise<StoreProduct[]> {
  if (storefrontPreview) return previewCatalog();
  const reader = inProcessReader();
  if (reader) return reader();
  const response = await fetch(commerceServiceUrl(marketCatalogPath("api/v1/products")), { headers: commerceServiceHeaders(), signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error("The catalog could not be loaded. Please try again.");
  const { data } = await response.json() as { data: StoreProduct[] };
  return data;
}

export async function readPublicProduct(id: string): Promise<StoreProduct | null> {
  if (storefrontPreview) return previewCatalog().find(product => product.id === id || product.slug === id) || null;
  const readProduct = (globalThis as Record<symbol, unknown>)[productReaderKey] as ((key: string) => Promise<StoreProduct | null>) | undefined;
  if (readProduct) return readProduct(id);
  const reader = inProcessReader();
  if (reader) {
    const products = await reader();
    return products.find((product) => product.id === id) || products.find((product) => product.slug === id) || null;
  }
  const response = await fetch(commerceServiceUrl(marketCatalogPath(`api/v1/products/${encodeURIComponent(id)}`)), { headers: commerceServiceHeaders(), signal: AbortSignal.timeout(10000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("The product could not be loaded. Please try again.");
  const { data } = await response.json() as { data: StoreProduct };
  return data;
}
