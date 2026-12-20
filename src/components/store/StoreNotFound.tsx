import { Link } from "@tanstack/react-router";
import { ArrowRight, ArrowUpRight, Headphones, PackageSearch, Search } from "lucide-react";
import { useStorefrontConfig } from "@/lib/storefront-config";
import { StorePage } from "./StoreHeader";

const collections = ["Kurtas & Sets", "Sarees", "Dresses", "Co-ords"];

export function StoreNotFound() {
  const { storeName } = useStorefrontConfig();
  return <>
    <title>{`Page not found | ${storeName}`}</title>
    <meta name="robots" content="noindex, follow" />
    <StorePage>
      <main className="store-not-found not-found-recovery">
        <div className="not-found-scene" aria-hidden="true">
          <span className="not-found-scene-brand">{storeName}</span>
          <div className="not-found-numerals"><span>4</span><i><Search /></i><span>4</span></div>
          <span className="not-found-scene-caption">A fresh direction.</span>
        </div>
        <section className="not-found-content" aria-labelledby="not-found-heading">
          <p className="eyebrow">A little off the style trail · 404</p>
          <h1 id="not-found-heading">We couldn’t find this page.</h1>
          <p>This link may have changed, or the product may no longer be available. There’s more to discover in the collection.</p>
          <form action="/shop" method="get" role="search" className="not-found-search">
            <label htmlFor="not-found-search">Find your next favourite</label>
            <div><Search aria-hidden="true" /><input id="not-found-search" name="q" type="search" required maxLength={100} placeholder="Search kurtas, sarees, dresses…" /><button type="submit" aria-label="Search the collection"><ArrowRight aria-hidden="true" /></button></div>
          </form>
          <nav className="not-found-collections" aria-label="Browse clothing collections">
            {collections.map(category => <Link key={category} to="/shop" search={{ category }}>{category}<ArrowUpRight aria-hidden="true" /></Link>)}
          </nav>
          <div className="not-found-actions"><Link to="/shop">Explore the shop <ArrowRight aria-hidden="true" /></Link><Link to="/">Back to home</Link></div>
          <div className="not-found-help"><Link to="/track"><PackageSearch aria-hidden="true" />Track an order</Link><Link to="/contact"><Headphones aria-hidden="true" />Contact us</Link></div>
        </section>
      </main>
    </StorePage>
  </>;
}
