import { z } from "zod";
import { productMetafieldKinds, productRelationshipKinds, safeProductMediaUrl } from "./product-presentation-contract.js";
import { AppError } from "./errors.js";

const productList = z.array(z.uuid().toLowerCase()).max(10).refine(ids => new Set(ids).size === ids.length, "Choose each product once per group.");
const metafield = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/),
  label: z.string().trim().min(1).max(80),
  type: z.enum(productMetafieldKinds),
  value: z.string().trim().min(1).max(500),
}).strict().superRefine(({ type, value }, ctx) => {
  if ((type === "number" && !/^-?\d+(?:\.\d+)?$/.test(value)) ||
      (type === "boolean" && value !== "true" && value !== "false") ||
      (type === "url" && (!value.startsWith("https://") || !safeProductMediaUrl(value)))) {
    ctx.addIssue({ code: "custom", path: ["value"], message: `Enter a valid ${type} value.` });
  }
});

export const productPresentationSchema = z.object({
  colourSwatches: z.record(
    z.string().min(1).max(100).refine(key => key === key.trim() && !["__proto__", "constructor", "prototype"].includes(key), "Enter a valid colour name."),
    z.string().regex(/^#[0-9a-f]{6}$/i, "Enter a six-digit hex colour, such as #622F2E."),
  ).refine(map => {
    const keys = Object.keys(map);
    return keys.length <= 200 && new Set(keys.map(key => key.toLowerCase())).size === keys.length;
  }, "Provide at most 200 unique colour names.").optional(),
  descriptionFormat: z.enum(["plain", "formatted"]).optional(),
  typeLabel: z.string().trim().max(80).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).transform(tags => [...new Map(tags.map(tag => [tag.toLowerCase(), tag])).values()]).optional(),
  template: z.enum(["classic", "gallery"]).optional(),
  metafields: z.array(metafield).max(20).refine(fields => new Set(fields.map(field => field.key)).size === fields.length, "Use a unique key for each custom field.").optional(),
  relationships: z.object({ related: productList.optional(), complementary: productList.optional(), boughtTogether: productList.optional() }).strict().optional(),
  warranty: z.string().trim().max(1500).optional(),
}).strict();

export function presentationFromMetadata(metadata: unknown) {
  if (!metadata || typeof metadata !== "object" || !("productPresentation" in metadata)) return undefined;
  const parsed = productPresentationSchema.safeParse(metadata.productPresentation);
  return parsed.success ? parsed.data : undefined;
}

export function productRelationshipIds(presentation: z.infer<typeof productPresentationSchema> | undefined) {
  return [...new Set(productRelationshipKinds.flatMap(kind => presentation?.relationships?.[kind] ?? []))];
}

export function validateProductRelationships(ids: string[], existing: ReadonlySet<string>, productId?: string) {
  if (ids.some(id => id === productId || !existing.has(id)))
    throw new AppError(422, "INVALID_PRODUCT_RELATIONSHIP", "Choose existing products other than this product for each relationship.");
}
