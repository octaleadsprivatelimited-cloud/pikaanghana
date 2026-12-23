import { productBag } from "./product-bag";
import { ProductBagStatus } from "./ProductBagStatus";
import { isVariantAvailable } from "@/lib/variant-availability";
import { productRouteKey } from "@/lib/product-url";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "@tanstack/react-router";
import {
  ChevronDown,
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
import { FashionFilters, hasFashionFacet, useFashionFilters } from "./FashionFilters";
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
    [rating, setRating] = useState(""),
    [inStockOnly, setInStockOnly] = useState(false),
    [filters, setFilters] = useState(false);
  const results = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const deferredQuery = useDeferredValue(query);
  const showResults = () => {
    setFilters(false);
    requestAnimationFrame(() => results.current?.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      block: "start",
    }));
  };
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
    dialog.current?.showModal();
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
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const product of products) map.set(product.category, (map.get(product.category) ?? 0) + 1);
    return map;
  }, [products]);
  const categoryMenu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (event: Event) => {
      const menu = categoryMenu.current;
      if (menu?.open && !menu.contains(event.target as Node)) menu.open = false;
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("focusin", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("focusin", close);
    };
  }, []);
  const ceiling = useMemo(() => {
    let highest = 0;
    for (const product of products) {
      for (const row of product.variants?.length ? product.variants : [product]) {
        highest = Math.max(highest, priceIncludingTax(row.price, product.taxRate, product.priceIncludesTax));
      }
    }
    return Math.max(100, Math.ceil(highest / 100) * 100);
  }, [products]);
  const low = Math.max(0, Math.min(ceiling, Number(min)));
  const high = Math.max(0, Math.min(ceiling, max ? Number(max) : ceiling));
  const categories = ["All", ...counts.keys()];
  const categoryFacets = useCategoryShopFacets(products, category);
  const categoryAttributeFilters = categoryFacets.filters;
  const target = normalizedSearch(deferredQuery);
  const searchIndex = useMemo(() => products.map(p => ({
    product: p,
    text: normalizedSearch([p.name, p.category, p.brand, p.description, p.presentation?.typeLabel,
      ...(p.presentation?.tags ?? []), ...Object.values(p.specifications ?? {})].join(" ")),
  })), [products]);
  const featured = useMemo(() => new Map(searchRules.featured.find(row => row.term === target)?.products.map((id, i) => [id, i])), [searchRules.featured, target]);
  const baseProducts = useMemo(() => {
    const terms = searchRules.synonyms.find(group => group.includes(target)) || [target];
    return searchIndex.filter(({ product: p, text }) =>
      (category === "All" || p.category === category) &&
      (!rating || (byProduct.get(p.id)?.rating ?? 0) >= Number(rating)) &&
      (!target || featured.has(p.id) || terms.some(term => text.includes(term))) &&
      Object.entries(categoryAttributeFilters.product).every(([key, value]) => productFacetValue(p, key) === value)
    ).map(row => row.product);
  }, [searchIndex, category, rating, target, byProduct, categoryAttributeFilters, featured, searchRules.synonyms]);
  const fashion = useFashionFilters(baseProducts, { min, max, inStock: inStockOnly, attributes: categoryAttributeFilters.variant });
  const shown = useMemo(() => {
    const rank = (id: string) => featured.get(id) ?? featured.size;
    const discount = (p: typeof products[number]) => p.mrp > p.price ? 1 - p.price / p.mrp : 0;
    return [...fashion.products]
        .sort((a, b) =>
          sort === "discount" ? discount(b) - discount(a)
            : sort === "rating" ? (byProduct.get(b.id)?.rating ?? 0) - (byProduct.get(a.id)?.rating ?? 0)
            : sort === "low"
            ? priceIncludingTax(a.price, a.taxRate, a.priceIncludesTax) - priceIncludingTax(b.price, b.taxRate, b.priceIncludesTax)
            : sort === "high"
              ? priceIncludingTax(b.price, b.taxRate, b.priceIncludesTax) - priceIncludingTax(a.price, a.taxRate, a.priceIncludesTax)
              : sort === "newest" ? (b.createdAt || "").localeCompare(a.createdAt || "")
                : sort === "best-selling" ? (byProduct.get(b.id)?.bestSelling ?? 0) - (byProduct.get(a.id)?.bestSelling ?? 0)
                  : sort === "popular" ? (byProduct.get(b.id)?.recentSales ?? 0) - (byProduct.get(a.id)?.recentSales ?? 0) : rank(a.id) - rank(b.id),
        );
    },
    [fashion.products, sort, byProduct, featured],
  );
  useEffect(() => setPage(1), [category, query, sort, min, max, inStockOnly, fashion.selection, rating, categoryAttributeFilters]);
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
  const clearFilters = () => { setCategory("All"); setQuery(""); setMin(""); setMax(""); setInStockOnly(false); fashion.clear(); setRating(""); categoryFacets.clear(); };
  const chips = [
    ...fashion.chips,
    ...(category !== "All" ? [{ key: "category", label: category, remove: () => { setCategory("All"); categoryFacets.clear(); } }] : []),
    ...(inStockOnly ? [{ key: "stock", label: "In stock", remove: () => setInStockOnly(false) }] : []),
    ...(rating ? [{ key: "rating", label: rating + "★ & up", remove: () => setRating("") }] : []),
    ...(min || max ? [{ key: "price", label: min && max ? `₹${min} – ₹${max}` : min ? `From ₹${min}` : `Up to ₹${max}`, remove: () => { setMin(""); setMax(""); } }] : []),
    ...categoryFacets.definitions.flatMap(({key}) => categoryFacets.values[key] ? [{ key, label: categoryFacets.values[key], remove: () => categoryFacets.setValue(key, "") }] : []),
  ];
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
      {categoryFacets.definitions.some(facet => !hasFashionFacet(facet.name)) && <><div className="catalog-facets">
        {categoryFacets.definitions.filter(facet => !hasFashionFacet(facet.name)).map(facet => <label key={facet.key}>{facet.name}<select value={categoryFacets.values[facet.key] || ""} onChange={event => categoryFacets.setValue(facet.key, event.target.value)}>
          <option value="">Any {facet.name.toLowerCase()}</option>{facet.values.map(value => <option key={value}>{value}</option>)}
        </select></label>)}
      </div>
      <hr /></>}
      <h3>Price</h3>
      <div className="price-slider" role="group" aria-label="Price range">
        <div className="price-track"><span style={{left: low / ceiling * 100 + "%", right: 100 - high / ceiling * 100 + "%"}} /></div>
        <input type="range" min={0} max={ceiling} value={low} aria-label="Minimum price slider" aria-valuetext={money(low)}
          style={{zIndex: low > ceiling * .94 ? 2 : 1}}
          onChange={event => setMin(String(Math.min(high, Number(event.target.value)) || ""))} />
        <input type="range" min={0} max={ceiling} value={high} aria-label="Maximum price slider" aria-valuetext={money(high)}
          onChange={event => { const next = Math.max(low, Number(event.target.value)); setMax(next === ceiling ? "" : String(next)); }} />
      </div>
      <div className="price-range">
        <input
          value={min}
          onChange={(e) => setMin(e.target.value)}
          type="number"
          min="0"
          aria-label="Minimum price in rupees"
          inputMode="numeric"
          placeholder="₹ 0"
        />
        <span>—</span>
        <input
          value={max}
          onChange={(e) => setMax(e.target.value)}
          type="number"
          min="0"
          aria-label="Maximum price in rupees"
          inputMode="numeric"
          placeholder={`₹ ${ceiling}`}
        />
      </div>
      {min && max && Number(min) > Number(max) && <small role="alert">Maximum must be at least the minimum.</small>}
      <FashionFilters model={fashion} />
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
        <h1 className="sr-only">Shop</h1>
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
          <details ref={categoryMenu} className="shop-category" onKeyDown={event => {
            if (event.key === "Escape") {
              event.currentTarget.open = false;
              event.currentTarget.querySelector("summary")?.focus();
            }
          }}>
            <summary><span>{category === "All" ? "All categories" : category}</span><ChevronDown aria-hidden="true" /></summary>
            <div className="shop-category-list">
              {categories.map(item => <button type="button" key={item} aria-pressed={item === category}
                onClick={() => {
                  if (category !== item) categoryFacets.clear();
                  setCategory(item);
                  if (categoryMenu.current) {
                    categoryMenu.current.open = false;
                    categoryMenu.current.querySelector("summary")?.focus();
                  }
                }}>
                <span>{item === "All" ? "All categories" : item}</span><small>{item === "All" ? products.length : counts.get(item)}</small>
              </button>)}
            </div>
          </details>
          <button
            className="catalog-filter-toggle"
            aria-expanded={filters}
            aria-controls="mobile-product-filters"
            onClick={() => setFilters(true)}
          >
            <Filter /> Filters{chips.length ? ` (${chips.length})` : ""}
          </button>
          <select aria-label="Sort products" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="featured">Featured</option>
            <option value="discount">Biggest discount</option>
            {signals.some(row => row.rating != null) && <option value="rating">Highest rated</option>}
            <option value="newest">Newest</option>
            <option value="popular">Popular · last 14 days</option>
            <option value="best-selling">Best-selling · last 90 days</option>
            <option value="low">Price: low to high</option>
            <option value="high">Price: high to low</option>
          </select>
        </div>
        <div className="catalog-layout">
          <aside>{filterContent}</aside>
          <section>
            <div ref={results} className="shop-result-anchor" />
            {chips.length > 0 && <div className="shop-chips" aria-label="Active filters">
              {chips.map(chip => <button key={chip.key} onClick={chip.remove} aria-label={`Remove ${chip.label}`}>{chip.label}<X size={14} /></button>)}
              <button onClick={clearFilters}>Clear all</button>
            </div>}
            <div className="results-title" aria-live="polite">
              <span>{shown.length} {shown.length === 1 ? "product" : "products"}</span>
            </div>
            <ProductComparison products={compared} onRemove={removeCompared} onClear={() => setComparedIds([])} />
            {visible.length ? (
              <div className="catalog-grid">
                {visible.map((p) => {
                  const bag = productBag(p, cart.items);
                  return <article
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
                    <ProductBagStatus product={p} bag={bag} />
                    <ProductQuickAddDialog bag={bag} product={p} onAdd={async (product, variantId) => {
                      const saved = await cart.add(product.id, variantId);
                      if (saved) notifyBagAdded(product.name);
                      return saved;
                    }}>
                      <button className="catalog-add-bag purchase-cta" type="button" disabled={bag.atLimit || !p.variants?.some(isVariantAvailable)} onClick={() => selectProduct(p)}>
                        <ShoppingBag /> {bag.atLimit ? "Limit reached" : p.variants?.some(isVariantAvailable) ? "Add to bag" : "Sold out"}
                      </button>
                    </ProductQuickAddDialog>
                    <button className="catalog-compare-choice" type="button" aria-label={`Compare ${p.name}`} aria-pressed={comparedIds.includes(p.id)} disabled={compared.length >= comparisonLimit && !comparedIds.includes(p.id)} onClick={() => toggleCompared(p.id)}>
                      {comparedIds.includes(p.id) ? "Selected for comparison" : "Compare"}
                    </button>
                  </article>;
                })}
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
              <button type="button" disabled={currentPage === 1} onClick={() => { setPage(currentPage - 1); showResults(); }}>Previous</button>
              <span aria-live="polite">Page {currentPage} of {pages}</span>
              <button type="button" disabled={currentPage === pages} onClick={() => { setPage(currentPage + 1); showResults(); }}>Next</button>
            </nav>}
          </section>
        </div>
        {filters && (
          <dialog ref={dialog} id="mobile-product-filters" className="mobile-filters"
            aria-label="Product filters" onCancel={() => setFilters(false)}
            onClick={event => { if (event.clientY < event.currentTarget.getBoundingClientRect().top && event.target === event.currentTarget) setFilters(false); }}>
            {filterContent}
            <footer className="shop-filter-footer">
              <button onClick={clearFilters}>Reset</button>
              <button onClick={showResults}>Show {shown.length} {shown.length === 1 ? "item" : "items"}</button>
            </footer>
          </dialog>
        )}

      </main>
    </StorePage>
  );
}
