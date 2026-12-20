import type { PublishedCollection, PublishedCollectionDetail } from "../../commerce-api/src/managed-collection-contract";
import { commerceApi, CommerceApiError } from "./commerce-api";
import { storefrontPreview } from "./storefront-preview";

async function query(slug?: string) {
  if (storefrontPreview) return slug ? null : [];
  if (import.meta.env.SSR) return (await import("./public-collections-reader")).readPublicCollections(slug);
  try { return await commerceApi<PublishedCollection[] | PublishedCollectionDetail>(`/api/v1/collections${slug ? `/${encodeURIComponent(slug)}` : ""}`); }
  catch (error) {
    if (error instanceof CommerceApiError && error.status === 404) return null;
    throw error;
  }
}

export async function loadPublishedCollections() {
  const rows = await query();
  return Array.isArray(rows) ? rows : [];
}

export async function loadPublishedCollection(slug: string) {
  if (slug.length > 100 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return null;
  const row = await query(slug);
  return row && !Array.isArray(row) ? row : null;
}
