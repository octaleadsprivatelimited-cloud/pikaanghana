import type { Variant } from "@/data/commerce";

type Stock = Pick<Variant, "stock" | "inventoryTracked">;
const storefrontLineLimit = 20;

export function isVariantAvailable(variant: Stock) {
  return variant.inventoryTracked === false || variant.stock > 0;
}

export function variantPurchaseLimit(variant?: Stock) {
  if (!variant) return 0;
  return variant.inventoryTracked === false ? storefrontLineLimit : Math.min(storefrontLineLimit, variant.stock);
}
