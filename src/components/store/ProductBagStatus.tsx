import { Link } from "@tanstack/react-router";
import { ShoppingBag } from "lucide-react";
import type { Product } from "@/data/commerce";
import { purchaseLimitLabel } from "@/lib/variant-availability";
import type { ProductBag } from "./product-bag";
import "./product-bag-status.css";

export function ProductBagStatus({ product, bag, showLimits = false }: {
  product: Product; bag: ProductBag; showLimits?: boolean;
}) {
  const limits = showLimits ? purchaseLimitLabel(product) : "";
  if (!bag.quantity && !limits) return null;
  return <div className="product-bag-status">
    {!!bag.quantity && <Link to="/cart" aria-label={`View bag with ${bag.quantity} × ${product.name}`}>
      <ShoppingBag size={14} aria-hidden="true" />
      <span>{bag.quantity} in bag</span>
      <span>View</span>
    </Link>}
    {limits && <span>{limits}</span>}
  </div>;
}
