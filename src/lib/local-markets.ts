import { useEffect, useSyncExternalStore } from "react";
import { commerceApi } from "./commerce-api";
import { localJournalAvailable } from "./content-page";
import { appendCatalogMarket, findMarketPreview, isMarketCountry, localMarketChanged, localMarketPreferenceCookie, marketFromPreviewHost,
  marketPaths, marketPreferenceFromCookie, type MarketCountry, type StoreMarket } from "../../commerce-api/src/local-market-contract";

const storageKey = "pikaanghana:selected-market";
const noMarkets: StoreMarket[] = [];
let markets = noMarkets, choice: MarketCountry | undefined, pending: Promise<void> | undefined, refreshedAt = 0;
const watchers = new Set<() => void>();
const publish = () => watchers.forEach(watch => watch());
function preference() {
  try {
    const candidate = localStorage.getItem(storageKey);
    return isMarketCountry(candidate) ? candidate : marketPreferenceFromCookie(document.cookie);
  } catch { return choice; }
}
function subscribe(watch: () => void) {
  watchers.add(watch);
  return () => { watchers.delete(watch); };
}
function readActive() {
  return findMarketPreview(window.location.hostname, markets) ?? markets.find(market => market.country === choice);
}
function reload() {
  if (!localJournalAvailable() || pending || Date.now() - refreshedAt < 30_000) return;
  choice = preference();
  pending = commerceApi<StoreMarket[]>(marketPaths.storefront).then(next => {
    markets = next;
    refreshedAt = Date.now();
    publish();
  }).catch(() => {
    markets = noMarkets;
    publish();
  }).finally(() => { pending = undefined; });
}
function focus() { reload(); }
function storage(event: StorageEvent) {
  if (event.key !== storageKey) return;
  choice = preference();
  publish();
  window.dispatchEvent(new Event(localMarketChanged));
}
export function refreshLocalMarkets() { refreshedAt = 0; reload(); }
export function selectLocalMarket(country?: string) {
  const selected = markets.find(market => market.country === country);
  choice = selected?.country;
  try {
    if (choice) localStorage.setItem(storageKey, choice);
    else localStorage.removeItem(storageKey);
  } catch { /* Choosing a market still applies within this page. */ }
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${localMarketPreferenceCookie}=${choice ?? ""}; Path=/; SameSite=Lax; Max-Age=${choice ? 2_592_000 : 0}${secure}`;
  publish();
  window.dispatchEvent(new Event(localMarketChanged));
}
export function localCatalogPath(path: string) {
  if (!localJournalAvailable() || typeof window === "undefined") return path;
  return appendCatalogMarket(path, marketFromPreviewHost(window.location.hostname) ?? choice ?? preference());
}
export function useLocalMarkets() {
  useEffect(reload, []);
  return useSyncExternalStore(subscribe, () => markets, () => noMarkets);
}
export function useMarketPreview() {
  const available = useLocalMarkets();
  return typeof window === "undefined" ? undefined : findMarketPreview(window.location.hostname, available);
}
export function useActiveMarket() {
  useEffect(reload, []);
  return useSyncExternalStore(subscribe, readActive, () => undefined);
}
export function useMarketRefresh() {
  useEffect(() => {
    window.addEventListener("focus", focus);
    window.addEventListener("storage", storage);
    return () => { window.removeEventListener("focus", focus); window.removeEventListener("storage", storage); };
  }, []);
}
