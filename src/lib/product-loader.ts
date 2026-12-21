import { products as legacyProducts } from '@/data/commerce';
import { mapProduct } from './store-products';
import type { StoreProduct } from './store-products';
import { commerceApi, CommerceApiError } from './commerce-api';
import { localCatalogPath } from './local-markets';

export async function loadProduct({ data: id }: { data: string }) {
  const product = await publicProduct(id);
  if (!product) {
    const legacy = legacyProducts.find(product => product.id === id);
    if (!legacy) return null;
    const catalog = await publicCatalog();
    const product = catalog.find(product => product.name === legacy.name && product.category === legacy.category);
    return product ? mapProduct(product, 0) : null;
  }
  return mapProduct(product, 0);
}

async function publicProduct(id: string): Promise<StoreProduct | null> {
  if (import.meta.env.SSR) return (await import('./public-catalog-reader')).readPublicProduct(id);
  try { return await commerceApi<StoreProduct>(localCatalogPath(`/api/v1/products/${encodeURIComponent(id)}`)); }
  catch (error) {
    if (error instanceof CommerceApiError && error.status === 404) return null;
    throw error;
  }
}

async function publicCatalog(): Promise<StoreProduct[]> {
  if (import.meta.env.SSR) return (await import('./public-catalog-reader')).readPublicCatalog();
  return commerceApi<StoreProduct[]>(localCatalogPath('/api/v1/products'));
}

/** Read the real catalog during SSR; an empty store must not index demo products. */
export async function loadCatalog() { return (await publicCatalog()).map(mapProduct); }
