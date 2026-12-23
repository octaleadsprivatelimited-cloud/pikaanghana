import { loadCatalog } from "@/lib/product-loader";
import { createFileRoute } from "@tanstack/react-router";
import { EcommerceHome } from "@/components/store/EcommerceHome";
import { pageSeo, storeStructuredData } from "@/lib/seo";
import { loadPublishedCollections } from "@/lib/collection-loader";
import { loadHeroSlides, loadStyleImages } from "@/lib/hero-slides";

export const Route = createFileRoute("/")({
  loader: async () => {
    const [products, collections, heroSlides, styleImages] = await Promise.all([loadCatalog(), loadPublishedCollections().catch(() => []), loadHeroSlides(), loadStyleImages()]);
    return { products, collections, heroSlides, styleImages, featuredCollections: collections.filter(collection => collection.featured).slice(0, 6) };
  },
  component: EcommerceHome,
  head: () => ({
    ...pageSeo("/", "Women's Clothing | pikaanghana", "Discover kurtas, sarees, dresses and co-ord sets from pikaanghana. Explore silhouettes, colours and sizes for your wardrobe."),
    scripts: [storeStructuredData],
  }),
});
