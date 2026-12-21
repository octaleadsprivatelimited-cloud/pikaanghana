import { isVariantAvailable } from "@/lib/variant-availability";
import { type Product, money } from "@/data/commerce";
import { productPath } from "@/lib/product-url";
import { priceIncludingTax } from "@/lib/catalog-price";
import { productRelationshipKinds, productRelationshipLabels } from "../../../commerce-api/src/product-presentation-contract";

export function ProductRelationships({ product, catalog }: { product: Product; catalog: Product[] }) {
  const byId = new Map(catalog.filter(item => item.id !== product.id).map(item => [item.id, item]));
  return <>{productRelationshipKinds.map(kind => {
    const curated = (product.presentation?.relationships?.[kind] ?? []).flatMap(id => {
      const item = byId.get(id);
      return item ? [item] : [];
    });
    const items = kind === "related" && !curated.length ? catalog.filter(item => item.id !== product.id && item.category === product.category && item.variants?.some(isVariantAvailable)).slice(0, 4) : curated;
    if (!items.length) return null;
    return <section key={kind} className="product-relationship-row" aria-label={productRelationshipLabels[kind]}>
      <h2>{productRelationshipLabels[kind]}</h2>
      <ul>{items.map(item => <li key={item.id}><a href={productPath(item)}>
        {item.image && <img loading="lazy" src={item.image} alt={item.imageAlt || item.name} />}
        <strong>{item.name}</strong><span>{money(priceIncludingTax(item.price, item.taxRate, item.priceIncludesTax))}</span>
      </a></li>)}</ul>
    </section>;
  })}</>;
}
