import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { commerceApi } from "./commerce-api";
import type { ManualDeliveryZone } from "../../commerce-api/src/delivery-policy";
import type { ConfiguredDelivery } from "../../commerce-api/src/delivery-service-contract";
import type { StoreDateFormat, StoreLengthUnit, StoreTimeZone } from "../../commerce-api/src/locale-presentation";
import type { StorefrontLanguage } from "../../commerce-api/src/local-translation-contract";

export type StorefrontConfig = {
  gstPricing?: "INCLUSIVE" | "EXCLUSIVE";
  weightUnit?: "g" | "kg";
  lengthUnit?: StoreLengthUnit;
  timeZone?: StoreTimeZone;
  dateFormat?: StoreDateFormat;
  defaultLanguage?: StorefrontLanguage;
  storeName: string; legalName: string; businessGstin: string; businessAddress: string;
  logoUrl: string; footerLogoUrl: string; faviconUrl: string;
  analyticsPromptEnabled: boolean; assetCleanupPending?: boolean;
  primaryColor: string; accentColor: string; backgroundColor: string;
  currency: string; locale: string; supportEmail: string; supportPhone: string;
  supportWhatsApp: string; requireCheckoutAccount: boolean;
  freeShippingThreshold: number; announcement: string; footerTagline: string;
  manualDeliveryEnabled: boolean; deliveryCharge: number; deliveryMinDays: number; deliveryMaxDays: number; settingsLoaded?: boolean;
  manualDeliveryZones: ManualDeliveryZone[]; manualDeliveryZonesOnly: boolean;
  configuredDelivery?: ConfiguredDelivery;
  configuredDeliveryEnabled?: boolean;
  configuredDeliveryHasRegionalServices?: boolean;
  returnRequestWindowDays: number;
  onlineGateway: "cashfree" | "razorpay" | "off";
  codEnabled: boolean; onlinePaymentDiscountEnabled: boolean; onlinePaymentDiscountType: "PERCENTAGE" | "FIXED_AMOUNT"; onlinePaymentDiscountValue: number;
  codFee: number; requireCodConfirmation: boolean; manualBankTransferEnabled: boolean; manualBankInstructions: string;
  seoTitle: string; seoDescription: string; primaryDomain: string;
};
export const defaultStorefrontConfig: StorefrontConfig = {
  weightUnit: "g",
  lengthUnit: "mm", timeZone: "Asia/Kolkata", dateFormat: "written", defaultLanguage: "en",
  storeName: "pikaanghana", legalName: "", businessGstin: "", businessAddress: "",
  logoUrl: "", footerLogoUrl: "", faviconUrl: "/favicon.svg",
  analyticsPromptEnabled: false, primaryColor: "#1C0710", accentColor: "#622F2E", backgroundColor: "#F4F0E8",
  currency: "INR", locale: "en-IN", supportEmail: "support@pikaanghana.com", supportPhone: "",
  supportWhatsApp: "", requireCheckoutAccount: false,
  freeShippingThreshold: 999, manualDeliveryEnabled: false, deliveryCharge: 59, deliveryMinDays: 3, deliveryMaxDays: 6, announcement: "",
  manualDeliveryZones: [], manualDeliveryZonesOnly: false,
  returnRequestWindowDays: 0,
  onlineGateway: "cashfree", codEnabled: true, codFee: 0, requireCodConfirmation: false, manualBankTransferEnabled: false, manualBankInstructions: "",
  onlinePaymentDiscountEnabled: false, onlinePaymentDiscountType: "PERCENTAGE", onlinePaymentDiscountValue: 0,
  footerTagline: "Thoughtful clothing for everyday moments.",
  seoTitle: "pikaanghana | Women's Clothing",
  seoDescription: "Shop kurtas, sarees, dresses and co-ord sets at pikaanghana. Find your everyday style.",
  primaryDomain: "pikaanghana.com",
};
const StorefrontContext = createContext(defaultStorefrontConfig);
const StorefrontProviderContext = createContext(false);
export const storefrontUpdatedEvent = "pikaanghana_commerce:storefront-updated";
export function publishStorefrontConfig(value: StorefrontConfig) {
  window.dispatchEvent(new CustomEvent(storefrontUpdatedEvent, { detail: value }));
  try { localStorage.setItem("pikaanghana_commerce_storefront_revision", crypto.randomUUID()); } catch { /* Focus and periodic refresh still work when storage is unavailable. */ }
}
export function StorefrontProvider({ children, initialConfig }: { children: ReactNode; initialConfig?: StorefrontConfig | null }) {
  const [config, setConfig] = useState<StorefrontConfig>(() => ({ ...defaultStorefrontConfig, ...initialConfig, settingsLoaded: Boolean(initialConfig) }));
  useEffect(() => {
    let active = true, sequence = 0;
    const load = async () => {
      const request = ++sequence;
      try {
        const value = await commerceApi<StorefrontConfig>("/api/v1/storefront/config");
        if (active && request === sequence) setConfig({ ...defaultStorefrontConfig, ...value, settingsLoaded: true });
      } catch { /* Keep the last published settings during temporary failures. */ }
    };
    const updated = (event: Event) => {
      ++sequence;
      setConfig({ ...defaultStorefrontConfig, ...(event as CustomEvent<StorefrontConfig>).detail, settingsLoaded: true });
    };
    void load();
    window.addEventListener("focus", load);
    window.addEventListener(storefrontUpdatedEvent, updated);
    const storage = (event: StorageEvent) => { if (event.key === "pikaanghana_commerce_storefront_revision") void load(); };
    window.addEventListener("storage", storage);
    const refresh = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 30_000);
    return () => { active = false; clearInterval(refresh); window.removeEventListener("storage", storage); window.removeEventListener("focus", load); window.removeEventListener(storefrontUpdatedEvent, updated); };
  }, [initialConfig]);
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--store-primary", config.primaryColor);
    root.style.setProperty("--store-accent", config.accentColor);
    root.style.setProperty("--store-background", config.backgroundColor);
    root.lang = config.locale;
    for (const rel of ["icon", "apple-touch-icon"]) {
      const icon = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
      icon?.setAttribute("href", config.faviconUrl || "/favicon.svg");
      icon?.removeAttribute("type");
    }
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", config.primaryColor);
  }, [config]);
  return <StorefrontProviderContext.Provider value={true}><StorefrontContext.Provider value={config}>{children}</StorefrontContext.Provider></StorefrontProviderContext.Provider>;
}
export const useStorefrontConfig = () => useContext(StorefrontContext);
export const useHasStorefrontProvider = () => useContext(StorefrontProviderContext);
export function StoreBrand({ footer = false }: { footer?: boolean }) {
  const config = useStorefrontConfig();
  const url = footer ? config.footerLogoUrl || config.logoUrl : config.logoUrl;
  return <Link to="/" className={`brand${footer ? " footer-brand" : ""}`}>
    {url && url !== "/favicon.svg" ? <img key={url} src={url} alt="" /> : null}
    <span>{config.storeName}</span>
  </Link>;
}
