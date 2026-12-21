import { createContext, useContext, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { commerceApi } from "./commerce-api";
import { storefrontPreview } from "./storefront-preview";
import type { StoreTheme } from "../../commerce-api/src/store-theme-contract";
import { parseThemeCode } from "../../commerce-api/src/theme-code-contract";

export const themePublicPath = "/api/v1/storefront/theme";
export const themeAdminPath = "/api/v1/admin/content/theme";
export const themeChangeKey = "pikaanghana:theme-published";
const StoreThemeContext = createContext<StoreTheme | null>(null);

export async function loadStoreTheme(): Promise<StoreTheme | null> {
  if (storefrontPreview) return null;
  if (import.meta.env.SSR) return (await import("./public-theme-reader")).readPublicTheme();
  return commerceApi<StoreTheme | null>(themePublicPath).catch(() => null);
}

export function StoreThemeProvider({ children, initial }: { children: ReactNode; initial: StoreTheme | null }) {
  const [theme, setTheme] = useState(initial);
  useEffect(() => {
    if (storefrontPreview) return;
    setTheme(initial);
    let revision = 0, active = true;
    const refresh = async () => {
      const pending = ++revision;
      try {
        const current = await commerceApi<StoreTheme | null>(themePublicPath);
        if (active && revision === pending) setTheme(current);
      } catch { /* Keep the last successful publication. */ }
    };
    const onStorage = (event: StorageEvent) => { if (event.key === themeChangeKey) void refresh(); };
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", refresh);
    };
  }, [initial]);
  return <StoreThemeContext.Provider value={theme}>{children}</StoreThemeContext.Provider>;
}

export const useStoreTheme = () => useContext(StoreThemeContext);

export function storeThemeDesign(theme: StoreTheme | null) {
  const design = theme?.design;
  const code = theme?.code && parseThemeCode(theme.code);
  return design ? {
    "data-theme-headings": design.headings,
    "data-theme-body": design.body,
    "data-theme-buttons": design.buttons,
    "data-theme-density": design.density,
    "data-theme-product": design.product,
    "data-theme-collections": design.collections,
    "data-theme-cart": design.cart,
    "data-theme-search": design.search,
    "data-theme-code-reveal": code ? code.reveal : undefined,
    "data-theme-code-images": code ? code.images : undefined,
    "data-theme-code-radius": code && code.values.radius ? "" : undefined,
    "data-theme-code-padding": code && code.values.padding ? "" : undefined,
    style: {
      ...(design.accent ? { "--store-accent": design.accent } : {}),
      ...(design.background ? { "--store-background": design.background } : {}),
      ...(code && {
        "--theme-block-radius": code.values.radius,
        "--theme-block-padding": code.values.padding,
        "--theme-block-leading": code.values.lineHeight,
        "--theme-block-tracking": code.values.letterSpacing,
        "--theme-block-quote-width": code.values.quoteWidth,
      }),
    } as CSSProperties,
  } : {};
}
