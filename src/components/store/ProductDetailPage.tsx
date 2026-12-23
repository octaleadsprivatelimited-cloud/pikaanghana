import { galleryForOptions, selectedColour } from "@/lib/product-gallery";
import { ColourDot } from "@/lib/colour-swatches";
import { productPath, productRouteKey } from "@/lib/product-url";
import { ProductAlertControls } from "./ProductAlertControls";
import { ProductRetailBackorder, useProductRetailBackorderOptions } from "./ProductRetailBackorder";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { productAnalyticsItem } from "@/lib/commerce-analytics";
import { useCommerceImpression } from "@/lib/commerce-analytics-hooks";
import { priceIncludingTax } from "@/lib/catalog-price";
import {
  Check,
  ChevronRight,
  Heart,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Truck,
} from "lucide-react";
import { money, products as fallbackProducts, type Product } from "@/data/commerce";
import { useCommerceWishlist } from "@/lib/commerce-wishlist";
import { useCommerceCart } from "@/lib/commerce-cart";
import { storefrontPreview } from "@/lib/storefront-preview";
import { productBag } from "./product-bag";
import { ProductBagStatus } from "./ProductBagStatus";
import { isVariantAvailable } from "@/lib/variant-availability";
import { useStoreProducts } from "@/lib/store-products";
import { useStorefrontTranslation } from "@/lib/storefront-language";
import { useStorefrontConfig } from "@/lib/storefront-config";
import { deliveryAnnouncement, deliveryEstimate, hasManualDeliveryZones } from "@/lib/delivery-policy";
import { StorePage } from "./StoreHeader";
import { toast } from "sonner";
import { notifyBagAdded } from "@/lib/store-notifications";
import { Route } from "@/routes/product.$productId";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { ProductImageZoom } from "./ProductImageZoom";
import { RecentlyViewedProducts } from "./RecentlyViewedProducts";
import { ProductCustomData } from "./ProductCustomData";
import { ProductDescription } from "./ProductDescription";
import { ProductRelationships } from "./ProductRelationships";
import { ProductReviews } from "./ProductReviews";
import { ProductShare } from "./ProductShare";
import { ProductQuestions } from "./ProductQuestions";
import { ProductDeliveryEstimate } from "./ProductDeliveryEstimate";
import { ProductModelViewer } from "./ProductModelViewer";
import { AdditionalDisplayPrice } from "./DisplayPrices";
import "./product-discovery.css";
function initialProductOptions(product: Product | undefined, requestedVariantId?: string) {
  const variants = product?.variants || [];
  const requested = variants.find((variant) => variant.id === requestedVariantId);
  const requiresChoice = variants.length > 1 || (product?.options || []).some((option) => option.values.length > 1);
  return requested?.options || (!requiresChoice ? (variants.find(isVariantAvailable) || variants[0])?.options : undefined) || {};
}

export function ProductDetailPage() {
  const { productId } = Route.useParams();
  const requestedVariantId = Route.useSearch().variant;
  const navigate = useNavigate();
  const loadedProduct = Route.useLoaderData();
  const initialProducts = useMemo(() => loadedProduct ? [loadedProduct] : undefined, [loadedProduct]);
  const products = useStoreProducts(initialProducts);
  const storefront = useStorefrontConfig();
  const legacyProduct = fallbackProducts.find((item) => item.id === productId);
  const catalogProduct =
    products.find((item) => item.id === productId || item.slug === productId || item.id === loadedProduct?.id) || loadedProduct ||
    (legacyProduct
      ? products.find(
          (item) =>
            item.name.toLowerCase() === legacyProduct.name.toLowerCase() &&
            item.category.toLowerCase() === legacyProduct.category.toLowerCase(),
        )
      : undefined);
  const product = catalogProduct && loadedProduct?.id === catalogProduct.id
    ? { ...catalogProduct, presentation: { ...catalogProduct.presentation, relationships: loadedProduct.presentation?.relationships } }
    : catalogProduct;
  const translation = useStorefrontTranslation("PRODUCT", product?.id);
  const backorderOptionIds = useProductRetailBackorderOptions(storefrontPreview ? undefined : product?.id);
  const [requestedQty, setQty] = useState(1);
  const [selection, setSelection] = useState(() => ({ productId: product?.id, requestedVariantId, options: initialProductOptions(product, requestedVariantId) }));
  // Route changes must render the requested option immediately, including SSR.
  const selected = selection.productId === product?.id && selection.requestedVariantId === requestedVariantId
    ? selection.options
    : initialProductOptions(product, requestedVariantId);
  const cart = useCommerceCart();
  const wishlist = useCommerceWishlist();
  const [gallerySelection, setGallerySelection] = useState({ key: "", url: "" });
  const [wishlistBusy, setWishlistBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  useEffect(() => { setQty(1); }, [product?.id, requestedVariantId]);
  const selectedVariant = product?.variants?.find(
    (variant) =>
      Object.keys(variant.options).length === Object.keys(selected).length &&
      Object.entries(selected).every(
        ([name, value]) => variant.options[name] === value,
      ),
  );
  const viewedItem = product && productAnalyticsItem(product, selectedVariant);
  useCommerceImpression("view_item", viewedItem ? [viewedItem] : []);
  if (!product)
    return (
      <StorePage>
        <main className="product-page module-empty">
          <ShoppingBag />
          <h2>Loading product details…</h2>
        </main>
      </StorePage>
    );
  const requiresVariantSelection =
    (product.variants?.length || 0) > 1 ||
    (product.options || []).some((option) => option.values.length > 1);
  const selectableOptions = requiresVariantSelection
    ? product.options || []
    : [];
  const bag = productBag(product, cart.items);
  const remaining = selectedVariant ? bag.remaining(selectedVariant) : 0;
  const qty = Math.min(requestedQty, Math.max(1, remaining));
  const reachedLimit = bag.atLimit || Boolean(selectedVariant && isVariantAvailable(selectedVariant) && !remaining);
  const basePrice = selectedVariant?.price ?? product.price;
  const baseMrp = selectedVariant?.mrp ?? product.mrp;
  const price = priceIncludingTax(basePrice, product.taxRate, product.priceIncludesTax);
  const mrp = priceIncludingTax(baseMrp, product.taxRate, product.priceIncludesTax);
  const hasAvailableVariant = Boolean(product.variants?.some(isVariantAvailable));
  const displayedInStock = selectedVariant ? isVariantAvailable(selectedVariant) : hasAvailableVariant;
  const missingOptions = selectableOptions
    .map((option) => option.name)
    .filter((name) => !selected[name]);
  const selectionPending = requiresVariantSelection && !selectedVariant;
  const selectionPrompt = missingOptions.length
    ? `Select ${missingOptions.join(" and ")}`
    : "Select a variant";
  const chooseOption = (name: string, value: string) => {
    const next = { ...selected, [name]: value };
    setGallerySelection({ key: "", url: "" });
    setSelection({ productId: product.id, requestedVariantId, options: next });
    setQty(1);
    const variant = product.variants?.find((candidate) => Object.keys(candidate.options).length === Object.keys(next).length && Object.entries(next).every(([key, selectedValue]) => candidate.options[key] === selectedValue));
    if (variant) void navigate({ to: "/product/$productId", params: { productId: productRouteKey(product) }, search: { variant: variant.id }, replace: true, resetScroll: false });
  };
  const optionAvailable = (name: string, value: string) =>
    product.variants?.some(
      (variant) =>
        (isVariantAvailable(variant) || backorderOptionIds.includes(variant.id)) &&
        variant.options[name] === value &&
        Object.entries(selected).every(
          ([selectedName, selectedValue]) =>
            selectedName === name ||
            variant.options[selectedName] === selectedValue,
        ),
    );
  const primaryImage = selectedVariant?.image || product.image;
  const primaryAlt = selectedVariant?.imageAlt || product.imageAlt || product.name;
  const typedMedia = galleryForOptions(product.media ?? [], selected, selectedVariant?.id);
  const galleryImages = (product.media?.length ? typedMedia ?? [] : [
    ...(primaryImage ? [{ url: primaryImage, alt: primaryAlt, type: "IMAGE" as const }] : []),
    ...(product.images || []).map(item => ({ ...item, type: "IMAGE" as const })),
  ]).filter((image, index, images) => images.findIndex((item) => item.url === image.url) === index);
  const galleryKey = JSON.stringify([product.id, selectedColour(selected), selectedVariant?.id]);
  const defaultAsset = galleryImages.find(item => item.type === "IMAGE") ?? galleryImages[0];
  const activeImage = gallerySelection.key === galleryKey
    ? galleryImages.find((image) => image.url === gallerySelection.url) || defaultAsset
    : defaultAsset;
  const toggleWishlist = async () => {
    setWishlistBusy(true);
    try {
      const result = await wishlist.toggle(product.id);
      toast.success(result.saved ? (result.synced ? "Saved to your wishlist" : storefrontPreview ? "Saved on this device" : "Saved on this device · sign in to sync") : "Removed from wishlist");
    } catch {
      toast.error("Wishlist could not be updated. Please try again.");
    } finally {
      setWishlistBusy(false);
    }
  };
  const add = async () => {
    if (adding || cart.pending || reachedLimit) return false;
    if (!selectedVariant || !isVariantAvailable(selectedVariant)) {
      toast.error(selectionPrompt);
      return false;
    }
    setAdding(true);
    try {
      const saved = await cart.add(product.id, selectedVariant.id, qty);
      if (saved) notifyBagAdded(product.name);
      return saved;
    } finally { setAdding(false); }
  };
  return (
    <Dialog><StorePage>
      <main className="product-page product-page-refined">
        <div className="breadcrumbs">
          <a href="/">Home</a>
          <ChevronRight />
          <a href="/shop">Shop</a>
          <ChevronRight />
          <span lang={translation.lang}>{translation.copy?.title || product.name}</span>
        </div>
        <section className={`product-detail${product.presentation?.template === "gallery" ? " product-detail-gallery-layout" : ""}`}>
          <div className="product-gallery" aria-label="Product media">
            {!activeImage ? <div className="detail-art main">{product.glyph}</div> : activeImage.type === "VIDEO" ?
              <video key={`${galleryKey}:${activeImage.url}`} className="detail-product-video" src={activeImage.url} controls playsInline preload="none" aria-label={activeImage.alt} /> : activeImage.type === "MODEL" ?
                <ProductModelViewer key={`${galleryKey}:${activeImage.url}`} url={activeImage.url} name={activeImage.alt} /> :
                <ProductImageZoom key={`${galleryKey}:${activeImage.url}`} src={activeImage.url} alt={activeImage.alt} />}
            {galleryImages.length > 1 && <div className="product-thumbnails" aria-label="Choose product media">
              {galleryImages.map((image, index) => <button
                type="button"
                key={image.url}
                aria-label={`View product ${image.type === "IMAGE" ? "photo" : image.type === "VIDEO" ? "video" : "3D model"} ${index + 1}`}
                aria-pressed={activeImage?.url === image.url}
                onClick={() => setGallerySelection({ key: galleryKey, url: image.url })}
              >
                {image.type === "IMAGE" ? <img src={image.url} alt={image.alt} loading="lazy" /> : <span>{image.type === "VIDEO" ? "Video" : "3D"}</span>}
              </button>)}
            </div>}
          </div>
          <div className="buy-panel">
            <p className="eyebrow">{product.presentation?.typeLabel || product.category}</p>
            <h1 lang={translation.lang}>{translation.copy?.title || product.name}</h1>
            <div className="detail-price">
              {money(price)} {baseMrp > basePrice && <s>{money(mrp)}</s>}
              <AdditionalDisplayPrice variantId={selectedVariant?.id || (!requiresVariantSelection ? product.variants?.[0]?.id : undefined)} />
              {baseMrp > basePrice && mrp > price && (
                <span>{Math.round((1 - price / mrp) * 100)}% off</span>
              )}
            </div>
            <p className="tax-note">Inclusive of all taxes</p>
            <ProductShare path={`${productPath(product)}${selectedVariant ? `?variant=${encodeURIComponent(selectedVariant.id)}` : ""}`} title={translation.copy?.title || product.name} />
            <p className={`product-availability${displayedInStock ? " available" : ""}`}>
              <span aria-hidden="true" />{selectedVariant?.inventoryTracked === false ? "Available to order" : displayedInStock ? "In stock" : "Currently sold out"}
            </p>
            <div lang={translation.lang}><ProductDescription value={translation.copy?.description || product.description || "Explore thoughtful silhouettes for everyday dressing."} formatted={!translation.copy && product.presentation?.descriptionFormat === "formatted"} /></div>
            {selectableOptions.map((opt) => (
              <div className="option-picker" key={opt.name}>
                <div>
                  <b>Select {opt.name}</b>
                  {opt.name.toLowerCase() === "size" && <DialogTrigger asChild><button type="button">Size guide</button></DialogTrigger>}
                </div>
                <div>
                  {opt.values.map((v) => (
                    <button
                      onClick={() => chooseOption(opt.name, v)}
                      className={selected[opt.name] === v ? "active" : ""}
                      aria-pressed={selected[opt.name] === v}
                      disabled={adding || !optionAvailable(opt.name, v)}
                      key={v}
                    >
                      <ColourDot product={product} name={opt.name} value={v} />{v}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            {selectableOptions.length === 0 && selectedVariant && Object.keys(selectedVariant.options).length > 0 && <div className="product-pack-details">
              {Object.entries(selectedVariant.options).map(([name, value]) => <p key={name}><span>{name}</span><strong><ColourDot product={product} name={name} value={value} />{value}</strong></p>)}
            </div>}
            <ProductBagStatus product={product} bag={bag} showLimits />
            <p className="quantity-label">Quantity</p>
            <div className="buy-actions">
              <div className="quantity">
                <button aria-label="Decrease quantity" disabled={qty <= 1} onClick={() => setQty(Math.max(1, qty - 1))}>
                  <Minus />
                </button>
                <span>{qty}</span>
                <button
                  aria-label="Increase quantity"
                  onClick={() =>
                    setQty(
                      Math.min(remaining, qty + 1),
                    )
                  }
                  disabled={!selectedVariant || qty >= remaining}
                >
                  <Plus />
                </button>
              </div>
              <button
                className="add-bag purchase-cta"
                onClick={add}
                disabled={adding || cart.pending || reachedLimit || !selectedVariant || !isVariantAvailable(selectedVariant)}
              >
                <ShoppingBag />
                {adding ? "Adding…" : !displayedInStock ? "Sold out" : reachedLimit ? "Limit reached" : selectionPending ? selectionPrompt : "Add to bag"}
              </button>
              <button className="save" aria-label={wishlist.saved.includes(product.id) ? "Remove from wishlist" : "Save to wishlist"} aria-pressed={wishlist.saved.includes(product.id)} disabled={wishlistBusy} onClick={() => void toggleWishlist()}>
                <Heart fill={wishlist.saved.includes(product.id) ? "currentColor" : "none"} />
              </button>
            </div>
            <a
              className="buy-now purchase-cta"
              href="/checkout"
              aria-disabled={adding || cart.pending || !storefrontPreview && (reachedLimit || !selectedVariant || !isVariantAvailable(selectedVariant))}
              onClick={(event) => {
                if (event.currentTarget.getAttribute("aria-disabled") === "true") {
                  event.preventDefault();
                  return;
                }
                if (storefrontPreview) return;
                event.preventDefault();
                void add().then(saved => { if (saved) void navigate({ to: "/checkout" }); });
              }}
            >
              {storefrontPreview ? "Ordering opens soon" : !displayedInStock ? "Sold out" : reachedLimit ? "Limit reached" : selectionPending ? `${selectionPrompt} to buy` : "Buy it now"}
            </a>
            <div className="delivery-box">
              <div>
                <Truck />
                <span>
                  <b>Delivery</b>
                  <small>{deliveryAnnouncement(storefront)}{!hasManualDeliveryZones(storefront) && ` · Estimated ${deliveryEstimate(storefront)}`}</small>
                </span>
              </div>
              <div>
                <ShieldCheck />
                <span>
                  <b>{storefrontPreview ? "Website preview" : "Secure checkout"}</b>
                  <small>{storefrontPreview ? "Sample styles. Ordering opens at launch." : "Encrypted payments and verified providers"}</small>
                </span>
              </div>
              <div>
                <Check />
                <span>
                  <b>Find your fit</b>
                  <small>Choose your size and colour before adding to your bag</small>
                </span>
              </div>
            </div>
            {!storefrontPreview && <ProductDeliveryEstimate productId={product.id} variantId={selectedVariant?.id} quantity={qty} selectionRequired={selectionPending} />}
            {!storefrontPreview && selectedVariant && <ProductAlertControls key={selectedVariant.id} variantId={selectedVariant.id} available={isVariantAvailable(selectedVariant)} currentPrice={priceIncludingTax(selectedVariant.price, product.taxRate, product.priceIncludesTax)} />}
            {!storefrontPreview && selectedVariant && !isVariantAvailable(selectedVariant) && <ProductRetailBackorder key={selectedVariant.id} variantId={selectedVariant.id} />}
            <section className="product-details-accordion" aria-label="Product information">
              <details open>
                <summary>Product details<Plus aria-hidden="true" /></summary>
            <dl>
              {Object.entries(product.specifications || {}).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
              {(product.presentation?.metafields ?? []).map(field => <div key={field.key}><dt>{field.label}</dt><dd>{field.type === "url" ? <a href={field.value} rel="noreferrer" target="_blank">View {field.label}</a> : field.type === "boolean" ? (field.value === "true" ? "Yes" : "No") : field.value}</dd></div>)}
              {product.brand ? <div><dt>Brand</dt><dd>{product.brand}</dd></div> : null}
              {selectedVariant?.sku && <div>
                <dt>SKU</dt>
                <dd>{selectedVariant.sku}</dd>
              </div>}
            </dl>
              </details>
              <details>
                <summary>Delivery & returns<Plus aria-hidden="true" /></summary>
                <p>Delivery availability and charges are shown at checkout. For order concerns and the applicable return terms, see our <a href="/shipping-returns">delivery and refund policy</a>.</p>
                <p>Displayed prices include applicable GST{product.taxRate === undefined ? "." : ` at ${product.taxRate}%.`}</p>
                {storefront.returnRequestWindowDays > 0 && <p>Eligible online returns can be requested within {storefront.returnRequestWindowDays} days of delivery.</p>}
                {product.presentation?.warranty && <p className="product-warranty">Warranty: {product.presentation.warranty}</p>}
                <a className="product-help-link" href="/contact">Need help? Contact us <ChevronRight size={14} /></a>
              </details>
            </section>
          </div>
        </section>
        {product.slug && !storefrontPreview && <ProductCustomData key={product.slug} slug={product.slug} />}
        {!storefrontPreview && <ProductReviews key={`reviews:${product.id}`} id={product.id} />}
        {!storefrontPreview && <ProductQuestions key={`questions:${product.id}`} id={product.id} />}
        <ProductRelationships product={product} catalog={products} />
        <RecentlyViewedProducts productId={product.id} products={products} />
      </main>
      <DialogContent className="max-w-[calc(100vw-32px)] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Size guide</DialogTitle>
          <DialogDescription>{product.name} — check the measurements before choosing your size.</DialogDescription>
        </DialogHeader>
        <p className="text-sm leading-relaxed">{Object.entries(product.specifications || {}).find(([key]) => key.trim().toLowerCase() === "size guide")?.[1] || "Measurements are not available yet. Please contact our team before choosing a size."}</p>
        {storefront.supportEmail && <a className="text-sm underline" href={`mailto:${storefront.supportEmail}`}>Ask about fit: {storefront.supportEmail}</a>}
      </DialogContent>
    </StorePage></Dialog>
  );
}
