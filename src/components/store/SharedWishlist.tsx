import { isVariantAvailable } from "@/lib/variant-availability";
import { useEffect, useState } from "react";
import { commerceApi } from "@/lib/commerce-api";
import { productPath } from "@/lib/product-url";
import { priceIncludingTax } from "@/lib/catalog-price";
import { money } from "@/data/commerce";
import { StorePage } from "./StoreHeader";

type SharedProduct = { id: string; slug: string; name: string; taxRate?: number; priceIncludesTax?: boolean; media?: { url: string; alt?: string; type: string }[]; variants: { price: number; stock: number }[] };

export function SharedWishlist() {
  const [result, setResult] = useState<SharedProduct[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    const token = new URLSearchParams(window.location.hash.slice(1)).get("share") || "";
    if (!/^[A-Za-z0-9_-]{32}$/.test(token)) { setError("This wishlist link is invalid or expired."); return; }
    let active = true;
    void commerceApi<SharedProduct[]>("/api/v1/storefront/wishlist", { headers: { "x-wishlist-share": token } })
      .then(products => { if (active) setResult(products); })
      .catch(() => { if (active) setError("This wishlist could not be opened. Ask for a new link or try again."); });
    return () => { active = false; };
  }, []);
  return <StorePage><main className="information-page"><h1>Shared wishlist</h1>
    {error ? <p role="alert">{error}</p> : !result ? <p role="status">Loading wishlist…</p> : result.length === 0 ? <p>No products are currently available to view.</p> : <div className="bag-recommendations">
      {result.map(product => {
        const image = product.media?.find(item => item.type === "IMAGE");
        const price = product.variants.find(isVariantAvailable)?.price ?? product.variants[0]?.price;
        return <a href={productPath(product)} key={product.id}>{image && <img src={image.url} alt={image.alt || product.name} loading="lazy" />}<b>{product.name}</b>{price != null && <span>{money(priceIncludingTax(price, product.taxRate, product.priceIncludesTax))}</span>}</a>;
      })}
    </div>}
    <a href="/shop">Browse the shop</a>
  </main></StorePage>;
}
