import { commerceApi, CommerceApiError } from "@/lib/commerce-api";
import { storefrontPreview } from "@/lib/storefront-preview";

export type ContentPageCopy = { title: string; body: string; seoTitle: string; seoDescription: string };
export type PublishedContentPage = ContentPageCopy & { slug: string; publishedAt: string };

export async function loadContentPage(slug: string): Promise<PublishedContentPage | null> {
  if (storefrontPreview) return null;
  if (import.meta.env.SSR) return (await import("./public-content-page-reader")).readPublicContentPage(slug);
  try {
    return await commerceApi<PublishedContentPage>(`/api/v1/storefront/pages/${encodeURIComponent(slug)}`);
  } catch (error) {
    if (error instanceof CommerceApiError && error.status === 404) return null;
    throw error;
  }
}
