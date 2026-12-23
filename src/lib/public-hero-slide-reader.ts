import type { HeroSlideList, StyleImageList } from "./hero-slides";
import { commerceServiceHeaders, commerceServiceUrl } from "./commerce-service";
import { publicHeroSlidesPath, publicStyleImagesPath } from "../../commerce-api/src/hero-slide-contract";

async function readImages<T>(name: string, path: string) {
  const read = (globalThis as unknown as Record<symbol, (() => Promise<T>) | undefined>)[Symbol.for(name)];
  if (read) return read();
  const response = await fetch(commerceServiceUrl(path), {
    headers: commerceServiceHeaders(), cache: "no-store", signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error("Homepage images are temporarily unavailable.");
  return ((await response.json()) as { data: T }).data;
}

export const readPublicHeroSlides = () => readImages<HeroSlideList>("pikaanghana.publicHeroSlidesReader", publicHeroSlidesPath);
export const readPublicStyleImages = () => readImages<StyleImageList>("pikaanghana.publicStyleImagesReader", publicStyleImagesPath);
