import { AppError } from "./errors.js";
import type { StoredVariant } from "./store.js";

export function matchesColour(variant: Pick<StoredVariant, "attributes">, colour: string) {
  return Object.entries(variant.attributes).some(([key, value]) =>
    /^(colou?r|shade)$/i.test(key.trim()) && value.trim().toLowerCase() === colour.toLowerCase());
}

export function validateMediaColour(variants: StoredVariant[], media: { type: string; variantId?: string | null; colour?: string | null }) {
  if (media.colour == null) return;
  if (media.variantId || media.type !== "IMAGE" || !variants.some(v => matchesColour(v, media.colour!)))
    throw new AppError(422, "MEDIA_COLOUR_INVALID", "Assign an image to one product colour or variant.");
}
