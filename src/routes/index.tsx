import { loadCatalog } from "@/lib/product-loader";
import { createFileRoute } from "@tanstack/react-router";
import { EcommerceHome } from "@/components/store/EcommerceHome";
import { pageSeo, storeStructuredData } from "@/lib/seo";
import { loadPublishedCollections } from "@/lib/collection-loader";

export const Route = createFileRoute("/")({
  loader: async () => {
    const [products, collections] = await Promise.all([loadCatalog(), loadPublishedCollections().catch(() => [])]);
    return { products, collections, featuredCollections: collections.filter(collection => collection.featured).slice(0, 6) };
  },
  component: EcommerceHome,
  head: () => ({
    ...pageSeo("/", "Women's Clothing | pikaanghana", "Discover kurtas, sarees, dresses and co-ord sets from pikaanghana. Explore silhouettes, colours and sizes for your wardrobe."),
    scripts: [storeStructuredData],
  }),
});
