import type { PublishedCollection, PublishedCollectionDetail } from "../../commerce-api/src/managed-collection-contract";
import { commerceServiceHeaders, commerceServiceUrl } from "./commerce-service";

type Reader = (slug?: string) => Promise<PublishedCollection[] | PublishedCollectionDetail | null>;
const key = Symbol.for("pikaanghana.publicCollectionsReader");

export async function readPublicCollections(slug?: string) {
  const internal = (globalThis as unknown as Record<symbol, Reader | undefined>)[key];
  if (internal) return internal(slug);
  const suffix = slug ? `/${encodeURIComponent(slug)}` : "";
  const response = await fetch(commerceServiceUrl(`api/v1/collections${suffix}`), {
    headers: commerceServiceHeaders(), cache: "no-store", signal: AbortSignal.timeout(5000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Collections could not be loaded. Please try again.");
  return ((await response.json()) as { data: PublishedCollection[] | PublishedCollectionDetail }).data;
}
