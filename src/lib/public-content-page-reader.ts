import { commerceServiceHeaders, commerceServiceUrl } from "./commerce-service";
import type { PublishedContentPage } from "./content-page";

const readerKey = Symbol.for("pikaanghana.publicContentPageReader");
type Reader = (slug: string) => Promise<PublishedContentPage | null>;

export async function readPublicContentPage(slug: string): Promise<PublishedContentPage | null> {
  if (slug.length > 100 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return null;
  const reader = (globalThis as unknown as Record<symbol, Reader | undefined>)[readerKey];
  if (reader) return reader(slug);
  const response = await fetch(commerceServiceUrl(`api/v1/storefront/pages/${encodeURIComponent(slug)}`), {
    headers: commerceServiceHeaders(), signal: AbortSignal.timeout(3000), cache: "no-store",
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Content page service unavailable");
  return ((await response.json()) as { data: PublishedContentPage }).data;
}
