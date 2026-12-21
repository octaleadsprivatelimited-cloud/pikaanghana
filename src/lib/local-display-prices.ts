import { useEffect, useSyncExternalStore } from "react";
import { commerceApi } from "./commerce-api";
import { localJournalAvailable } from "./content-page";
import { useActiveMarket } from "./local-markets";
import { marketCurrencies } from "../../commerce-api/src/local-market-contract";

export const displayCurrencies = marketCurrencies;
export type DisplayCurrency = typeof displayCurrencies[number];
type Quote = { variantId: string; currency: Exclude<DisplayCurrency, "INR">; amountMinor: number };
export type DisplayPriceBook = { defaultCurrency: DisplayCurrency; currencies: DisplayCurrency[]; quotes: Quote[] };
const empty: DisplayPriceBook = { defaultCurrency: "INR", currencies: [], quotes: [] };
let book = empty;
let currency: DisplayCurrency | undefined;
let pending: Promise<void> | undefined;
let publishedAt = 0;
const listeners = new Set<() => void>();
const storageKey = "pikaanghana:display-currency";
function publish() { listeners.forEach(listener => listener()); }
function preference() {
  try {
    const value = localStorage.getItem(storageKey);
    return displayCurrencies.find(option => option === value);
  } catch { return undefined; }
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function load() {
  if (!localJournalAvailable() || pending || Date.now() - publishedAt < 30_000) return;
  currency = preference();
  pending = commerceApi<DisplayPriceBook>("/api/v1/storefront/local-price-book").then(data => {
    book = data;
    publishedAt = Date.now();
    publish();
  }).catch(() => {}).finally(() => { pending = undefined; });
}
export function refreshLocalDisplayPrices() { publishedAt = 0; load(); }
export function selectDisplayCurrency(next: DisplayCurrency) {
  currency = next;
  try { localStorage.setItem(storageKey, next); } catch { /* Browser preferences are optional. */ }
  publish();
}
function selected(): DisplayCurrency {
  const wanted = currency ?? book.defaultCurrency;
  return book.currencies.includes(wanted) ? wanted : "INR";
}
export function useDisplayPrices() {
  useEffect(load, []);
  const market = useActiveMarket();
  const currentBook = useSyncExternalStore(subscribe, () => book, () => empty);
  const preferred = useSyncExternalStore(subscribe, selected, () => "INR" as const);
  const currency = market ? currentBook.currencies.includes(market.currency) ? market.currency : "INR" : preferred;
  return { book: currentBook, currency, market };
}
export function formatDisplayPrice(currency: DisplayCurrency, amountMinor: number) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency, currencyDisplay: "code" }).format(amountMinor / 100);
}
