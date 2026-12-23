import { useEffect, useRef, useState } from "react";
import * as BagDialog from "@radix-ui/react-dialog";
import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  Menu,
  Minus,
  Plus,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Truck,
  User,
  X,
} from "lucide-react";
import { SkipToStoreContent, StoreFooter } from "./StoreHeader";
import { analyticsItemsForCart, analyticsItemsForProducts } from "@/lib/commerce-analytics";
import { useCommerceImpression } from "@/lib/commerce-analytics-hooks";
import { Route } from "@/routes/index";
import { categories, money, type Product } from "@/data/commerce";
import { useStoreProducts } from "@/lib/store-products";
import { toast } from "sonner";
import { notifyBagAdded } from "@/lib/store-notifications";
import { StoreBrand, useStorefrontConfig } from "@/lib/storefront-config";
import { additionalAnnouncement, deliveryAnnouncement } from "@/lib/delivery-policy";
import { CampaignAnnouncement, CampaignSlot } from "@/lib/promotions";
import { useCommerceCart } from "@/lib/commerce-cart";
import { storefrontPreview } from "@/lib/storefront-preview";
import { FloatingProductSearch } from "./FloatingProductSearch";
import { useCommerceWishlist } from "@/lib/commerce-wishlist";
import { AnimatePresence, motion } from "motion/react";
import { useEditorialMotion } from "./useEditorialMotion";
import { HomeProductCard } from "./HomeProductCard";
import { NewsletterSignup } from "./NewsletterSignup";
import { useStoreNavigation } from "./useStoreNavigation";
import { ManagedCollectionTiles } from "./ManagedCollectionTiles";
import { storeThemeDesign, useStoreTheme } from "@/lib/store-theme";
import { ThemeMenuLinks } from "./ThemeNavigation";
import { StoreThemeHeroImage, StoreThemeHomeSections, StoreThemeSlideControls } from "./ThemeHomeContent";
import { commerceApi } from "@/lib/commerce-api";
import { categorySlots, styleImageChangeKey, publicStyleImagesPath, type StyleImageList, heroSlideChangeKey, publicHeroSlidesPath, type HeroSlideList } from "@/lib/hero-slides";
import "./home-hero-slider.css";

const Logo = () => <StoreBrand />;

export function EcommerceHome() {
  const storefrontRoot = useRef<HTMLDivElement>(null);
  const bagTrigger = useRef<HTMLButtonElement>(null);
  useEditorialMotion(storefrontRoot);
  const initial = Route.useLoaderData();
  const storefront = useStorefrontConfig(),
    products = useStoreProducts(initial.products),cart = useCommerceCart();
  const wishlist = useCommerceWishlist();
  const theme = useStoreTheme();
  const [activeSlide, setActiveSlide] = useState(0);
  const [styleImages, setStyleImages] = useState(initial.styleImages);
  const [heroSlides, setHeroSlides] = useState(initial.heroSlides);
  useEffect(() => {
    setHeroSlides(initial.heroSlides);
    setStyleImages(initial.styleImages);
    if (storefrontPreview) return;
    let active = true;
    let request = 0;
    const refresh = async () => {
      const revision = ++request;
      const [hero, styles] = await Promise.allSettled([
        commerceApi<HeroSlideList>(publicHeroSlidesPath),
        commerceApi<StyleImageList>(publicStyleImagesPath),
      ]);
      if (!active || revision !== request) return;
      if (hero.status === "fulfilled") setHeroSlides(hero.value.slides);
      if (styles.status === "fulfilled") setStyleImages(styles.value.images);
    };
    const onStorage = (event: StorageEvent) => { if (event.key === heroSlideChangeKey || event.key === styleImageChangeKey) void refresh(); };
    window.addEventListener("focus", refresh);
    window.addEventListener("storage", onStorage);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
      window.removeEventListener("storage", onStorage);
    };
  }, [initial.heroSlides, initial.styleImages]);
  const slideCount = heroSlides.length || theme?.slides.length || 0;
  const slideIndex = Math.min(activeSlide, Math.max(0, slideCount - 1));
  const image = heroSlides[slideIndex];
  const slide = theme?.slides[heroSlides.length ? 0 : slideIndex];
  const [menu, setMenu] = useState(false),
    [search, setSearch] = useState(false),
    [cartOpen, setCartOpen] = useState(false);
  const navigation = useStoreNavigation(menu, () => setMenu(false));
  const categoryScroller = useRef<HTMLDivElement>(null);
  const categoryPausedUntil = useRef(0);
  const count=cart.count,subtotal=cart.subtotal;
  useCommerceImpression("view_item_list", analyticsItemsForProducts(products), "Home favourites");
  useCommerceImpression("view_cart", analyticsItemsForCart(cart.lines), undefined, cartOpen);
  const add = async (p: Product, variantId: string) => {
    const saved = await cart.add(p.id, variantId);
    if (saved) notifyBagAdded(p.name);
    return saved;
  };
  const toggleWishlist = async (productId: string) => {
    const removing = wishlist.saved.includes(productId);
    try {
      const result = await wishlist.toggle(productId);
      toast.success(
        removing
          ? "Removed from wishlist"
          : result.synced
            ? "Saved to your wishlist"
            : storefrontPreview ? "Saved on this device" : "Saved on this device · sign in to sync",
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Wishlist could not be updated");
    }
  };
  const bagOpener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const openBag = (event: Event) => {
      bagOpener.current = event.target instanceof HTMLElement ? event.target : bagTrigger.current;
      setMenu(false);
      setSearch(false);
      setCartOpen(true);
    };
    window.addEventListener("store:open-bag", openBag);
    return () => window.removeEventListener("store:open-bag", openBag);
  }, []);
  useEffect(() => {
    if (!cartOpen) return;
    document.body.classList.add("mobile-overlay-open");
    return () => document.body.classList.remove("mobile-overlay-open");
  }, [cartOpen]);
  useEffect(() => {
    const scroller = categoryScroller.current;
    const mobile = window.matchMedia("(max-width: 800px)");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!scroller || !mobile.matches || reducedMotion.matches) return;
    const timer = window.setInterval(() => {
      if (Date.now() < categoryPausedUntil.current) return;
      const firstCard = scroller.querySelector<HTMLElement>(".category-card");
      if (!firstCard) return;
      const gap = Number.parseFloat(getComputedStyle(scroller).columnGap || "0");
      const step = firstCard.getBoundingClientRect().width + gap;
      const atEnd = scroller.scrollLeft + scroller.clientWidth >= scroller.scrollWidth - step / 2;
      scroller.scrollTo({ left: atEnd ? 0 : scroller.scrollLeft + step, behavior: "smooth" });
    }, 2600);
    return () => window.clearInterval(timer);
  }, []);
  const pauseCategoryScroll = () => {
    categoryPausedUntil.current = Date.now() + 7000;
  };
  return (
    <div id="top" className="store-shell home-storefront" ref={storefrontRoot} {...storeThemeDesign(theme)}>
      <SkipToStoreContent />
      <CampaignSlot placement="HOME_HERO" />
      <CampaignAnnouncement />
      <div className="announcement">
        <span>{deliveryAnnouncement(storefront)}</span>
        <span>{additionalAnnouncement(storefront.announcement) || "Quality checked at every step"}</span>
        <span>Secure, careful delivery</span>
      </div>
      <header className="store-header home-header">
        <Logo />
        <nav aria-label="Store navigation">
          {theme?.header.length ? <ThemeMenuLinks items={theme.header} /> : <>
          {!storefrontPreview ? <Link to="/collections">Collections</Link> : <Link to="/shop">The collection</Link>}
          <Link to="/shop">Shop</Link>
          {theme?.replaceDefaultHome ? <a href="/pages/about">About</a> : <>
            <a href="#journal">Style journal</a><a href="#values">Our promise</a>
          </>}
          </>}
        </nav>
        <div className="header-actions">
          <button className="header-search-action" aria-label="Search products" aria-expanded={search} aria-controls="home-product-search" onClick={() => { setMenu(false); setSearch(!search); }}>
            <Search />
          </button>
          <Link
            to="/account"
            search={{ tab: "My overview" }}
            className="desktop-only"
            title="My account"
          >
            <User />
          </Link>
          <button
            ref={bagTrigger}
            aria-label={`Open bag with ${count} items`}
            aria-haspopup="dialog"
            aria-expanded={cartOpen}
            onClick={event => event.currentTarget.dispatchEvent(new Event("store:open-bag", { bubbles: true }))}
          >
            <ShoppingBag />
            {count > 0 && <em>{count}</em>}
          </button>
          <button
            ref={navigation.triggerRef}
            aria-label={menu ? "Close navigation" : "Open navigation"}
            aria-expanded={menu}
            aria-haspopup="dialog"
            aria-controls="mobile-store-navigation"
            className="icon-btn mobile-only"
            onClick={() => { setSearch(false); setMenu(open => !open); }}
          >
            {menu ? <X /> : <Menu />}
          </button>
        </div>
      </header>
      <div id="home-product-search"><FloatingProductSearch open={search} onClose={() => setSearch(false)} /></div>
      <AnimatePresence>
        {menu && (
          <>
            <motion.button
              className="mobile-menu-backdrop"
              aria-label="Close navigation"
              onClick={() => setMenu(false)}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
            />
            <motion.div
              ref={navigation.panelRef}
              id="mobile-store-navigation"
              className="mobile-menu mobile-menu-dropdown"
              role="dialog"
              aria-modal="false"
              aria-label="Store navigation"
              initial={{ opacity: 0, y: -18, scaleY: 0.94 }}
              animate={{ opacity: 1, y: 0, scaleY: 1 }}
              exit={{ opacity: 0, y: -12, scaleY: 0.96 }}
              transition={{ type: "spring", stiffness: 360, damping: 30 }}
              style={{ transformOrigin: "top" }}
            >
              {theme?.header.length ? <ThemeMenuLinks compact items={theme.header} onNavigate={() => setMenu(false)} /> : [
                ["Shop the collection", "/shop"],
                ...(!storefrontPreview ? [["Collections", "/collections"]] : []),
                ["Kurtas & Sets", "/shop?category=Kurtas%20%26%20Sets"],
                ["Sarees", "/shop?category=Sarees"],
                ["Dresses", "/shop?category=Dresses"],
                ["Co-ords", "/shop?category=Co-ords"],
                ...(theme?.replaceDefaultHome ? [] : [["Style journal", "#journal"], ["Our promise", "#values"]]),
              ].map(([label, href], index) => (
                <motion.a
                  key={label}
                  href={href}
                  onClick={() => setMenu(false)}
                  initial={{ opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.04 + index * 0.035, duration: 0.22 }}
                >
                  {label}
                  <ArrowRight />
                </motion.a>
              ))}
            </motion.div>
          </>
        )}
      </AnimatePresence>
      <span className="scroll-wordmark" data-wordmark-overlay aria-hidden="true">{storefront.storeName}</span>
      <main id="store-content" tabIndex={-1}>
        <CampaignSlot placement="HOME_INLINE" />
        <section className="home-hero-scene" aria-label="The pikaanghana collection">
        <section className="hero home-hero">
          <div className="hero-art">
            {image ? <img className="home-hero-slide-image" key={image.id} src={image.imageUrl} alt={image.alt} fetchPriority="high" /> :
              <StoreThemeHeroImage slide={slide} defaultImage="/images/pikaanghana-fashion-hero.png" defaultAlt="Fashion editorial showing a rose kurta set with an ivory dupatta" />}
          </div>
          <div className="hero-masthead">
            <div className="masthead-name" aria-hidden="true"><span data-wordmark-source>{storefront.storeName}</span></div>
          </div>
          <div className={slide ? "hero-copy" : "hero-copy hero-shop-link"}>
            {slide ? <>
              {slide.eyebrow && <p className="eyebrow">{slide.eyebrow}</p>}
              <h1>{slide.heading}</h1>
              {slide.body && <p>{slide.body}</p>}
              {slide.link && <div><a className="btn dark" href={slide.link.href}>{slide.link.label} <ArrowRight /></a></div>}
            </> : <>
              <h1 className="sr-only">{storefront.storeName} clothing</h1>
              <a className="btn dark" href="#new">Shop the collection <ArrowRight /></a>
            </>}
          </div>
          <StoreThemeSlideControls count={slideCount} active={slideIndex} onSelect={setActiveSlide} />
        </section>
        </section>
        {theme && <StoreThemeHomeSections theme={theme} products={products} collections={initial.collections ?? initial.featuredCollections} renderProduct={p =>
          <HomeProductCard items={cart.items} key={p.id} product={p} onAdd={add} liked={wishlist.saved.includes(p.id)} onWishlist={toggleWishlist} />} />}
        {!theme?.replaceDefaultHome && <>
        <section id="new" className="section home-products-section" aria-label="The wardrobe edit">
          <div className="section-head home-products-heading" data-reveal>
            <div><h2>New arrivals</h2><p className="home-products-note">Sample styles · Illustrative prices</p></div>
            <Link to="/shop">Shop all <ArrowRight /></Link>
          </div>
          <div className="home-product-grid">
            {products.map((p) => (
              <HomeProductCard
                items={cart.items}
                key={p.id}
                product={p}
                onAdd={add}
                liked={wishlist.saved.includes(p.id)}
                onWishlist={toggleWishlist}
              />
            ))}
          </div>
          <Link to="/shop" className="btn outline home-products-browse">
            Browse all products <ArrowRight />
          </Link>
        </section>
        {initial.featuredCollections.length > 0 && <section className="section" aria-label="Featured collections">
          <div className="section-head"><h2>Featured collections</h2><Link to="/collections">All collections <ArrowRight /></Link></div>
          <ManagedCollectionTiles collections={initial.featuredCollections} />
        </section>}
        <section className="trust-row" aria-label="pikaanghana guarantees">
          <div className="trust-track">
            <span><ShoppingBag /> Style for everyday moments</span>
            <span><Truck /> Delivery options at checkout</span>
            <span><ShieldCheck /> Secure, encrypted checkout</span>
            <span><Sparkles /> Kurtas, sarees and modern silhouettes</span>
            <span>✓ Find your fit, express your style</span>
            <span aria-hidden="true"><ShoppingBag /> Style for everyday moments</span>
            <span aria-hidden="true"><Truck /> Delivery options at checkout</span>
            <span aria-hidden="true"><ShieldCheck /> Secure, encrypted checkout</span>
            <span aria-hidden="true"><Sparkles /> Kurtas, sarees and modern silhouettes</span>
            <span aria-hidden="true">✓ Find your fit, express your style</span>
          </div>
        </section>
        <section id="shop" className="section categories">
          <div className="section-head" data-reveal>
            <div>
              <p className="eyebrow">Find your style</p>
              <h2>A wardrobe for every side of you.</h2>
            </div>
            <a href="#new">
              View all collections <ArrowRight />
            </a>
          </div>
          <div
            className="category-grid"
            ref={categoryScroller}
            onPointerDown={pauseCategoryScroll}
            onPointerEnter={pauseCategoryScroll}
            onFocus={pauseCategoryScroll}
            aria-label="Find your style collections"
          >
            {categories.map(([name, copy, glyph, tone], i) => {
              const photo = styleImages.find(item => item.slot === categorySlots[name]);
              return <Link
                to="/shop"
                search={{ category: name }}
                className="category-card"
                key={name}
                style={{ background: tone }}
              >
                <span className="count">0{i + 1}</span>
                <span className="category-glyph" aria-hidden="true">{glyph}</span>
                {photo && <img className="category-photo" key={photo.id} src={photo.imageUrl} alt={photo.alt}
                  loading="lazy" decoding="async" onError={event => { event.currentTarget.hidden = true; }} />}
                <div>
                  <h3>{name}</h3>
                  <p>{copy}</p>
                  <ArrowRight />
                </div>
              </Link>;
            })}
          </div>
        </section>
        <section id="values" className="story story-compact" data-reveal>
          <div className="story-art">
            <span>
              Styled for<br /><i>you.</i>
            </span>
          </div>
          <div className="story-copy">
            <p className="eyebrow">The pikaanghana edit</p>
            <h2>Familiar roots. A fresh point of view.</h2>
            <p>
              From easy everyday looks to pieces for special moments, discover clothing that makes getting dressed feel a little more like you.
            </p>
            <div className="principles">
              <div>
                <b>01</b>
                <span>
                  <strong>Everyday essentials</strong>
                </span>
              </div>
              <div>
                <b>02</b>
                <span>
                  <strong>Considered silhouettes</strong>
                </span>
              </div>
              <div>
                <b>03</b>
                <span>
                  <strong>Your personal style</strong>
                </span>
              </div>
            </div>
          </div>
        </section>
        <section id="journal" className="section newsletter" data-reveal>
          <h2>Notes from the wardrobe</h2>
          {storefrontPreview ? <p>Newsletter sign-ups open when the store launches.</p> : <NewsletterSignup />}
        </section>
        </>}
      </main>
      <StoreFooter />
      <BagDialog.Root open={cartOpen} onOpenChange={setCartOpen}>
        <BagDialog.Portal>
          <BagDialog.Overlay className="drawer-backdrop home-bag-backdrop" />
          <BagDialog.Content className="cart-drawer home-bag" aria-describedby={undefined} onCloseAutoFocus={event => { event.preventDefault(); (bagOpener.current ?? bagTrigger.current)?.focus({ preventScroll: true }); }}>
            <div className="drawer-head">
              <div>
                <BagDialog.Title asChild><p>Your bag</p></BagDialog.Title>
                <span>
                  {count} {count === 1 ? "item" : "items"}
                </span>
              </div>
              <button aria-label="Close bag" onClick={() => setCartOpen(false)}>
                <X />
              </button>
            </div>
            <div className="cart-items">
              {!count ? (
                <div className="empty">
                  <ShoppingBag />
                  <h3>Your bag is empty</h3>
                  <p>Your next favourite outfit is waiting.</p>
                  <button
                    onClick={() => setCartOpen(false)}
                    className="btn dark"
                  >
                    Continue shopping
                  </button>
                </div>
              ) : (
                cart.lines.map(({product:p,entry,index,variant,unitPrice,available,unresolved}) => (
                    <div className="cart-line" key={`${p.id}-${index}`}>
                      <div
                        className="cart-thumb"
                        style={{ background: p.tone }}
                      >
                        {variant?.image || p.image ? (
                          <img
                            src={variant?.image || p.image}
                            alt={variant?.imageAlt || p.imageAlt || p.name}
                          />
                        ) : (
                          p.glyph
                        )}
                      </div>
                      <div>
                        <h4>{p.name}</h4>
                        <p>
                          {variant?.title ||
                            (variant && Object.values(variant.options).join(" / ")) ||
                            p.category}
                        </p>
                        {unresolved && (
                          <small role="alert">
                            This saved item is no longer available.{" "}
                            <button disabled={cart.pending} onClick={() => { void cart.update(index, 0); }}>
                              Remove
                            </button>
                          </small>
                        )}
                        <div className="qty">
                          <button disabled={cart.pending} aria-label={`Decrease ${p.name} quantity`} onClick={() => { void cart.update(index, entry.quantity - 1); }}>
                            <Minus />
                          </button>
                          <span>{entry.quantity}</span>
                          <button
                            onClick={() => { void cart.update(index, entry.quantity + 1); }}
                            disabled={cart.pending || unresolved || entry.quantity >= available}
                            aria-label={`Increase ${p.name} quantity`}
                          >
                            <Plus />
                          </button>
                        </div>
                      </div>
                      <strong>{money(unitPrice * entry.quantity)}</strong>
                    </div>
                  ))
              )}
            </div>
            {!!count && (
              <div className="cart-total">
                <div>
                  <span>Subtotal before GST</span>
                  <strong>{money(subtotal)}</strong>
                </div>
                <p>{storefrontPreview ? "Sample prices. Items are saved only on this device." : "Shipping and taxes calculated at checkout."}</p>
                <Link className="purchase-cta" to="/checkout">
                  {storefrontPreview ? "Ordering opens soon" : "Secure checkout"} <ShieldCheck />
                </Link>
              </div>
            )}
          </BagDialog.Content>
        </BagDialog.Portal>
      </BagDialog.Root>
    </div>
  );
}
