import type { Product, Variant } from "@/data/commerce";

type Stock = Pick<Variant, "stock" | "inventoryTracked">;
export const storefrontLineLimit = 100_000;

export function productPurchaseLimit(product: Pick<Product, "maxPerOrder" | "maxPerCustomer">) {
  return Math.min(product.maxPerOrder ?? Infinity, product.maxPerCustomer ?? Infinity);
}

export function purchaseLimitLabel(product: Pick<Product, "maxPerOrder" | "maxPerCustomer">) {
  return [
    product.maxPerOrder && `Max ${product.maxPerOrder} per order`,
    product.maxPerCustomer && `Max ${product.maxPerCustomer} per customer`,
  ].filter(Boolean).join(" · ");
}

export function isVariantAvailable(variant: Stock) {
  return variant.inventoryTracked === false || variant.stock > 0;
}

export function variantPurchaseLimit(variant?: Stock) {
  if (!variant) return 0;
  return variant.inventoryTracked === false ? storefrontLineLimit : Math.min(storefrontLineLimit, variant.stock);
}
