export const collectionModes = { MANUAL: "Selected products", RULE: "Automatic" } as const;
export const collectionRuleFields = { CATEGORY: "Category", BRAND: "Brand", NAME: "Product name contains", IN_STOCK: "Has available inventory" } as const;

export type CollectionRule = { field: keyof typeof collectionRuleFields; value: string };
export type CollectionMode = keyof typeof collectionModes;
export type CollectionStatus = "DRAFT" | "ACTIVE";
export type CollectionDraft = {
  title: string; slug: string; description: string; imageUrl: string; imageAlt: string; seoTitle: string; seoDescription: string;
  status: CollectionStatus; mode: CollectionMode; featured: boolean; position: number; publishAt: string | null;
  productIds: string[]; rules: { match: "ALL" | "ANY"; items: CollectionRule[] };
};
export type CollectionRecord = CollectionDraft & { id: string; revision: number; updatedAt: string };
export type PublishedCollection = Pick<CollectionRecord, "title" | "slug" | "description" | "imageUrl" | "imageAlt" | "seoTitle" | "seoDescription" | "featured" | "updatedAt">;
export type PublishedCollectionDetail = PublishedCollection & { productIds: string[] };
export type CollectionAdminList = {
  items: CollectionRecord[];
  products: { id: string; name: string; status: string }[];
  categories: { id: string; name: string }[];
  brands: { id: string; name: string }[];
  productChoicesTruncated: boolean;
};
