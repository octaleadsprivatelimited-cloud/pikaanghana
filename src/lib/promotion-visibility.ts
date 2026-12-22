export function canShowOfferOnPath(pathname: string) {
  return pathname === "/" || pathname === "/shop" || /^\/product\/[^/]+\/?$/.test(pathname);
}

export function popupFrequencyAllows(frequency: "ONCE" | "DAILY" | "EVERY_VISIT", seen: string | null, now = Date.now()) {
  if (frequency === "EVERY_VISIT" || !seen) return true;
  if (frequency === "ONCE") return false;
  const timestamp = Number(seen);
  return !Number.isFinite(timestamp) || now - timestamp >= 86400000;
}

export type PopupPage = "ALL" | "HOME" | "SHOP" | "PRODUCT" | "CART" | "SALE" | "LANDING";

export function popupTargets(pathname: string, pages?: PopupPage[]) {
  if (!pages?.length) return canShowOfferOnPath(pathname);
  const path = pathname.replace(/\/$/, "") || "/";
  if (path === "/cart") return pages.includes("CART");
  const page = path === "/" ? "HOME" : path === "/shop" ? "SHOP" :
    path === "/sale" ? "SALE" : /^\/lp\/[^/]+$/.test(path) ? "LANDING" :
    /^\/product\/[^/]+$/.test(path) ? "PRODUCT" : null;
  return !!page && (pages.includes("ALL") || pages.includes(page));
}
