import type { StoreTheme } from "../../commerce-api/src/store-theme-contract";
import { commerceServiceHeaders, commerceServiceUrl } from "./commerce-service";

type Reader = () => Promise<StoreTheme | null>;
export async function readPublicTheme() {
  try {
    const reader = (globalThis as unknown as Record<symbol, Reader | undefined>)[Symbol.for("pikaanghana.publicStoreThemeReader")];
    if (reader) return await reader();
    const response = await fetch(commerceServiceUrl("api/v1/storefront/theme"), {
      headers: commerceServiceHeaders(), signal: AbortSignal.timeout(2700),
    });
    return response.ok ? ((await response.json()) as { data: StoreTheme | null }).data : null;
  } catch { return null; }
}
