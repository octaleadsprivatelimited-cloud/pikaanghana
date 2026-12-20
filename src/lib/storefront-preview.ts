import { products } from "../data/commerce";
import type { StoreProduct } from "./store-products";

export const storefrontPreview = import.meta.env.VITE_STOREFRONT_PREVIEW === "true";

export function previewCatalog(): StoreProduct[] {
  return products.map(product => ({
    id: product.id, slug: product.slug || product.id, name: product.name, preview: true,
    category: product.category, taxRate: product.taxRate, description: product.description,
    brand: product.brand, specifications: product.specifications, status: "ACTIVE",
    media: (product.images || (product.image ? [{ url: product.image, alt: product.imageAlt || product.name }] : []))
      .map((image, position) => ({ ...image, type: "IMAGE", position })),
    variants: (product.variants || []).map(variant => ({
      id: variant.id, sku: variant.sku, title: variant.title, price: variant.price,
      mrp: variant.mrp, stock: variant.stock, reserved: 0, attributes: variant.options,
    })),
  }));
}

/** Public preview data is read from bundled clothing assets, without a network API. */
export async function previewData(path: string, init: RequestInit = {}): Promise<unknown> {
  const url = new URL(path, "https://pikaanghana.vercel.app");
  const method = (init.method || "GET").toUpperCase();
  if (url.pathname === "/api/v1/storefront/recommendations" && method === "POST") return [];
  if (method !== "GET") return undefined;
  if (url.pathname === "/api/v1/products") return previewCatalog();
  if (url.pathname.startsWith("/api/v1/products/")) {
    const id = decodeURIComponent(url.pathname.slice("/api/v1/products/".length));
    return previewCatalog().find(product => product.id === id || product.slug === id) || null;
  }
  if (url.pathname === "/api/v1/search/suggestions") {
    const query = (url.searchParams.get("q") || "").trim().toLowerCase();
    return query ? products.filter(product => `${product.name} ${product.category}`.toLowerCase().includes(query)).slice(0, 8)
      .map(product => ({ id: product.id, slug: product.slug || product.id, name: product.name, category: product.category, image: product.image || null, price: product.price, taxRate: product.taxRate })) : [];
  }
  if (url.pathname === "/api/v1/storefront/config") {
    const { defaultStorefrontConfig } = await import("./storefront-config");
    return { ...defaultStorefrontConfig, codEnabled: false, primaryDomain: "pikaanghana.vercel.app" };
  }
  if (url.pathname === "/api/v1/storefront/analytics") return {};
  if (url.pathname === "/api/v1/storefront/promotions") return { welcomePopupEnabled: false, announcementBars: [], banners: [], popups: [] };
  if (url.pathname === "/api/v1/payments/providers") return { cashfree: { enabled: false }, cod: { enabled: false }, checkout: { enabled: false } };
  if (url.pathname === "/api/v1/auth/providers") return { firebase: { enabled: false } };
  return undefined;
}
