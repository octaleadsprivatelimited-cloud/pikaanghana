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
  return <StorePage><main className="managed-collection-page"><header><h1>Collections</h1></header>
    {collections.length ? <ManagedCollectionTiles collections={collections} /> : <p>Explore the full catalog in <Link to="/shop">Shop all</Link>.</p>}
    <CatalogCategoryLinks />
  </main></StorePage>;
}
