export const productRelationshipKinds = ["related", "complementary", "boughtTogether"] as const;
export type ProductRelationshipKind = typeof productRelationshipKinds[number];
export const productRelationshipLabels: Record<ProductRelationshipKind, string> = {
  related: "Related products",
  complementary: "Complete the look",
  boughtTogether: "Frequently bought together",
};
export const productMetafieldKinds = ["text", "number", "boolean", "url"] as const;
type ProductMetafieldKind = typeof productMetafieldKinds[number];
export type ProductMetafield = { key: string; label: string; type: ProductMetafieldKind; value: string };
export type ProductPresentation = {
  colourSwatches?: Record<string, string>;
  descriptionFormat?: "plain" | "formatted";
  typeLabel?: string;
  tags?: string[];
  template?: "classic" | "gallery";
  metafields?: ProductMetafield[];
  relationships?: Partial<Record<ProductRelationshipKind, string[]>>;
  warranty?: string;
};
export type ProductPresentationFields = { maxPerOrder?: number | null; maxPerCustomer?: number | null; presentation?: ProductPresentation; publishAt?: string | null; storefrontEnabled?: boolean };
export const productAssetKinds = ["IMAGE", "VIDEO", "MODEL"] as const;
export type ProductAssetKind = typeof productAssetKinds[number];

export function safeProductAsset(url: string, kind: ProductAssetKind) {
  if (!productAssetKinds.includes(kind) || !safeProductMediaUrl(url)) return false;
  if (kind === "MODEL") return /^\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.obj$/i.test(url);
  return true;
}

export function safeProductMediaUrl(input: string) {
  if (input.startsWith("/") && !input.startsWith("//") && !/[\\\s]/.test(input) && !/%(?:00|0a|0d|2f|5c)/i.test(input)) return true;
  try {
    const url = new URL(input);
    const localUpload = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && /^\/(?:uploads|images)\/(?:[a-z0-9_-]+\/)*[a-z0-9][a-z0-9_.-]*$/i.test(url.pathname);
    return (url.protocol === "https:" || localUpload) && !url.username && !url.password;
  } catch { return false; }
}

export function plainProductDescription(description: string) {
  return description.replace(/^#{1,3}\s+|^[-*]\s+/gm, "").replace(/\*\*([^*]+)\*\*|\*([^*]+)\*/g, (_, strong: string | undefined, emphasis: string | undefined) => strong ?? emphasis ?? "");
}
