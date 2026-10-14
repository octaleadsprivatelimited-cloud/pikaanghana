import { commerceApi } from "./commerce-api";
import type { StorefrontConfig } from "./storefront-config";
import { storefrontPreview } from "./storefront-preview";

export async function loadStorefront(hostname?: string): Promise<StorefrontConfig | null> {
  if (storefrontPreview) return commerceApi<StorefrontConfig>("/api/v1/storefront/config");
  if (import.meta.env.SSR) return (await import("./public-storefront-reader")).readPublicStorefront(hostname);
  try { return await commerceApi<StorefrontConfig>("/api/v1/storefront/config"); }
  catch { return null; }
}
