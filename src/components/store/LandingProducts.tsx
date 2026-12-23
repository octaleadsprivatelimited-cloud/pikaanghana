import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { money, type Product } from "@/data/commerce";
import { commerceApi } from "@/lib/commerce-api";
import { useCommerceCart } from "@/lib/commerce-cart";
import { useCommerceWishlist } from "@/lib/commerce-wishlist";
import type { ContentPageCopy } from "@/lib/content-page";
import { localCatalogPath } from "@/lib/local-markets";
import { loadCatalog } from "@/lib/product-loader";
import { notifyBagAdded } from "@/lib/store-notifications";
import { isVariantAvailable } from "@/lib/variant-availability";
import { HomeProductCard } from "./HomeProductCard";
import "./landing-products.css";

type Landing = NonNullable<ContentPageCopy["landing"]>;
type SaleOffer = { label: string; type: "PERCENTAGE" | "FIXED_AMOUNT"; value: number; minimumSpend: number; products: string[] };

function describeOffer(offer: SaleOffer) {
  const amount = offer.type === "PERCENTAGE" ? offer.value + "%" : money(offer.value);
  return offer.label + " · " + amount + " off at checkout" +
    (offer.minimumSpend > 0 ? " on orders of " + money(offer.minimumSpend) + " or more" : "");
}

export function LandingProducts({ settings, initial }: { settings: Landing; initial?: Product[] }) {
  const cart = useCommerceCart();
  const wishlist = useCommerceWishlist();
  const catalog = useQuery({ queryKey: ["landing-catalog"], queryFn: loadCatalog, initialData: initial, refetchInterval: 60_000, retry: 1 });
  const offers = useQuery({ queryKey: ["landing-offers"], queryFn: ({ signal }) =>
    commerceApi<SaleOffer[]>(localCatalogPath("/api/v1/storefront/sale-offers"), { signal }), retry: 1, refetchInterval: 60_000 });
  const [limit, setLimit] = useState(12);
  const ids = settings.productIds || [];
  const selected = new Set(ids);
  const products = (catalog.data || []).flatMap(product => {
    const variants = product.variants?.filter(isVariantAvailable) || [];
    const discounted = variants.filter(item => item.mrp > item.price);
    const matching = variants.length ? (offers.data || []).filter(offer => !offer.products.length || offer.products.includes(product.id)) : [];
    const sale = Boolean(discounted.length || matching.length);
    if (settings.saleOnly && !sale) return [];
    const badge = sale && settings.showSaleTag !== false ? "Sale" : product.badge;
    return [{ product: { ...product, badge }, matching, partial: discounted.length > 0 && discounted.length < variants.length, available: variants.length > 0 }];
  });
  const byId = new Map(products.map(row => [row.product.id, row]));
  const featured = ids.length ? ids.flatMap(id => byId.get(id) || []) : products;
  const categories = new Set(featured.map(row => row.product.category));
  const suggested = settings.suggested && ids.length ? products.filter(row => row.available && !selected.has(row.product.id))
    .sort((a, b) => Number(categories.has(b.product.category)) - Number(categories.has(a.product.category))).slice(0, 4) : [];
  function grid(rows: typeof products) {
    return <div className="home-product-grid">{rows.map(({ product, matching, partial }) =>
      <div className="landing-item" key={product.id}>
        <HomeProductCard items={cart.items} product={product} liked={wishlist.saved.includes(product.id)}
          onWishlist={async id => { await wishlist.toggle(id); }}
          onAdd={async (item, variantId) => {
            const saved = await cart.add(item.id, variantId);
            if (saved) notifyBagAdded(item.name);
            return saved;
          }} />
        {partial && <p>Reduced prices on selected options</p>}
        {matching.map((offer, index) => <p key={index}>{describeOffer(offer)}</p>)}
      </div>)}</div>;
  }
  return <div className="landing-products home-products-section">
    {catalog.isPending ? <p role="status">Loading products…</p> :
      catalog.isError && !catalog.data ? <button onClick={() => void catalog.refetch()}>Retry loading products</button> : <>
        {offers.isError && <button onClick={() => void offers.refetch()}>Offers unavailable. Retry</button>}
        {!!featured.length && <><h2>{settings.saleOnly ? "On sale" : "Shop the collection"}</h2>{grid(featured.slice(0, limit))}
          {featured.length > limit && <button className="btn outline" onClick={() => setLimit(value => value + 12)}>Show more products</button>}</>}
        {!initial && settings.saleOnly && <a className="landing-all-sales" href="/sale">Browse all sale items</a>}
        {!!suggested.length && <><h2>You may also like</h2>{grid(suggested)}</>}
        {!featured.length && !suggested.length && (offers.isPending ? <p role="status">Loading offers…</p> : <p>No matching products right now. <a href="/shop">Browse the shop</a></p>)}
      </>}
  </div>;
}
