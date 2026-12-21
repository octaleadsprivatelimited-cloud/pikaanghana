export const storefrontLanguages = { en: "English", hi: "हिन्दी", te: "తెలుగు" } as const;
export type StorefrontLanguage = keyof typeof storefrontLanguages;
export const translationKinds = ["PRODUCT", "COLLECTION", "PAGE"] as const;
export type TranslationKind = typeof translationKinds[number];
export type TranslationCopy = { title: string; description: string };
export type TranslationTarget = { key: string; title: string };
export type TranslationEntry = {
  revision: number;
  draft: TranslationCopy | null;
  published: TranslationCopy | null;
  versions: Array<{ revision: number; kind: "DRAFT" | "PUBLISHED" | "UNPUBLISHED" | "RESTORED"; copy: TranslationCopy | null; at: string }>;
};
export const translationAdminPath = "/api/v1/admin/content/translations";
export const translationPublicPath = "/api/v1/storefront/translations";
