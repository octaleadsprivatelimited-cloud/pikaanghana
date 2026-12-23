import { commerceApi } from "./commerce-api";
import { storefrontPreview } from "./storefront-preview";
import { publicHeroSlidesPath, publicStyleImagesPath, type StyleImage } from "../../commerce-api/src/hero-slide-contract";

export type HeroSlide = { id: string; imageUrl: string; alt: string };
export type HeroSlideList = { slides: HeroSlide[] };
export const heroSlideChangeKey = "pikaanghana:hero-slides-updated";
export { publicHeroSlidesPath, publicStyleImagesPath, type StyleImage };
export type StyleImageList = { images: StyleImage[] };
export const styleImageChangeKey = "pikaanghana:style-images-updated";
export const categorySlots = {
  "Kurtas & Sets": "kurtas", Sarees: "sarees", Dresses: "dresses", "Co-ords": "co-ords",
} as const satisfies Record<string, StyleImage["slot"]>;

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

export async function loadStyleImages(): Promise<StyleImage[]> {
  if (storefrontPreview) return [];
  try {
    const result = import.meta.env.SSR
      ? await (await import("./public-hero-slide-reader")).readPublicStyleImages()
      : await commerceApi<StyleImageList>(publicStyleImagesPath);
    return result.images;
  } catch {
    return [];
  }
}
