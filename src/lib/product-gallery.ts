import type { Product } from "@/data/commerce";

export function selectedColour(options: Record<string, string>) {
  return Object.entries(options).find(([name]) => /^(colou?r|shade)$/i.test(name.trim()))?.[1]?.trim().toLowerCase();
}

export function galleryForOptions(media: NonNullable<Product["media"]>, options: Record<string, string>, variantId?: string) {
  const colour = selectedColour(options);
  const ordered = [...media].sort((a, b) => a.position - b.position);
  const exact = ordered.filter(item => item.variantId && item.variantId === variantId);
  const shared = ordered.filter(item => !item.variantId && !item.colour);
  if (!colour) {
    return [...exact, ...ordered.filter(item => !item.variantId)];
  }
  const matching = ordered.filter(item => item.colour?.trim().toLowerCase() === colour);
  return [...exact, ...matching, ...shared];
}
