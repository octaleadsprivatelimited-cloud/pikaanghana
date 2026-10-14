import type { StorefrontConfig } from "./storefront-config";
import { commerceServiceUrl, commerceServiceHeaders } from "./commerce-service";

const readerKey = Symbol.for("pikaanghana.publicStorefrontReader");
type Reader = (hostname?: string) => Promise<StorefrontConfig>;
export async function readPublicStorefront(hostname?: string): Promise<StorefrontConfig | null> {
  const reader = (globalThis as unknown as Record<symbol, Reader | undefined>)[readerKey];
  try {
    if (reader) return await reader(hostname);
    const response = await fetch(commerceServiceUrl("api/v1/storefront/config"), { headers: commerceServiceHeaders(), signal: AbortSignal.timeout(3000) });
    if (!response.ok) return null;
    return ((await response.json()) as { data: StorefrontConfig }).data;
  } catch { return null; }
}
