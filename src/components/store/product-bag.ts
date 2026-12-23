import type { Product, Variant } from "@/data/commerce";
import type { CartEntry } from "@/lib/commerce-cart";
import { productPurchaseLimit, variantPurchaseLimit } from "@/lib/variant-availability";

export function productBag(product: Product, items: CartEntry[]) {
  let quantity = 0;
  const counts = new Map<string, number>();
  for (const entry of items) {
    if (entry.productId !== product.id) continue;
    quantity += entry.quantity;
    if (entry.variantId) counts.set(entry.variantId, (counts.get(entry.variantId) ?? 0) + entry.quantity);
  }
  const limit = productPurchaseLimit(product);
  const remaining = (variant: Variant) => Math.max(0, Math.min(
    limit - quantity, variantPurchaseLimit(variant) - (counts.get(variant.id) ?? 0),
  ));
  const canAdd = (variant: Variant) => remaining(variant) > 0;
  return { quantity, remaining, canAdd, atLimit: quantity > 0 && !product.variants?.some(canAdd) };
}

export type ProductBag = ReturnType<typeof productBag>;
