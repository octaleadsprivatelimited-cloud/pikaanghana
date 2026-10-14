import { loadCatalog } from "@/lib/product-loader";
import { createFileRoute } from "@tanstack/react-router";
import { ShopPage } from "@/components/store/ShopPage";
import { pageSeo } from "@/lib/seo";
import shopLayoutCss from "@/shop-layout.css?url";

export const Route = createFileRoute("/shop")({
  loader: () => loadCatalog(),
  component: ShopPage,
  head: () => {
    const seo = pageSeo("/shop", "Shop Women's Clothing | pikaanghana", "Browse pikaanghana kurtas, sarees, dresses and co-ords by collection, size, colour and price.");
    return { ...seo, links: [...seo.links, { rel: "stylesheet", href: shopLayoutCss }] };
  },
});
