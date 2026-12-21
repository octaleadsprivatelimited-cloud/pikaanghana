import { isVariantAvailable } from "@/lib/variant-availability";
import type { Product } from "@/data/commerce";
import { money } from "@/data/commerce";
import { priceIncludingTax } from "@/lib/catalog-price";
import { productRouteKey } from "@/lib/product-url";
import { Link } from "@tanstack/react-router";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import "./product-comparison.css";

export const comparisonLimit = 3;

export function ProductComparison({ products, onRemove, onClear }: {
  products: Product[];
  onRemove: (id: string) => void;
  onClear: () => void;
}) {
  if (!products.length) return null;
  return <div className="catalog-comparison">
    <p role="status">{products.length} of {comparisonLimit} selected{products.length === 1 ? " · Choose another product" : ""}</p>
    <button className="catalog-compare-choice" type="button" onClick={onClear}>Clear selection</button>
    <Dialog>
      <DialogTrigger asChild>
        <button className="catalog-add-bag" type="button" disabled={products.length < 2}>Compare products</button>
      </DialogTrigger>
      <DialogContent className="catalog-comparison-dialog max-h-[85dvh] max-w-[min(860px,calc(100vw-24px))] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Compare products</DialogTitle>
          <DialogDescription>Compare current prices, sizes and stock.</DialogDescription>
        </DialogHeader>
        <div className="catalog-comparison-products">
          {products.map(product => <article key={product.id}>
            <Link to="/product/$productId" params={{ productId: productRouteKey(product) }}>
              {product.image && <img src={product.image} alt="" loading="lazy" />}
              <h3>{product.name}</h3>
            </Link>
            <dl>
              <div><dt>Price</dt><dd>{money(priceIncludingTax(product.price, product.taxRate, product.priceIncludesTax))}</dd></div>
              <div><dt>Category</dt><dd>{product.category}</dd></div>
              {product.brand && <div><dt>Brand</dt><dd>{product.brand}</dd></div>}
              <div><dt>Stock</dt><dd>{product.variants?.some(isVariantAvailable) ? "In stock" : "Sold out"}</dd></div>
              {product.options?.map(option => <div key={option.name}><dt>{option.name}</dt><dd>{option.values.join(", ")}</dd></div>)}
            </dl>
            <button className="catalog-compare-choice" type="button" onClick={() => onRemove(product.id)} aria-label={`Remove ${product.name} from comparison`}>Remove</button>
          </article>)}
        </div>
      </DialogContent>
    </Dialog>
  </div>;
}
