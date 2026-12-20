import { useEffect, useMemo, useState } from "react";
import type { Product } from "@/data/commerce";
import type { PublicCategoryFacets } from "../../commerce-api/src/category-facet-contract";
import { commerceApi } from "./commerce-api";
import { variantOption } from "./catalog-filters";
import { storefrontPreview } from "./storefront-preview";

const ignoredVariantFilters = new Set(["size", "color", "colour"]);
const emptyFilters: Record<string, string> = {};

export function productFacetValue(product: Product, key: string) {
  return Object.entries(product.specifications || {}).find(([name]) => name.toLowerCase() === key)?.[1];
}

export function useCategoryShopFacets(products: Product[], category: string) {
  const [catalogFacets, setCatalogFacets] = useState<PublicCategoryFacets[]>([]);
  const [selection, setSelection] = useState<{ category: string; values: Record<string, string> }>({ category: "", values: {} });
  useEffect(() => {
    if (storefrontPreview) return;
    const controller = new AbortController();
    void commerceApi<PublicCategoryFacets[]>("/api/v1/catalog/category-filters", { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted && Array.isArray(result)) setCatalogFacets(result);
    }).catch(() => {});
    return () => controller.abort();
  }, []);
  const definitions = useMemo(() => {
    const settings = category === "All" ? undefined : catalogFacets.find(account => account.category === category);
    if (!settings) return [];
    const subset = products.filter(product => product.category === category);
    return settings.facets.flatMap(facet => {
      const key = facet.name.toLowerCase();
      if (facet.source === "VARIANT" && ignoredVariantFilters.has(key)) return [];
      const values = new Set(subset.flatMap(product => facet.source === "PRODUCT" ? [productFacetValue(product, key)]
        : (product.variants || []).map(variant => variantOption(variant, [key]))).filter((value): value is string => Boolean(value)));
      return values.size ? [{ ...facet, key, values: [...values].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) }] : [];
    });
  }, [products, category, catalogFacets]);
  const values = selection.category === category ? selection.values : emptyFilters;
  const filters = useMemo(() => ({
    product: Object.fromEntries(definitions.flatMap(facet => facet.source === "PRODUCT" && values[facet.key] ? [[facet.key, values[facet.key]!]] : [])),
    variant: Object.fromEntries(definitions.flatMap(facet => facet.source === "VARIANT" && values[facet.key] ? [[facet.key, values[facet.key]!]] : [])),
  }), [definitions, values]);
  return { definitions, values, filters, setValue: (key: string, value: string) => setSelection(previous => ({ category, values: { ...(previous.category === category ? previous.values : {}), [key]: value } })),
    clear: () => setSelection({ category: "", values: {} }),
  };
}
