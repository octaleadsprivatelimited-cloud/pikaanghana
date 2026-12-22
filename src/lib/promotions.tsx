import { productPath } from "./product-url";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation } from "@tanstack/react-router";
import { commerceApi } from "./commerce-api";
import { popupTargets, type PopupPage, popupFrequencyAllows } from "./promotion-visibility";
import { priceIncludingTax } from "./catalog-price";
import { money } from "../data/commerce";
import { OfferDialog } from "../components/store/OfferDialog";
import { localCatalogPath, useActiveMarket } from "./local-markets";

export type CampaignBase = { id: string; name: string; enabled: boolean; startsAt: string; endsAt: string; audience: "ALL" | "NEW_VISITORS" | "RETURNING_VISITORS" };
export type Banner = CampaignBase & { eyebrow: string; headline: string; body: string; buttonLabel: string; buttonUrl: string; imageUrl: string; placement: "HOME_HERO" | "HOME_INLINE" | "SHOP_TOP"; backgroundColor: string };
export type Popup = CampaignBase & {
  position?: "CENTER" | "TOP_LEFT" | "TOP_RIGHT" | "BOTTOM_LEFT" | "BOTTOM_RIGHT";
  pages?: PopupPage[];
  openInNewTab?: boolean;
  headline: string; body: string; couponCode: string; buttonLabel: string; buttonUrl: string; delaySeconds: number; frequency: "ONCE" | "DAILY" | "EVERY_VISIT" };
export type Announcement = CampaignBase & { message: string; buttonLabel: string; buttonUrl: string; backgroundColor: string; textColor: string };
export type PromotionConfig = { welcomePopupEnabled: boolean; announcementBars: Announcement[]; banners: Banner[]; popups: Popup[] };
// No popup is eligible until the site's persisted configuration has loaded.
export const emptyPromotions: PromotionConfig = { welcomePopupEnabled: false, announcementBars: [], banners: [], popups: [] };
const Context = createContext(emptyPromotions);
function readStorage(kind: "localStorage" | "sessionStorage", key: string) {
  try { return window[kind].getItem(key); } catch { return null; }
}
function writeStorage(kind: "localStorage" | "sessionStorage", key: string, value: string) {
  try { window[kind].setItem(key, value); } catch { /* Campaigns remain optional when browser storage is unavailable. */ }
}

export function PromotionsProvider({ children }: { children: ReactNode }) {
  const pathname = useLocation({ select: location => location.pathname });
  const market = useActiveMarket();
  const [config, setConfig] = useState(emptyPromotions);
  const marketAtLoad = useRef(market?.country);
  const [popup, setPopup] = useState<Popup | null>(null);
  const activePopup = useRef<Popup | null>(null);
  const showPopup = useCallback((value: Popup | null) => { activePopup.current = value; setPopup(value); }, []);
  const returning = useRef<boolean | null>(null);
  const shownThisVisit = useRef(new Set<string>());
  useEffect(() => {
    if (marketAtLoad.current !== market?.country) {
      marketAtLoad.current = market?.country;
      setConfig(emptyPromotions);
      showPopup(null);
    }
    if (returning.current === null) {
      returning.current = readStorage("localStorage", "pikaanghana-commerce-visited") === "1";
      writeStorage("localStorage", "pikaanghana-commerce-visited", "1");
    }
    let cancelled = false;
    let requestSequence = 0;
    const load = async () => {
      const sequence = ++requestSequence;
      try {
        const value = await commerceApi<PromotionConfig>(localCatalogPath(`/api/v1/storefront/promotions?returning=${returning.current}`), { cache: "no-store" });
        if (!cancelled && sequence === requestSequence) setConfig(value);
      } catch { /* Keep the latest known settings if an optional promotion request fails. */ }
    };
    void load();
    window.addEventListener("focus", load);
    window.addEventListener("pikaanghana_commerce:promotions-updated", load);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", load);
      window.removeEventListener("pikaanghana_commerce:promotions-updated", load);
    };
  }, [market?.country, pathname, showPopup]);
  useEffect(() => {
    if (!config.welcomePopupEnabled || !config.popups.some(item => item.enabled && popupTargets(pathname, item.pages))) { showPopup(null); return; }
    const current = activePopup.current && config.popups.find(item => item.id === activePopup.current?.id && item.enabled && popupTargets(pathname, item.pages));
    // An optional settings refresh must not dismiss an offer the visitor is reading.
    if (current) { showPopup(current); return; }
    showPopup(null);
    const candidate = config.popups.find(item => item.enabled && popupTargets(pathname, item.pages) && !shownThisVisit.current.has(item.id) && popupFrequencyAllows(item.frequency, readStorage("localStorage", `pikaanghana-campaign:${item.id}`)));
    if (!candidate) return;
    const timer = window.setTimeout(() => {
      showPopup(candidate);
    }, candidate.delaySeconds * 1000);
    return () => window.clearTimeout(timer);
  }, [config, pathname, showPopup]);
  const close = useCallback(() => showPopup(null), [showPopup]);
  const markShown = useCallback(() => {
    const current = activePopup.current;
    if (!current || shownThisVisit.current.has(current.id)) return;
    shownThisVisit.current.add(current.id);
    writeStorage("localStorage", `pikaanghana-campaign:${current.id}`, String(Date.now()));
  }, []);
  const claim = () => {
    if (popup?.couponCode) writeStorage("sessionStorage", "pikaanghana_commerce_coupon", popup.couponCode.trim().toUpperCase());
    close();
  };
  const visiblePopup = config.welcomePopupEnabled && popup && popupTargets(pathname, popup.pages) ? popup : null;
  return <Context.Provider value={config}>{children}<PersonalizedRecommendations />{visiblePopup && <OfferDialog key={visiblePopup.id} open onClose={close} onShown={markShown} headline={visiblePopup.headline} body={visiblePopup.body} eyebrow="Special offer" className={`promo-popup offer-${visiblePopup.position ?? "CENTER"}`}>
    {visiblePopup.couponCode && <strong>{visiblePopup.couponCode}</strong>}<a href={visiblePopup.buttonUrl} target={visiblePopup.openInNewTab ? "_blank" : undefined} rel={visiblePopup.openInNewTab ? "noopener noreferrer" : undefined} onClick={claim}>{visiblePopup.buttonLabel}</a>
  </OfferDialog>}</Context.Provider>;
}

function CampaignBanner({ item, modal }: { item: Banner; modal: boolean }) {
  const storageKey = `pikaanghana-campaign-banner:${item.id}`;
  const [open, setOpen] = useState(!modal);
  useEffect(() => { setOpen(!modal || readStorage("sessionStorage", storageKey) !== "closed"); }, [modal, storageKey]);
  const close = useCallback(() => { writeStorage("sessionStorage", storageKey, "closed"); setOpen(false); }, [storageKey]);
  if (!open) return null;
  const style = { backgroundColor: item.backgroundColor, backgroundImage: item.imageUrl ? `linear-gradient(90deg,#0008,#0002),url(${item.imageUrl})` : undefined };
  if (modal) return <OfferDialog open onClose={close} headline={item.headline} body={item.body} eyebrow={item.eyebrow} className="campaign-banner campaign-popup" overlayClassName="campaign-popup-backdrop" style={style}>
    <a href={item.buttonUrl} onClick={close}>{item.buttonLabel}</a>
  </OfferDialog>;
  return <section className="campaign-banner" style={style}>
    <div><small>{item.eyebrow}</small><h2>{item.headline}</h2><p>{item.body}</p><a href={item.buttonUrl} onClick={modal ? close : undefined}>{item.buttonLabel}</a></div>
  </section>;
}
export function CampaignSlot({ placement }: { placement: Banner["placement"] }) {
  const config = useContext(Context);
  if (placement === "HOME_HERO" && (!config.welcomePopupEnabled || config.popups.some(item => item.enabled && popupTargets("/", item.pages)))) return null;
  const banners = config.banners.filter(item => item.enabled && item.placement === placement);
  return <>{(placement === "HOME_HERO" ? banners.slice(0, 1) : banners).map(item => <CampaignBanner item={item} modal={placement === "HOME_HERO"} key={item.id} />)}</>;
}
export function CampaignAnnouncement() {
  const config = useContext(Context);
  const pathname = useLocation({ select: location => location.pathname });
  const item = config.announcementBars[0];
  if (!item || !["/", "/shop"].includes(pathname)) return null;
  return <div className="campaign-announcement" style={{ backgroundColor: item.backgroundColor, color: item.textColor }}>
    <span>{item.message}</span>
    {item.buttonLabel && <a href={item.buttonUrl}>{item.buttonLabel}</a>}
  </div>;
}
export function recordProductSignal(productId:string,category:string){try{const ids=JSON.parse(localStorage.getItem("pikaanghana-commerce-viewed-products")||"[]") as string[],cats=JSON.parse(localStorage.getItem("pikaanghana-commerce-viewed-categories")||"[]") as string[];localStorage.setItem("pikaanghana-commerce-viewed-products",JSON.stringify([productId,...ids.filter(x=>x!==productId)].slice(0,30)));localStorage.setItem("pikaanghana-commerce-viewed-categories",JSON.stringify([category,...cats].slice(0,30)))}catch{/* Browsing signals are optional when storage is unavailable. */}}
export function useRecommendations(limit = 4, cartProductIds: string[] = []) {
  const market = useActiveMarket();
  const [items, setItems] = useState<Array<{ product: { id: string; slug: string; name: string; category: string; taxRate?: number; priceIncludesTax?: boolean; variants: Array<{price: number}> }; reason: string }>>([]);
  const cartKey = JSON.stringify([...new Set(cartProductIds)].slice(0, 20));
  useEffect(() => {
    setItems([]);
    let viewedProductIds: string[] = [], categories: string[] = [];
    try {
      viewedProductIds = JSON.parse(localStorage.getItem("pikaanghana-commerce-viewed-products") || "[]");
      categories = JSON.parse(localStorage.getItem("pikaanghana-commerce-viewed-categories") || "[]");
      const current = window.location.pathname.match(/^\/product\/(.+)$/)?.[1];
      if (current && !viewedProductIds.includes(current)) {
        viewedProductIds = [current, ...viewedProductIds].slice(0, 30);
        localStorage.setItem("pikaanghana-commerce-viewed-products", JSON.stringify(viewedProductIds));
      }
    } catch { /* Recommendations remain available without local browsing history. */ }
    let active = true;
    void commerceApi<typeof items>(localCatalogPath("/api/v1/storefront/recommendations"), {
      method: "POST", body: JSON.stringify({ viewedProductIds, cartProductIds: JSON.parse(cartKey), categories, limit }),
    }).then(result => { if (active) setItems(result); }).catch(() => undefined);
    return () => { active = false; };
  }, [limit, cartKey, market?.country]);
  return items;
}
export function PersonalizedRecommendations(){const items=useRecommendations(4),show=typeof window!=="undefined"&&window.location.pathname.startsWith("/product/");if(!show||!items.length)return null;return <section className="personalized-products"><small>Picked for you</small><h2>Inspired by what you viewed</h2><div>{items.map(item=><a href={productPath(item.product)} key={item.product.id}><span>{item.product.category}</span><strong>{item.product.name}</strong><small>{item.reason}</small><b>{money(priceIncludingTax(item.product.variants[0]?.price||0, item.product.taxRate, item.product.priceIncludesTax))}</b></a>)}</div></section>}
