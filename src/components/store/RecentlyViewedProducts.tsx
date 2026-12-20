import { useEffect, useState } from "react";
import type { Product } from "@/data/commerce";
import { money } from "@/data/commerce";
import { priceIncludingTax } from "@/lib/catalog-price";
import { productRouteKey } from "@/lib/product-url";
import { Link } from "@tanstack/react-router";
import { ProductCardImage } from "./ProductCardImage";

const storageKey = "pikaanghana_recently_viewed_v1";
const maximumHistory = 12;

export function RecentlyViewedProducts({ productId, products }: { productId: string; products: Product[] }) {
  const [history, setHistory] = useState<string[]>([]);
  useEffect(() => {
    try {
      const stored: unknown = JSON.parse(sessionStorage.getItem(storageKey) || "[]");
      const ids = Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : [];
      const next = [...new Set([productId, ...ids])].slice(0, maximumHistory);
      setHistory(next);
      sessionStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      setHistory([]);
    }
  }, [productId]);

  const catalog = new Map(products.map(product => [product.id, product]));
  const visible = history.flatMap(id => {
    const product = catalog.get(id);
    return product && id !== productId ? [product] : [];
  }).slice(0, 4);
  if (!visible.length) return null;

  const clear = () => {
    setHistory([]);
    try { sessionStorage.removeItem(storageKey); } catch { /* The view is already cleared. */ }
  };

  return <section className="recently-viewed" aria-labelledby="recently-viewed-title">
    <header>
      <h2 id="recently-viewed-title">Recently viewed</h2>
      <button type="button" onClick={clear}>Clear history</button>
    </header>
    <div className="catalog-grid">
      {visible.map(product => <article className="catalog-card-clickable" key={product.id}>
        <Link to="/product/$productId" params={{ productId: productRouteKey(product) }}>
          <div className="catalog-art" style={{ background: product.tone }}>
            {product.image ? <ProductCardImage product={product} /> : <span aria-hidden="true">{product.glyph}</span>}
          </div>
          <h3>{product.name}</h3>
          <p>{money(priceIncludingTax(product.price, product.taxRate, product.priceIncludesTax))}</p>
        </Link>
      </article>)}
    </div>
  </section>;
}
