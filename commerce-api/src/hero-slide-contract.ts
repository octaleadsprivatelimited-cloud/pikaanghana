export const publicHeroSlidesPath = "/api/v1/storefront/hero-slides";

export const publicStyleImagesPath = "/api/v1/storefront/style-images";
export const styleSlots = ["kurtas", "sarees", "dresses", "co-ords"] as const;
export type StyleImage = { slot: typeof styleSlots[number]; id: string; imageUrl: string; alt: string };

export function isManagedHeroMedia(href: string) {
  try {
    const url = new URL(href, "https://store.invalid");
    const path = decodeURIComponent(url.pathname).toLowerCase();
    return [publicHeroSlidesPath, publicStyleImagesPath].some(prefix => path.startsWith(prefix + "/"));
  } catch {
    return false;
  }
}
