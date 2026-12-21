import { isVariantAvailable } from "@/lib/variant-availability";
import type { Product, Variant } from "@/data/commerce";
import { priceIncludingTax } from "./catalog-price";

export function variantOption(variant: Variant, aliases: string[]) {
  return Object.entries(variant.options).find(([label]) => aliases.includes(label.toLowerCase()))?.[1];
}

export function matchingCatalogVariant(product: Product, options: { size: string; colour: string; inStock: boolean; attributes?: Record<string, string> }) {
  const attributes = Object.entries(options.attributes || {});
  if (!options.size && !options.colour && !options.inStock && !attributes.length) return true;
  return product.variants?.some(variant => (!options.size || variantOption(variant, ["size"]) === options.size)
    && (!options.colour || variantOption(variant, ["color", "colour"]) === options.colour)
    && attributes.every(([name, value]) => variantOption(variant, [name]) === value)
    && (!options.inStock || isVariantAvailable(variant))) ?? false;
}

export function catalogMatchesPrice(product: Product, min: string, max: string) {
  const gross = priceIncludingTax(product.price, product.taxRate, product.priceIncludesTax);
  return (!min || gross >= Number(min)) && (!max || gross <= Number(max));
}
