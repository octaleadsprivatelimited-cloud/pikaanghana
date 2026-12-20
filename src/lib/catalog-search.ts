import { useEffect, useState } from "react";
import { commerceApi } from "./commerce-api";
import { storefrontPreview } from "./storefront-preview";
import { readAnalyticsConsent } from "./analytics";
import type { SearchRules } from "../../commerce-api/src/catalog-search-rules";

const defaultRules: SearchRules = { synonyms: [], redirects: [], featured: [], popular: [] };
const historyKey = "pikaanghana-recent-catalog-searches";
export const normalizedSearch = (value: string) => value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
export function useCatalogSearchRules() {
  const [rules, setRules] = useState(defaultRules);
  useEffect(() => {
    if (storefrontPreview) return;
    let active = true;
    void commerceApi<SearchRules>("/api/v1/storefront/search-rules").then(value => { if (active) setRules(value); }).catch(() => {});
    return () => { active = false; };
  }, []);
  return rules;
}

export function readSearchHistory() {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(historyKey) || "[]");
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.length <= 80).slice(0, 8) : [];
  } catch { return []; }
}
export function storeSearchHistory(text: string) {
  const value = normalizedSearch(text).slice(0, 80);
  if (!/^[\p{L}\p{M}0-9 &'-]{2,80}$/u.test(value) || /\d{6,}/.test(value)) return;
  try { sessionStorage.setItem(historyKey, JSON.stringify([value, ...readSearchHistory().filter(term => term !== value)].slice(0, 8))); } catch { /* Searches work without browser storage. */ }
}
export function clearSearchHistory() {
  try { sessionStorage.removeItem(historyKey); } catch { /* Already unavailable. */ }
}

export function recordPopularSearch(text: string) {
  const query = normalizedSearch(text);
  if (storefrontPreview || typeof window === "undefined" || !["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname) ||
      !readAnalyticsConsent()?.analytics || !/^[\p{L}\p{M}0-9 &'-]{2,80}$/u.test(query) || /\d{6,}/.test(query)) return;
  try {
    const key = "pikaanghana-search-visitor";
    const visitor = sessionStorage.getItem(key) || crypto.randomUUID();
    sessionStorage.setItem(key, visitor);
    void fetch("/api/v1/storefront/search-activity", {
      method: "POST", credentials: "omit", referrerPolicy: "no-referrer", keepalive: true,
      headers: { "content-type": "application/json" }, body: JSON.stringify({ query, visitor }),
    }).catch(() => {});
  } catch { /* Search stays available when storage is disabled. */ }
}
