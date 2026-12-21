import { useEffect, useRef, useState } from "react";
import { Link, createFileRoute, notFound } from "@tanstack/react-router";
import { StorePage } from "@/components/store/StoreHeader";
import { loadPublishedCollection } from "@/lib/collection-loader";
import { loadCatalog } from "@/lib/product-loader";
import { pageSeo } from "@/lib/seo";
import { productRouteKey } from "@/lib/product-url";
import { useStorefrontTranslation } from "@/lib/storefront-language";
import { priceIncludingTax } from "@/lib/catalog-price";
import { money, type Product } from "@/data/commerce";
import "@/components/store/managed-collections.css";

const pageSize = 24;
export const Route = createFileRoute("/collections/$slug")({
  loader: async ({ params }) => {
    const collection = await loadPublishedCollection(params.slug);
    if (!collection) throw notFound();
    const catalog = new Map((await loadCatalog()).map(product => [product.id, product]));
    return { collection, products: collection.productIds.flatMap(id => { const product = catalog.get(id); return product ? [product] : []; }) };
  },
  component: CollectionPage,
  head: ({ loaderData }) => loaderData ? pageSeo(`/collections/${loaderData.collection.slug}`, loaderData.collection.seoTitle || `${loaderData.collection.title} | pikaanghana`,
    loaderData.collection.seoDescription || loaderData.collection.description.replace(/\s+/g, " ").slice(0, 155) || `Explore ${loaderData.collection.title} at pikaanghana.`) : { meta: [{ title: "Collection not found | pikaanghana" }, { name: "robots", content: "noindex, nofollow" }] },
});

function CollectionPage() {
  const { collection, products } = Route.useLoaderData();
  const translation = useStorefrontTranslation("COLLECTION", collection.slug);
  return <StorePage><main className="managed-collection-page">
    <Link to="/collections">All collections</Link>
    <header><h1 lang={translation.lang}>{translation.copy?.title || collection.title}</h1>
      {(translation.copy?.description || collection.description) && <p lang={translation.lang}>{translation.copy?.description || collection.description}</p>}
      {collection.imageUrl && <img src={collection.imageUrl} alt={collection.imageAlt} />}
    </header>
    {products.length ? <CollectionProducts products={products} key={collection.slug} /> : <p>No products are currently available in this collection. <Link to="/shop">Shop all</Link></p>}
  </main></StorePage>;
}

function CollectionProducts({ products }: { products: Product[] }) {
  const [page, setPage] = useState(1);
  const heading = useRef<HTMLHeadingElement>(null);
  const pages = Math.max(1, Math.ceil(products.length / pageSize));
  useEffect(() => { setPage(value => Math.min(value, pages)); }, [pages]);
  function move(next: number) { setPage(next); heading.current?.focus(); }
  return <section>
    <h2 className="sr-only" ref={heading} tabIndex={-1}>Collection products</h2>
    <div className="managed-collection-product-grid">
      {products.slice((page - 1) * pageSize, page * pageSize).map(product => <article className="managed-collection-product" key={product.id}>
        <Link to="/product/$productId" params={{ productId: productRouteKey(product) }}>
          <figure style={{ background: product.tone }}>{product.image && <img src={product.image} alt={product.imageAlt || product.name} loading="lazy" />}</figure>
          <h2>{product.name}</h2>
        </Link>
        <p>{money(priceIncludingTax(product.price, product.taxRate, product.priceIncludesTax))}</p>
      </article>)}
    </div>
    {pages > 1 && <div className="managed-collection-pagination">
      <button type="button" onClick={() => move(page - 1)} disabled={page <= 1}>Previous page</button><span role="status">Page {page} of {pages}</span>
      <button type="button" onClick={() => move(page + 1)} disabled={page >= pages}>Next page</button>
    </div>}
  </section>;
}
