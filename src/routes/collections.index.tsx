import { ArrowRight } from "lucide-react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { StorePage } from "@/components/store/StoreHeader";
import { ManagedCollectionTiles } from "@/components/store/ManagedCollectionTiles";
import { CatalogCategoryLinks } from "@/components/store/CatalogCategoryLinks";
import { loadPublishedCollections } from "@/lib/collection-loader";
import { pageSeo } from "@/lib/seo";

export const Route = createFileRoute("/collections/")({
  loader: () => loadPublishedCollections(),
  component: CollectionsPage,
  head: () => pageSeo("/collections", "Collections | pikaanghana", "Browse curated clothing collections from pikaanghana."),
});

function CollectionsPage() {
  const collections = Route.useLoaderData();
  return (
    <StorePage>
      <main className="managed-collection-page">
        <header className={collections.length ? "collection-heading" : "collection-intro"}>
          <div>
            <h1>Collections</h1>
            {!collections.length && <p>New collections are on the way. Explore all styles in the meantime.</p>}
          </div>
          <Link to="/shop" className="btn dark">Shop all <ArrowRight aria-hidden="true" /></Link>
          {!collections.length && <img src="/images/pikaanghana-fashion-hero.png" alt="" />}
        </header>
        {collections.length > 0 && <ManagedCollectionTiles collections={collections} />}
        <CatalogCategoryLinks />
      </main>
    </StorePage>
  );
}
