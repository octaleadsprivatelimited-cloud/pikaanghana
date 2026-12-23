import { productBag } from "./product-bag";
import { ProductBagStatus } from "./ProductBagStatus";
import type { CartEntry } from "@/lib/commerce-cart";
import { isVariantAvailable } from "@/lib/variant-availability";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Heart, LoaderCircle, Plus } from "lucide-react";
import { money, type Product } from "@/data/commerce";
import { priceIncludingTax } from "@/lib/catalog-price";
import { productRouteKey } from "@/lib/product-url";
import { trackCommerceEvent } from "@/lib/analytics";
import { productAnalyticsItem } from "@/lib/commerce-analytics";
import { ProductCardGallery } from "./ProductCardGallery";
import { AdditionalDisplayPrice } from "./DisplayPrices";
import { ProductQuickAddDialog, type ProductAddHandler } from "./ProductQuickAddDialog";

export function HomeProductCard({ items, product, onAdd, liked, onWishlist }: { items: CartEntry[]; product: Product; onAdd: ProductAddHandler; liked: boolean; onWishlist: (productId: string) => void | Promise<void> }) {
  const [pending, setPending] = useState(false);
  const [wishlistPending, setWishlistPending] = useState(false);
  const [error, setError] = useState("");
  const bag = productBag(product, items);
  const available = (product.variants || []).filter(isVariantAvailable);
  const variant = available.reduce((lowest, candidate) => candidate.price < lowest.price ? candidate : lowest, available[0]) || product.variants?.[0];
  const price = variant?.price ?? product.price, mrp = variant?.mrp ?? product.mrp;
  const priceVaries = new Set(available.map(option => option.price)).size > 1;
  const requiresChoice = (product.variants?.length || 0) > 1 || (product.options || []).some(option => option.values.length > 1);
  const selectProduct = () => {
    const item = productAnalyticsItem(product);
    if (item) trackCommerceEvent("select_item", { items: [item], item_list_name: "Home favourites" });
  };
  const add = async () => {
    if (!variant || !available.length || bag.atLimit || pending) return;
    setPending(true); setError("");
    try { await onAdd(product, variant.id); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Your bag could not be updated. Please try again."); }
    finally { setPending(false); }
  };
  const addButton = <button className="home-product-add purchase-cta" type="button" disabled={!available.length || bag.atLimit || pending} aria-label={bag.atLimit ? `Bag limit reached for ${product.name}` : available.length ? `Add ${product.name} to bag` : `${product.name} is sold out`} onClick={requiresChoice ? undefined : () => { void add(); }}>{pending ? <LoaderCircle className="product-quick-add-spinner" aria-hidden="true" /> : available.length && !bag.atLimit ? <Plus aria-hidden="true" /> : null}<span>{pending ? "Adding…" : bag.atLimit ? "Limit" : available.length ? "Add" : "Sold out"}</span></button>;

  return <article className="home-product-card" data-reveal>
    <div className="home-product-art" style={{ backgroundColor: product.tone }}>
      <ProductCardGallery product={product} onSelect={selectProduct} />
      {product.badge && <span className="home-product-badge">{product.badge}</span>}
      <button className="home-product-wishlist" type="button" aria-label={`${liked ? "Remove" : "Save"} ${product.name} ${liked ? "from" : "to"} wishlist`} aria-pressed={liked} disabled={wishlistPending} onClick={async () => {
        setWishlistPending(true);
        try { await onWishlist(product.id); } catch { setError("Your wishlist could not be updated. Please try again."); }
        finally { setWishlistPending(false); }
      }}><Heart aria-hidden="true" fill={liked ? "currentColor" : "none"} /></button>
    </div>
    <div className="home-product-info">
      <div><h3><Link to="/product/$productId" params={{ productId: productRouteKey(product) }} onClick={selectProduct}>{product.name}</Link></h3><p className="home-product-price">{priceVaries && <span>From </span>}{money(priceIncludingTax(price, product.taxRate, product.priceIncludesTax))}{mrp > price && <s>{money(priceIncludingTax(mrp, product.taxRate, product.priceIncludesTax))}</s>}</p><AdditionalDisplayPrice variantId={variant?.id} /></div>
      {requiresChoice && available.length ? <ProductQuickAddDialog bag={bag} product={product} onAdd={onAdd}>{addButton}</ProductQuickAddDialog> : addButton}
    </div>
    <ProductBagStatus product={product} bag={bag} />
    {error && <p className="home-product-error" role="alert">{error}</p>}
  </article>;
}
