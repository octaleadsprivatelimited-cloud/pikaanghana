import { z } from "zod";
import type { StoredOrder, StoredProduct } from "./store.js";
import { isStorefrontProduct } from "./catalog-publication.js";

export const reorderSchema = z.object({ orderId: z.string().uuid() }).strict();

export function planReorder(lines: Array<Pick<StoredOrder["lines"][number], "variantId" | "name" | "quantity">>, products: StoredProduct[], cart: ReadonlyMap<string, number>) {
  const variants = new Map(products.filter(product => isStorefrontProduct(product)).flatMap(product =>
    product.variants.filter(variant => variant.active).map(variant => [variant.id, variant] as const),
  ));
  const requested = new Map<string, { name: string; quantity: number }>();
  for (const line of lines) {
    requested.set(line.variantId, { name: line.name, quantity: (requested.get(line.variantId)?.quantity || 0) + line.quantity });
  }
  const changes: Array<{ variantId: string; quantity: number }> = [];
  const items = [...requested.entries()].map(([variantId, line]) => {
    const variant = variants.get(variantId);
    const existing = cart.get(variantId) || 0;
    const immediatelyRequested = Math.min(line.quantity, 100_000);
    const reorderable = variant?.inventoryTracked === false ? immediatelyRequested : Math.min(immediatelyRequested, variant ? Math.max(0, variant.stock - variant.reserved) : 0);
    const added = Math.max(0, reorderable - existing);
    if (added) changes.push({ variantId, quantity: reorderable });
    return { variantId, name: line.name, requested: line.quantity, added, alreadyInBag: Math.min(reorderable, existing), unavailable: line.quantity - reorderable };
  });
  return { changes, items };
}
