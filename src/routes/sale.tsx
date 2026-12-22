import { createFileRoute } from "@tanstack/react-router";
import { StorePage } from "@/components/store/StoreHeader";
import { LandingProducts } from "@/components/store/LandingProducts";
import { loadCatalog } from "@/lib/product-loader";
import { pageSeo } from "@/lib/seo";

const description = "Explore reduced prices and current checkout offers on selected styles.";
export const Route = createFileRoute("/sale")({
  loader: () => loadCatalog(),
  head: () => pageSeo("/sale", "Sale | pikaanghana", description),
  component: Sale,
});

function Sale() {
  const initial = Route.useLoaderData();
  return <StorePage><main className="information-page landing-page">
    <header><h1>Sale</h1><p>{description}</p></header>
    <LandingProducts initial={initial} settings={{ description, saleOnly: true, showSaleTag: true }} />
  </main></StorePage>;
}
