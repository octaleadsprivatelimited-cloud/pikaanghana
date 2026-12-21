import { isVariantAvailable } from "@/lib/variant-availability";
import { productRouteKey } from "@/lib/product-url";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "@tanstack/react-router";
import {
  Filter,
  Search,
  ShoppingBag,
  X,
} from "lucide-react";
import { trackCommerceEvent, trackLocalSearch } from "@/lib/analytics";
import { analyticsItemsForProducts, productAnalyticsItem } from "@/lib/commerce-analytics";
import { useCommerceImpression } from "@/lib/commerce-analytics-hooks";
import { priceIncludingTax } from "@/lib/catalog-price";
import { Route } from "@/routes/shop";
import { money } from "@/data/commerce";
import { useStoreProducts } from "@/lib/store-products";
import { useCommerceCart } from "@/lib/commerce-cart";
import { StorePage } from "./StoreHeader";
import { CampaignSlot } from "@/lib/promotions";
import { ProductCardImage } from "./ProductCardImage";
import { AdditionalDisplayPrice } from "./DisplayPrices";
import { ProductQuickAddDialog } from "./ProductQuickAddDialog";
import { ProductComparison, comparisonLimit } from "./ProductComparison";
import { notifyBagAdded } from "@/lib/store-notifications";
import { catalogMatchesPrice, matchingCatalogVariant, variantOption } from "@/lib/catalog-filters";
import { productFacetValue, useCategoryShopFacets } from "@/lib/category-shop-facets";
import { commerceApi } from "@/lib/commerce-api";
import type { PublicProductSignal } from "../../../commerce-api/src/public-product-signals-contract";
import { normalizedSearch, recordPopularSearch, storeSearchHistory, useCatalogSearchRules } from "@/lib/catalog-search";

const productsPerPage = 24;
export function ShopPage() {
  const products = useStoreProducts(Route.useLoaderData());
  const location = useLocation();
  const params = new URLSearchParams(location.searchStr);
  const [category, setCategory] = useState(params.get("category") || "All"),
    [query, setQuery] = useState(params.get("q") || ""),
    [sort, setSort] = useState("featured"),
    [min, setMin] = useState(""),
    [max, setMax] = useState(""),
    [brand, setBrand] = useState(""),
    [size, setSize] = useState(""),
    [colour, setColour] = useState(""),
    [rating, setRating] = useState(""),
    [inStockOnly, setInStockOnly] = useState(false),
    [filters, setFilters] = useState(false);
  const [page, setPage] = useState(1);
  const [signals, setSignals] = useState<PublicProductSignal[]>([]);
  const searchRules = useCatalogSearchRules();
  const byProduct = useMemo(() => new Map(signals.map(row => [row.productId, row])), [signals]);
  useEffect(() => {
    let active = true;
    void commerceApi<PublicProductSignal[]>("/api/v1/catalog/signals").then(data => { if (active) setSignals(data); }).catch(() => {});
    return () => { active = false; };
  }, []);
  const [comparedIds, setComparedIds] = useState<string[]>([]);
  const compared = comparedIds.flatMap(id => products.find(product => product.id === id) || []);
  const removeCompared = (id: string) => setComparedIds(current => current.filter(selected => selected !== id));
  const toggleCompared = (id: string) => setComparedIds(current => {
    const valid = current.filter(selected => products.some(product => product.id === selected));
    if (valid.includes(id)) return valid.filter(selected => selected !== id);
    return valid.length < comparisonLimit ? [...valid, id] : valid;
  });
  const cart = useCommerceCart();
  useEffect(() => {
    const next = new URLSearchParams(location.searchStr);
    setCategory(next.get("category") || "All");
    setQuery(next.get("q") || "");
    const referral = next.get("ref");
    if (referral && /^PK[0-9A-F]{20}$/.test(referral) && ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname)) {
      try { sessionStorage.setItem("pikaanghana-referral", referral); } catch { /* The shopper can still enter the code. */ }
    }
    const search = next.get("q");
    if (search) { storeSearchHistory(search); recordPopularSearch(search); }
  }, [location.searchStr]);
  useEffect(() => {
    if (!filters) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFilters(false);
    };
    const closeOnWideScreen = () => {
      if (window.innerWidth > 850) setFilters(false);
    };
    document.body.classList.add("mobile-overlay-open");
    window.addEventListener("keydown", closeOnEscape);
    window.addEventListener("resize", closeOnWideScreen);
    return () => {
      document.body.classList.remove("mobile-overlay-open");
      window.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("resize", closeOnWideScreen);
    };
  }, [filters]);
  const categories = ["All", ...new Set(products.map((p) => p.category))];
  const categoryFacets = useCategoryShopFacets(products, category);
  const categoryAttributeFilters = categoryFacets.filters;
  const facets = useMemo(() => {
    const options = products.flatMap(product => product.variants || []);
    const sorted = (values: Array<string | undefined>) => [...new Set(values.filter((value): value is string => Boolean(value)))].sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
    return { brands: sorted(products.map(product => product.brand)), sizes: sorted(options.map(variant => variantOption(variant, ["size"]))), colours: sorted(options.map(variant => variantOption(variant, ["color", "colour"]))) };
  }, [products]);
  const shown = useMemo(() => {
    const target = normalizedSearch(query);
    const terms = searchRules.synonyms.find(group => group.includes(target)) || [target];
    const featured = searchRules.featured.find(row => row.term === target)?.products || [];
    const rank = (id: string) => { const index = featured.indexOf(id); return index < 0 ? featured.length : index; };
    return products
        .filter(
          (p) =>
            (category === "All" || p.category === category) &&
            (!brand || p.brand === brand) &&
            (!rating || (byProduct.get(p.id)?.rating ?? 0) >= Number(rating)) &&
            (featured.includes(p.id) || terms.some(term => normalizedSearch(`${p.name} ${p.category} ${p.brand || ""} ${p.description || ""} ${p.presentation?.typeLabel ?? ""} ${p.presentation?.tags?.join(" ") ?? ""}`).includes(term))) &&
            catalogMatchesPrice(p, min, max) &&
            Object.entries(categoryAttributeFilters.product).every(([key, value]) => productFacetValue(p, key) === value) &&
            matchingCatalogVariant(p, { size, colour, inStock: inStockOnly, attributes: categoryAttributeFilters.variant }),
        )
        .sort((a, b) =>
          sort === "low"
            ? priceIncludingTax(a.price, a.taxRate, a.priceIncludesTax) - priceIncludingTax(b.price, b.taxRate, b.priceIncludesTax)
            : sort === "high"
              ? priceIncludingTax(b.price, b.taxRate, b.priceIncludesTax) - priceIncludingTax(a.price, a.taxRate, a.priceIncludesTax)
              : sort === "newest" ? (b.createdAt || "").localeCompare(a.createdAt || "")
                : sort === "best-selling" ? (byProduct.get(b.id)?.bestSelling ?? 0) - (byProduct.get(a.id)?.bestSelling ?? 0)
                  : sort === "popular" ? (byProduct.get(b.id)?.recentSales ?? 0) - (byProduct.get(a.id)?.recentSales ?? 0) : rank(a.id) - rank(b.id),
        );
    },
    [products, category, query, sort, min, max, inStockOnly, brand, size, colour, rating, byProduct, categoryAttributeFilters, searchRules],
  );
  useEffect(() => setPage(1), [category, query, sort, min, max, inStockOnly, brand, size, colour, rating, categoryAttributeFilters]);
  const pages = Math.max(1, Math.ceil(shown.length / productsPerPage));
  const currentPage = Math.min(page, pages);
  const visible = shown.slice((currentPage - 1) * productsPerPage, currentPage * productsPerPage);
  useEffect(() => {
    if (query.trim().length < 2) return;
    const timer = window.setTimeout(() => trackLocalSearch(shown.length > 0), 700);
    return () => window.clearTimeout(timer);
  }, [query, shown.length]);
  const recommendations = shown.length ? [] : products.filter(product => product.variants?.some(isVariantAvailable))
    .sort((a, b) => Number(b.category === category) - Number(a.category === category)).slice(0, 4);
  useCommerceImpression("view_item_list", analyticsItemsForProducts(visible), "Shop");
  const clearFilters = () => { setCategory("All"); setQuery(""); setMin(""); setMax(""); setInStockOnly(false); setBrand(""); setSize(""); setColour(""); setRating(""); categoryFacets.clear(); };
  const selectProduct = (product: (typeof products)[number]) => {
    const item = productAnalyticsItem(product);
    if (item) trackCommerceEvent("select_item", { items: [item], item_list_name: "Shop" });
  };
  const filterContent = (
    <>
      <div className="mobile-filter-head">
        <h2>Filters</h2>
        <button aria-label="Close filters" onClick={() => setFilters(false)}>
          <X />
        </button>
      </div>
      <h3>Categories</h3>
      {categories.map((x) => (
        <button
          className={x === category ? "active" : ""}
          aria-pressed={x === category}
          onClick={() => { if (x !== category) categoryFacets.clear(); setCategory(x); }}
          key={x}
        >
          {x}
          <span>
            {x === "All"
              ? products.length
              : products.filter((p) => p.category === x).length}
          </span>
        </button>
      ))}
      <hr />
      <h3>Availability</h3>
      <label>
        <input
          type="checkbox"
          checked={inStockOnly}
          onChange={(e) => setInStockOnly(e.target.checked)}
        />{" "}
        In stock only
      </label>
      <hr />
      <div className="catalog-facets">
        {facets.brands.length > 1 && <label>Brand<select value={brand} onChange={event => setBrand(event.target.value)}><option value="">All brands</option>{facets.brands.map(value => <option key={value}>{value}</option>)}</select></label>}
        {facets.sizes.length > 0 && <label>Size<select value={size} onChange={event => setSize(event.target.value)}><option value="">All sizes</option>{facets.sizes.map(value => <option key={value}>{value}</option>)}</select></label>}
        {facets.colours.length > 0 && <label>Colour<select value={colour} onChange={event => setColour(event.target.value)}><option value="">All colours</option>{facets.colours.map(value => <option key={value}>{value}</option>)}</select></label>}
        {categoryFacets.definitions.map(facet => <label key={facet.key}>{facet.name}<select value={categoryFacets.values[facet.key] || ""} onChange={event => categoryFacets.setValue(facet.key, event.target.value)}>
          <option value="">Any {facet.name.toLowerCase()}</option>{facet.values.map(value => <option key={value}>{value}</option>)}
        </select></label>)}
      </div>
      <hr />
      <h3>Price</h3>
      <div className="price-range">
        <input
          value={min}
          onChange={(e) => setMin(e.target.value)}
          type="number"
          min="0"
          aria-label="Minimum price in rupees"
          inputMode="numeric"
          placeholder="₹ Min"
        />
        <span>—</span>
        <input
          value={max}
          onChange={(e) => setMax(e.target.value)}
          type="number"
          min="0"
          aria-label="Maximum price in rupees"
          inputMode="numeric"
          placeholder="₹ Max"
        />
      </div>
      {signals.some(signal => signal.rating !== null) && <label>Customer rating<select value={rating} onChange={event => setRating(event.target.value)}>
        <option value="">Any rating</option><option value="4">4 stars and up</option><option value="3">3 stars and up</option>
      </select></label>}
      <button
        className="clear-filter"
        onClick={clearFilters}
      >
        Clear all filters
      </button>
    </>
  );
  return (
    <StorePage>
      <main className="shop-page">
        <CampaignSlot placement="SHOP_TOP" />
        <header className="shop-heading"><h1>Shop clothing</h1></header>
        <div className="catalog-tools">
          <label>
            <Search />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search clothing"
              placeholder="Search kurtas, sarees, dresses…"
            />
          </label>
          <button
            className="catalog-filter-toggle"
            aria-expanded={filters}
            aria-controls="mobile-product-filters"
            onClick={() => setFilters(true)}
          >
            <Filter /> Filters
          </button>
          <select aria-label="Sort products" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="featured">Featured</option>
            <option value="newest">Newest</option>
            <option value="popular">Popular · last 14 days</option>
            <option value="best-selling">Best-selling · last 90 days</option>
            <option value="low">Price: low to high</option>
            <option value="high">Price: high to low</option>
          </select>
        </div>
        <div className="mobile-category-chips" aria-label="Browse product categories">
          {categories.map((item) => (
            <button
              type="button"
              className={item === category ? "active" : ""}
              aria-pressed={item === category}
              onClick={() => setCategory(item)}
              key={item}
            >
              {item}
            </button>
          ))}
        </div>
        <div className="catalog-layout">
          <aside>{filterContent}</aside>
          <section>
            <div className="results-title" aria-live="polite">
              <span>{shown.length} products</span>
            </div>
            <ProductComparison products={compared} onRemove={removeCompared} onClear={() => setComparedIds([])} />
            {visible.length ? (
              <div className="catalog-grid">
                {visible.map((p) => (
                  <article
                    key={p.id}
                    className="catalog-card-clickable"
                  >
                    <Link
                      to="/product/$productId"
                      params={{ productId: productRouteKey(p) }}
                      onClick={() => selectProduct(p)}
                      className="catalog-art"
                      style={{ background: p.tone }}
                    >
                      {p.image ? (
                        <ProductCardImage product={p} />
                      ) : (
                        <span>{p.glyph}</span>
                      )}
                      {p.badge && <em>{p.badge}</em>}
                    </Link>
                    <Link
                      to="/product/$productId"
                      params={{ productId: productRouteKey(p) }}
                      onClick={() => selectProduct(p)}
                    >
                      <small>{p.category}</small>
                      <h2>{p.name}</h2>
                      <p>
                        {money(priceIncludingTax(p.price, p.taxRate, p.priceIncludesTax))}
                        {p.mrp > p.price && <s>{money(priceIncludingTax(p.mrp, p.taxRate, p.priceIncludesTax))}</s>}
                      </p>
                      <AdditionalDisplayPrice variantId={p.variants?.find(variant => variant.price === p.price)?.id} />
                    </Link>
                    <ProductQuickAddDialog product={p} onAdd={async (product, variantId) => {
                      const saved = await cart.add(product.id, variantId);
                      if (saved) notifyBagAdded(product.name);
                      return saved;
                    }}>
                      <button className="catalog-add-bag" type="button" disabled={!p.variants?.some(isVariantAvailable)} onClick={() => selectProduct(p)}>
                        <ShoppingBag /> {p.variants?.some(isVariantAvailable) ? "Add to bag" : "Sold out"}
                      </button>
                    </ProductQuickAddDialog>
                    <button className="catalog-compare-choice" type="button" aria-label={`Compare ${p.name}`} aria-pressed={comparedIds.includes(p.id)} disabled={compared.length >= comparisonLimit && !comparedIds.includes(p.id)} onClick={() => toggleCompared(p.id)}>
                      {comparedIds.includes(p.id) ? "Selected for comparison" : "Compare"}
                    </button>
                  </article>
                ))}
              </div>
            ) : (
              <div className="no-results">
                <Search />
                <h2>No products found</h2>
                <p>Try clearing filters or using a broader search.</p>
                <button
                  onClick={clearFilters}
                >
                  Clear filters
                </button>
                {recommendations.length > 0 && <div className="search-recommendations" aria-label="Available products">
                  <h3>Available products</h3>
                  <ul>{recommendations.map(product => <li key={product.id}><Link to="/product/$productId" params={{ productId: productRouteKey(product) }}>{product.name}</Link></li>)}</ul>
                </div>}
              </div>
            )}
            {pages > 1 && <nav className="catalog-pagination" aria-label="Product pages">
              <button type="button" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Previous</button>
              <span aria-live="polite">Page {currentPage} of {pages}</span>
              <button type="button" disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}>Next</button>
            </nav>}
          </section>
        </div>
        {filters && (
          <>
            <button
              className="filter-backdrop"
              aria-label="Close filters"
              onClick={() => setFilters(false)}
            />
            <aside
              id="mobile-product-filters"
              className="mobile-filters"
              role="dialog"
              aria-modal="true"
              aria-label="Product filters"
            >
              {filterContent}
            </aside>
          </>
        )}

      </main>
    </StorePage>
  );
}
