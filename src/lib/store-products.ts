import { selectedColour } from "./product-gallery";
import { useEffect, useSyncExternalStore } from "react";
import {
  type Product,
  type VariantOption,
} from "@/data/commerce";
import { commerceApi } from "./commerce-api";
import { localCatalogPath } from "./local-markets";
import { localMarketChanged } from "../../commerce-api/src/local-market-contract";
import { isVariantAvailable } from "./variant-availability";
import type { ProductAssetKind, ProductPresentation } from "../../commerce-api/src/product-presentation-contract";

export type StoreProduct = {
  maxPerOrder?: number | null;
  maxPerCustomer?: number | null;
  id: string;
  slug: string;
  name: string;
  preview?: true;
  category: string;
  taxRate?: number;
  priceIncludesTax?: boolean;
  description?: string;
  presentation?: ProductPresentation;
  brand?: string;
  createdAt?: string;
  specifications?: Record<string, string>;
  seoTitle?: string;
  seoDescription?: string;
  status: "DRAFT" | "ACTIVE" | "ARCHIVED";
  media?: Array<{
    url: string;
    alt: string;
    type: ProductAssetKind;
    position: number;
    variantId?: string;
    colour?: string | null;
  }>;
  variants: Array<{
    id: string;
    sku: string;
    title?: string;
    price: number;
    mrp: number;
    stock: number;
    inventoryTracked?: boolean;
    reserved?: number;
    attributes: Record<string, string>;
  }>;
};

const tones = ["#d7c5ac", "#c4c7b6", "#a5a28f", "#b9aaa0", "#d4c9b9", "#8d9288"];
const glyphs = ["◒", "◐", "▰", "◉", "◕", "◇"];

export function mapProduct(item: StoreProduct, index: number): Product {
  const available = [...item.variants].sort((left, right) => Number(left.price) - Number(right.price) || (left.title || "").localeCompare(right.title || "")).map((entry) => ({
    ...entry,
    stock: Math.max(0, entry.stock - (entry.reserved || 0)),
  }));
  const variant = available.find(isVariantAvailable) || available[0];
  const optionValues = new Map<string, Set<string>>();
  available.forEach((entry) =>
    Object.entries(entry.attributes).forEach(([name, value]) => {
      if (!optionValues.has(name)) optionValues.set(name, new Set());
      optionValues.get(name)!.add(value);
    }),
  );
  const sizeOrder = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "XXXL", "4XL", "5XL"];
  const options: VariantOption[] = [...optionValues].map(([name, values]) => ({
    name,
    values: name.toLowerCase() === "size" && [...values].every(value => sizeOrder.includes(value.toUpperCase()))
      ? [...values].sort((left, right) => sizeOrder.indexOf(left.toUpperCase()) - sizeOrder.indexOf(right.toUpperCase()))
      : [...values],
  }));
  const images =
    item.media
      ?.filter((media) => media.type === "IMAGE")
      .sort((a, b) => a.position - b.position) || [];
  const image = images.find((media) => !media.variantId) || images[0];
  return {
    id: item.id,
    maxPerOrder: item.maxPerOrder,
    maxPerCustomer: item.maxPerCustomer,
    slug: item.slug,
    name: item.name,
    preview: item.preview,
    category: item.category,
    taxRate: item.taxRate || 0,
    priceIncludesTax: item.priceIncludesTax,
    price: variant?.price || 0,
    mrp: variant?.mrp || variant?.price || 0,

    badge: available.some(isVariantAvailable) ? undefined : "Sold out",
    tone: tones[index % tones.length]!,
    glyph: glyphs[index % glyphs.length]!,
    image: image?.url,
    imageAlt: image?.alt || item.name,
    images: images.map(({ url, alt }) => ({ url, alt: alt || item.name })),
    media: item.media,
    description: item.description,
    presentation: item.presentation,
    brand: item.brand,
    createdAt: item.createdAt,
    specifications: item.specifications,
    seoTitle: item.seoTitle,
    seoDescription: item.seoDescription,
    options,
    variants: available.map((entry) => {
      const colour = selectedColour(entry.attributes);
      const variantImage = images.find(media => media.variantId === entry.id)
        ?? images.find(media => colour && media.colour?.trim().toLowerCase() === colour)
        ?? images.find(media => !media.colour && !media.variantId)
        ?? (colour ? undefined : image);
      return {
        id: entry.id,
        sku: entry.sku,
        title: entry.title,
        options: entry.attributes,
        price: entry.price,
        mrp: entry.mrp,
        stock: entry.stock,
        inventoryTracked: entry.inventoryTracked,
        image: variantImage?.url,
        imageAlt: variantImage?.alt || image?.alt || item.name,
      };
    }),
  };
}

const emptyCatalog: Product[] = [];
let catalog: Product[] = emptyCatalog;
let catalogLoaded = false;
let catalogRequest: Promise<void> | undefined;
let catalogRequestPath: string | undefined;
const catalogListeners = new Set<() => void>();
const catalogChangeKey = "pikaanghana_commerce_catalog_changed_at";
let catalogRefreshTimer: number | undefined;

function loadCatalog() {
  const path = localCatalogPath("/api/v1/products");
  if (catalogRequest && path === catalogRequestPath) return catalogRequest;
  catalogRequestPath = path;
  const pending = commerceApi<StoreProduct[]>(path)
    .then((products) => {
      if (catalogRequest !== pending) return;
      catalog = products.map(mapProduct);
      catalogLoaded = true;
      catalogListeners.forEach((listener) => listener());
    })
    .catch(() => undefined)
    .finally(() => {
      if (catalogRequest === pending) catalogRequest = undefined;
    });
  catalogRequest = pending;
  return pending;
}

function refreshForMarket() {
  if (catalogRequestPath === localCatalogPath("/api/v1/products")) return;
  catalog = emptyCatalog;
  catalogLoaded = true;
  catalogListeners.forEach(listener => listener());
  void loadCatalog();
}

function refreshOnFocus() {
  void loadCatalog();
}

function refreshFromAnotherTab(event: StorageEvent) {
  if (event.key === catalogChangeKey) void loadCatalog();
}

/** Refresh every mounted storefront consumer after an admin catalog mutation. */
export function notifyStoreCatalogChanged() {
  void loadCatalog();
  if (typeof window !== "undefined") {
    localStorage.setItem(catalogChangeKey, String(Date.now()));
  }
}

function subscribe(listener: () => void) {
  catalogListeners.add(listener);
  void loadCatalog();
  if (typeof window !== "undefined" && catalogListeners.size === 1) {
    window.addEventListener("focus", refreshOnFocus);
    window.addEventListener("storage", refreshFromAnotherTab);
    window.addEventListener(localMarketChanged, refreshForMarket);
    catalogRefreshTimer = window.setInterval(() => void loadCatalog(), 30_000);
  }
  return () => {
    catalogListeners.delete(listener);
    if (typeof window !== "undefined" && catalogListeners.size === 0) {
      window.removeEventListener("focus", refreshOnFocus);
      window.removeEventListener("storage", refreshFromAnotherTab);
      window.removeEventListener(localMarketChanged, refreshForMarket);
      if (catalogRefreshTimer !== undefined) window.clearInterval(catalogRefreshTimer);
      catalogRefreshTimer = undefined;
    }
  };
}

/** The live catalog snapshot also keeps cart mutations independent of hook timing. */
export function getStoreProductsSnapshot() {
  return catalog;
}

export function useStoreProducts(initialProducts?: Product[]) {
  useEffect(() => {
    if (!catalogLoaded && initialProducts) {
      catalog = initialProducts;
      catalogLoaded = true;
      catalogListeners.forEach((listener) => listener());
    }
  }, [initialProducts]);
  return useSyncExternalStore(
    subscribe,
    () => catalogLoaded ? catalog : initialProducts || emptyCatalog,
    () => initialProducts || emptyCatalog,
  );
}
