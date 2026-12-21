import { commerceApi } from "./commerce-api";
import { storefrontPreview } from "./storefront-preview";
import { publicHeroSlidesPath } from "../../commerce-api/src/hero-slide-contract";

export type HeroSlide = { id: string; imageUrl: string; alt: string };
export type HeroSlideList = { slides: HeroSlide[] };
export const heroSlideChangeKey = "pikaanghana:hero-slides-updated";
export { publicHeroSlidesPath };

export async function loadHeroSlides(): Promise<HeroSlide[]> {
  if (storefrontPreview) return [];
  try {
    const result = import.meta.env.SSR
      ? await (await import("./public-hero-slide-reader")).readPublicHeroSlides()
      : await commerceApi<HeroSlideList>(publicHeroSlidesPath);
    return result.slides;
  } catch {
    return [];
  }
}
