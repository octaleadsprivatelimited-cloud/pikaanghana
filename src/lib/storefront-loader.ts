import { commerceApi } from "./commerce-api";
import type { StorefrontConfig } from "./storefront-config";

export async function loadStorefront(hostname?: string): Promise<StorefrontConfig | null> {
  if (import.meta.env.SSR) return (await import("./public-storefront-reader")).readPublicStorefront(hostname);
  try { return await commerceApi<StorefrontConfig>("/api/v1/storefront/config"); }
  catch { return null; }
}
