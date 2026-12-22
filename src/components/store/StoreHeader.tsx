import { ChevronDown, Menu, Search, ShoppingBag, User, X } from "lucide-react";
import { Link, useRouter } from "@tanstack/react-router";
import { useId, useState, type MouseEvent } from "react";
import { AnimatePresence, motion } from "motion/react";
import { StoreBrand, useStorefrontConfig } from "@/lib/storefront-config";
import { useCommerceCartCount } from "@/lib/commerce-cart";
import { FloatingProductSearch } from "./FloatingProductSearch";
import { AccountLink } from "./AccountLink";
import { openAnalyticsPreferences } from "@/lib/analytics";
import { localJournalAvailable } from "@/lib/content-page";
import { StorefrontLanguageSelector } from "./StorefrontLanguageSelector";
import { additionalAnnouncement, deliveryAnnouncement } from "@/lib/delivery-policy";
import { useStoreNavigation } from "./useStoreNavigation";
import { CampaignAnnouncement } from "@/lib/promotions";
import { storefrontPreview } from "@/lib/storefront-preview";
import { storeThemeDesign, useStoreTheme } from "@/lib/store-theme";
import { ThemeFooterLinks, ThemeMenuLinks } from "./ThemeNavigation";
import { DisplayCurrencySelector } from "./DisplayPrices";
import { StoreMarketSelector } from "./StoreMarketSelector";
import "./storefront-accessibility.css";

export function SkipToStoreContent() {
  function focusContent(event: MouseEvent<HTMLAnchorElement>) {
    const region = event.currentTarget.closest(".store-shell")?.querySelector("main");
    if (!region) return;
    event.preventDefault();
    if (!region.hasAttribute("tabindex")) region.setAttribute("tabindex", "-1");
    region.focus({ preventScroll: true });
    region.scrollIntoView({ behavior: "instant", block: "start" });
  }
  return <a className="store-skip-link" href="#store-content" onClick={focusContent}>Skip to main content</a>;
}

export function StoreHeader() {
  const config = useStorefrontConfig();
  const theme = useStoreTheme();
  const [menu, setMenu] = useState(false);
  const [search, setSearch] = useState(false);
  const count = useCommerceCartCount();
  const navigation = useStoreNavigation(menu, () => setMenu(false));

  return (
    <>
      <CampaignAnnouncement />
      <div className="announcement">
        <span>{deliveryAnnouncement(config)}</span>
        <span>{additionalAnnouncement(config.announcement) || "Thoughtfully styled"}</span>
        <span>Secure payments</span>
      </div>
      <header className="store-header multipage">
        <StoreBrand />
        <nav aria-label="Store navigation">
          {theme?.header.length ? <ThemeMenuLinks items={theme.header} /> : <>
          <Link to="/shop">Shop all</Link>
          {!storefrontPreview && <Link to="/sale">Sale</Link>}
          {!storefrontPreview && <Link to="/collections">Collections</Link>}
          <Link to="/shop" search={{ category: "Kurtas & Sets" }}>Kurtas & sets</Link>
          <Link to="/shop" search={{ category: "Sarees" }}>Sarees</Link>
          <Link to="/shop" search={{ category: "Dresses" }}>Dresses</Link>
          <Link to="/track">Track order</Link>
          </>}
        </nav>
        <div className="header-actions">
          <button className="header-search-action" type="button" aria-label="Search products" aria-expanded={search} aria-controls="page-product-search" onClick={() => { setMenu(false); setSearch(value => !value); }}>
            <Search />
          </button>
          <AccountLink
            className="desktop-only"
            ariaLabel="My account"
          >
            <User />
          </AccountLink>
          <Link to="/cart" aria-label={`Open bag with ${count} items`}>
            <ShoppingBag />
            <em>{count}</em>
          </Link>
          <button
            ref={navigation.triggerRef}
            className="icon-btn mobile-only"
            type="button"
            aria-label={menu ? "Close navigation" : "Open navigation"}
            aria-expanded={menu}
            aria-haspopup="dialog"
            aria-controls="mobile-store-navigation"
            onClick={() => { setSearch(false); setMenu(open => !open); }}
          >
            {menu ? <X /> : <Menu />}
          </button>
        </div>
      </header>
      <div id="page-product-search"><FloatingProductSearch open={search} onClose={() => setSearch(false)} /></div>
      <AnimatePresence>
        {menu && (
          <>
            <motion.button
            className="mobile-menu-backdrop"
            type="button"
            aria-label="Close navigation"
            onClick={() => setMenu(false)}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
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
              {theme?.header.length ? <ThemeMenuLinks compact items={theme.header} onNavigate={() => setMenu(false)} /> : <>
              <motion.div className="mobile-menu-item" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ delay: 0.04 }}><Link to="/shop" onClick={() => setMenu(false)}>Shop all</Link></motion.div>
              {!storefrontPreview && <div className="mobile-menu-item"><Link to="/sale" onClick={() => setMenu(false)}>Sale</Link></div>}
              {!storefrontPreview && <motion.div className="mobile-menu-item" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ delay: 0.06 }}><Link to="/collections" onClick={() => setMenu(false)}>Collections</Link></motion.div>}
              <motion.div className="mobile-menu-item" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ delay: 0.08 }}><Link to="/shop" search={{ category: "Kurtas & Sets" }} onClick={() => setMenu(false)}>Kurtas & sets</Link></motion.div>
              <motion.div className="mobile-menu-item" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ delay: 0.12 }}><Link to="/shop" search={{ category: "Sarees" }} onClick={() => setMenu(false)}>Sarees</Link></motion.div>
              <motion.div className="mobile-menu-item" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ delay: 0.16 }}><Link to="/shop" search={{ category: "Dresses" }} onClick={() => setMenu(false)}>Dresses</Link></motion.div>
              <motion.div className="mobile-menu-item" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ delay: 0.2 }}><Link to="/shop" search={{ category: "Co-ords" }} onClick={() => setMenu(false)}>Co-ords</Link></motion.div>
              <motion.div className="mobile-menu-item" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ delay: 0.24 }}><AccountLink onNavigate={() => setMenu(false)}>My account</AccountLink></motion.div>
              <motion.div className="mobile-menu-item" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ delay: 0.28 }}><Link to="/track" onClick={() => setMenu(false)}>Track order</Link></motion.div>
              </>}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </>
  );
}

export function StoreFooter() {
  const config = useStorefrontConfig();
  const theme = useStoreTheme();
  const { hostname } = useRouter().options.context;
  return (
    <footer className="page-footer">
      <div>
        <StoreBrand footer />
        <p>
          <strong>{(config.legalName || config.storeName).toUpperCase()}</strong>
          <br />
          {config.footerTagline}
          <br />
          Client preview · Sample styles and illustrative prices.
            <br />
            <a href={`mailto:${config.supportEmail}`}>{config.supportEmail}</a>
        </p>
      </div>
      {theme?.footer.length ? <>
        <ThemeFooterLinks groups={theme.footer} renderGroup={(title, children) => <FooterSection title={title}>{children}</FooterSection>} />
        <button type="button" className="cookie-preferences-link" onClick={openAnalyticsPreferences}>Cookie preferences</button>
      </> : <><FooterSection title="Shop">
        <Link to="/shop">All products</Link>
        <Link to="/shop" search={{ category: "Sarees" }}>Sarees</Link>
        <Link to="/shop" search={{ category: "Dresses" }}>Dresses</Link>
      </FooterSection>
      <FooterSection title="Customer care">
        <AccountLink>My account</AccountLink>
        <Link to="/track">Track order</Link>
        <Link to="/account" search={{ tab: "Returns" }}>Returns</Link>
        <Link to="/shipping-returns">Returns &amp; refund policy</Link>
        <Link to="/contact">Contact</Link>
      </FooterSection>
      <FooterSection title="Company">
        <Link to="/" hash="values">Our promise</Link>
        {localJournalAvailable(hostname) ? <Link to="/pages/$slug" params={{ slug: "journal" }}>Style journal</Link> : <Link to="/" hash="journal">Style journal</Link>}
        <Link to="/admin">Admin portal</Link>
        <a href="/pages/about">About</a>
        <a href="/pages/faq">FAQ</a>
        <Link to="/privacy">Privacy</Link>
        <Link to="/terms">Terms</Link>
        <button type="button" className="cookie-preferences-link" onClick={openAnalyticsPreferences}>Cookie preferences</button>
      </FooterSection></>}
      <StorefrontLanguageSelector />
      <DisplayCurrencySelector />
      <StoreMarketSelector />
      <p className="developer-credit">
        <span className="footer-copyright">
          © {new Date().getFullYear()} {(config.legalName || config.storeName)}. All rights reserved.
        </span>
        <span className="developer-attribution">
          Developed by{" "}
          <a href="https://octaleads.com" target="_blank" rel="noreferrer">
            Octaleads
          </a>
        </span>
      </p>
    </footer>
  );
}

function FooterSection({ title, children }: { title: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const content = useId();

  return (
    <section className="footer-section">
      <button type="button" aria-expanded={open} aria-controls={content} onClick={() => setOpen((value) => !value)}>
        <span>{title}</span>
        <ChevronDown />
      </button>
      <div id={content} className={`footer-section-content${open ? " open" : ""}`}>{children}</div>
    </section>
  );
}

export function StorePage({ children }: { children: React.ReactNode }) {
  const theme = useStoreTheme();
  return (
    <div className="store-shell" {...storeThemeDesign(theme)}>
      <SkipToStoreContent />
      <StoreHeader />
      <div id="store-content" className="store-skip-target" />
      {children}
      <StoreFooter />
    </div>
  );
}
