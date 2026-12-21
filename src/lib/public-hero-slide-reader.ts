import type { HeroSlideList } from "./hero-slides";
import { commerceServiceHeaders, commerceServiceUrl } from "./commerce-service";
import { publicHeroSlidesPath } from "../../commerce-api/src/hero-slide-contract";

type Reader = () => Promise<HeroSlideList>;
const key = Symbol.for("pikaanghana.publicHeroSlidesReader");

export async function readPublicHeroSlides() {
  const read = (globalThis as unknown as Record<symbol, Reader | undefined>)[key];
  if (read) return read();
  const response = await fetch(commerceServiceUrl(publicHeroSlidesPath), {
    headers: commerceServiceHeaders(), cache: "no-store", signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error("Homepage images are temporarily unavailable.");
  return ((await response.json()) as { data: HeroSlideList }).data;
}
