import { isVariantAvailable } from "@/lib/variant-availability";
import { createElement, useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { commerceApi } from "@/lib/commerce-api";
import { productPath } from "@/lib/product-url";
import { money, type Product } from "@/data/commerce";
import type { PublicProductSignal } from "../../../commerce-api/src/public-product-signals-contract";
import type { PublishedCollection } from "../../../commerce-api/src/managed-collection-contract";
import { parseThemeHtml, type ThemeHtmlNode, type ThemeBlock, type ThemeReview, type ThemeSlide, type StoreTheme } from "../../../commerce-api/src/store-theme-contract";
import { ManagedCollectionTiles } from "./ManagedCollectionTiles";
import { NewsletterSignup } from "./NewsletterSignup";

export function StoreThemeHeroImage({ slide, defaultImage, defaultAlt }: { slide?: ThemeSlide; defaultImage: string; defaultAlt: string }) {
  return <picture>
    <source media="(max-width: 800px)" srcSet={slide?.mobileImage || slide?.image || defaultImage} />
    <img src={slide?.image || defaultImage} alt={slide?.alt || defaultAlt} fetchPriority="high" />
  </picture>;
}

export function StoreThemeSlideControls({ slides, active, onSelect }: { slides: ThemeSlide[]; active: number; onSelect: (index: number) => void }) {
  if (slides.length < 2) return null;
  const move = (step: number) => onSelect((active + step + slides.length) % slides.length);
  return <div className="theme-slider-controls" aria-label="Featured slides">
    <button type="button" aria-label="Previous slide" onClick={() => move(-1)}><ArrowLeft aria-hidden="true" /></button>
    <span aria-live="polite">{active + 1} / {slides.length}</span>
    <button type="button" aria-label="Next slide" onClick={() => move(1)}><ArrowRight aria-hidden="true" /></button>
  </div>;
}

function HtmlNodes({ nodes }: { nodes: ThemeHtmlNode[] }) {
  return <>{nodes.map((node, index) => typeof node === "string" ? node
    : createElement(node.tag, { key: index }, node.children.length ? <HtmlNodes nodes={node.children} /> : undefined))}</>;
}

function sortedProducts(block: ThemeBlock, products: Product[], signals: Record<string, PublicProductSignal>) {
  if (block.kind === "featured") return block.selections.flatMap(id => products.find(product => product.id === id || product.slug === id) ?? []);
  const inStock = products.filter(product => product.variants?.some(isVariantAvailable));
  if (block.kind === "arrivals") return inStock.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || "")).slice(0, 8);
  const field = block.kind === "trending" ? "recentSales" : "bestSelling";
  return inStock.filter(product => (signals[product.id]?.[field] || 0) > 0)
    .sort((a, b) => (signals[b.id]?.[field] || 0) - (signals[a.id]?.[field] || 0) || a.name.localeCompare(b.name)).slice(0, 8);
}

const paragraphs = (value: string) => value.split(/\n\s*\n/).filter(Boolean).map((paragraph, index) => <p key={index}>{paragraph}</p>);

function FormattedSection({ value }: { value: string }) {
  return <>{value.split(/\n\s*\n/).filter(Boolean).map((paragraph, index) => <p key={index}>
    {paragraph.split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*)/).map((part, partIndex) => {
      if (part.startsWith("**") && part.endsWith("**") && part.length > 4) return <strong key={partIndex}>{part.slice(2, -2)}</strong>;
      if (part.startsWith("*") && part.endsWith("*") && part.length > 2) return <em key={partIndex}>{part.slice(1, -1)}</em>;
      return part;
    })}
  </p>)}</>;
}

function ThemeProducts({ products, renderProduct }: { products: Product[]; renderProduct?: (product: Product) => ReactNode }) {
  return <div className="home-product-grid theme-products">{products.map(product => renderProduct?.(product) ??
    <article key={product.id} className="theme-preview-product"><a href={productPath(product)}>
      {product.image && <img src={product.image} alt={product.imageAlt || product.name} loading="lazy" />}
      <strong>{product.name}</strong><span>{money(product.price)}</span>
    </a></article>)}</div>;
}

export function StoreThemeHomeSections({ theme, products, collections, renderProduct, preview = false }: {
  theme: StoreTheme;
  products: Product[];
  collections: PublishedCollection[];
  renderProduct?: (product: Product) => ReactNode;
  preview?: boolean;
}) {
  const [signals, setSignals] = useState<Record<string, PublicProductSignal>>({});
  const [reviews, setReviews] = useState<ThemeReview[]>([]);
  const needSales = theme.sections.some(block => ["trending", "best-sellers"].includes(block.kind));
  const needReviews = theme.sections.some(block => block.kind === "reviews");
  useEffect(() => {
    if (!needSales && !needReviews) return;
    const controller = new AbortController();
    if (needSales) void commerceApi<PublicProductSignal[]>("/api/v1/catalog/signals", { signal: controller.signal })
      .then(rows => !controller.signal.aborted && setSignals(Object.fromEntries(rows.map(row => [row.productId, row])))).catch(() => {});
    if (needReviews) void commerceApi<ThemeReview[]>("/api/v1/storefront/theme/reviews", { signal: controller.signal })
      .then(rows => !controller.signal.aborted && setReviews(rows)).catch(() => {});
    return () => controller.abort();
  }, [needSales, needReviews]);
  const brands = [...new Set(products.map(product => product.brand).filter((brand): brand is string => Boolean(brand)))].sort();

  return <>{theme.sections.map(block => {
    let body: ReactNode;
    switch (block.kind) {
      case "featured":
      case "arrivals":
      case "best-sellers":
      case "trending": {
        const selected = sortedProducts(block, products, signals);
        if (selected.length === 0 && !preview) return null;
        body = selected.length ? <ThemeProducts products={selected} renderProduct={renderProduct} /> : <p>No eligible products yet.</p>;
        break;
      }
      case "collections": {
        const selected = block.selections.length
          ? block.selections.flatMap(slug => collections.find(collection => collection.slug === slug) ?? [])
          : collections.filter(collection => collection.featured).slice(0, 6);
        if (!selected.length && !preview) return null;
        body = selected.length ? <ManagedCollectionTiles collections={selected} /> : <p>No matching published collections yet.</p>;
        break;
      }
      case "testimonials":
        body = <figure><blockquote>{paragraphs(block.body)}</blockquote>{block.caption && <figcaption>{block.caption}</figcaption>}</figure>;
        break;
      case "reviews":
        if (!reviews.length && !preview) return null;
        body = reviews.length ? <div className="theme-review-grid">{reviews.map(review => <article key={review.id}>
          <h3>{review.title || review.productName}</h3>
          <p aria-label={`${review.rating} of 5 stars`}>{"★".repeat(review.rating)}{"☆".repeat(5 - review.rating)}</p>
          <p>{review.body}</p><a href={productPath({ id: review.productId, slug: review.productSlug })}>{review.productName}</a>
        </article>)}</div> : <p>Approved reviews appear after publication when available.</p>;
        break;
      case "video":
        body = <figure><video src={block.media} controls playsInline preload="none" aria-label={block.heading} /><figcaption>{paragraphs(block.body)}</figcaption></figure>;
        break;
      case "html": {
        const nodes = parseThemeHtml(block.body);
        body = nodes ? <HtmlNodes nodes={nodes} /> : preview ? <p>Enter balanced, attribute-free HTML before saving.</p> : null;
        break;
      }
      case "brands": {
        const selected = block.selections.length ? brands.filter(brand => block.selections.includes(brand)) : brands.slice(0, 12);
        body = <>{paragraphs(block.body)}{selected.length > 0 && <div className="theme-brand-list">{selected.map(brand =>
          <a href={`/shop?q=${encodeURIComponent(brand)}`} key={brand}>{brand}</a>)}</div>}</>;
        break;
      }
      case "rich-text":
        body = <FormattedSection value={block.body} />;
        break;
      case "newsletter":
        body = <>{paragraphs(block.body)}{preview ? <p>Newsletter signup form</p> : <NewsletterSignup />}</>;
        break;
      default:
        body = paragraphs(block.body);
    }

    return <section key={block.id} id={`theme-${block.id}`} className={`section store-theme-block theme-block-${block.kind}`} data-reveal={preview ? undefined : ""}>
      <h2>{block.heading}</h2>
      {block.kind !== "video" && block.media && <img className="theme-section-image" src={block.media} loading="lazy" alt={block.caption} />}
      {body}
      {block.link?.href && <a className="btn outline" href={block.link.href}>{block.link.label}<ArrowRight aria-hidden="true" /></a>}
    </section>;
  })}</>;
}
