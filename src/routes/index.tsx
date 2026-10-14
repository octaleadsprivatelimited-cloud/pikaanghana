import { loadCatalog } from "@/lib/product-loader";
import { createFileRoute } from "@tanstack/react-router";
import { EcommerceHome } from "@/components/store/EcommerceHome";
import { pageSeo, storeStructuredData } from "@/lib/seo";

export const Route = createFileRoute("/")({
  loader: () => loadCatalog(),
  component: EcommerceHome,
  head: () => ({
    ...pageSeo("/", "Women's Clothing | pikaanghana", "Discover kurtas, sarees, dresses and co-ord sets from pikaanghana. Explore silhouettes, colours and sizes for your wardrobe."),
    scripts: [storeStructuredData],
  }),
});
