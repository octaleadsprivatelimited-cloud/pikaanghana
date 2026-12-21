export const publicHeroSlidesPath = "/api/v1/storefront/hero-slides";

export function isManagedHeroMedia(href: string) {
  try {
    const url = new URL(href, "https://store.invalid");
    return decodeURIComponent(url.pathname).toLowerCase().startsWith(`${publicHeroSlidesPath}/`);
  } catch {
    return false;
  }
}
