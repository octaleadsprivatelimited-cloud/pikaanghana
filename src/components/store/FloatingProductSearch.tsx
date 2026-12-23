import { productPath } from "@/lib/product-url";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowRight, Search, X } from "lucide-react";
import { commerceApi, type ApiSearchSuggestion } from "@/lib/commerce-api";
import { priceIncludingTax } from "@/lib/catalog-price";
import { money } from "@/data/commerce";
import { clearSearchHistory, normalizedSearch, readSearchHistory, recordPopularSearch, storeSearchHistory, useCatalogSearchRules } from "@/lib/catalog-search";
import { localCatalogPath, useActiveMarket } from "@/lib/local-markets";

export function FloatingProductSearch({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<ApiSearchSuggestion[]>([]);
  const [resolved, setResolved] = useState("");
  const [error, setError] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const searchRules = useCatalogSearchRules();
  const market = useActiveMarket();
  const input = useRef<HTMLInputElement>(null);

  const value = query.trim();
  const loading = value.length >= 2 && resolved !== value;
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    if (!open) return;
    opener.current = document.querySelector(".header-search-action[aria-expanded=true]");
    setHistory(readSearchHistory());
    setResolved("");
    const header = opener.current?.closest("header");
    const surface = panel.current;
    if (!header || !surface) return;
    const position = () => {
      const top = Math.ceil(header.getBoundingClientRect().bottom) + 10;
      surface.style.setProperty("--search-top", Math.max(10, top) + "px");
      const viewport = window.visualViewport;
      surface.style.setProperty("--search-bottom", (viewport ? viewport.height + viewport.offsetTop : window.innerHeight) + "px");
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(header);
    if (header.previousElementSibling) observer.observe(header.previousElementSibling);
    window.addEventListener("scroll", position, { passive: true });
    window.visualViewport?.addEventListener("resize", position);
    window.visualViewport?.addEventListener("scroll", position);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", position);
      window.visualViewport?.removeEventListener("resize", position);
      window.visualViewport?.removeEventListener("scroll", position);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (value.length < 2) {
      setSuggestions([]);
      setResolved("");
      setError("");
      return;
    }
    const controller = new AbortController();
    setResolved("");
    setError("");
    const timer = window.setTimeout(() => {
      commerceApi<ApiSearchSuggestion[]>(
        localCatalogPath(`/api/v1/search/suggestions?q=${encodeURIComponent(value)}`),
        { signal: controller.signal },
      )
        .then(next => { if (!controller.signal.aborted) setSuggestions(next); })
        .catch((requestError: unknown) => {
          if (controller.signal.aborted) return;
          if (requestError instanceof DOMException && requestError.name === "AbortError") return;
          setSuggestions([]);
          setError("Suggestions are temporarily unavailable. You can still search the shop.");
        })
        .finally(() => {
          if (!controller.signal.aborted) setResolved(value);
        });
    }, 150);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [market?.country, open, value]);


  const targetFor = (value: string) => searchRules.redirects.find(rule => rule.term === normalizedSearch(value))?.path || `/shop?q=${encodeURIComponent(value)}`;
  const remember = (value: string) => { storeSearchHistory(value); recordPopularSearch(value); setHistory(readSearchHistory()); };
  return (
    <Dialog.Root open={open} onOpenChange={next => { if (!next) onClose(); }}>
      <Dialog.Overlay className="search-float-backdrop" />
      <Dialog.Content ref={panel} className="search-panel" aria-describedby={undefined}
        onOpenAutoFocus={event => {
          event.preventDefault();
          input.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          opener.current?.focus({ preventScroll: true });
        }}>
        <Dialog.Title className="sr-only">Search products</Dialog.Title>
        <form
          className="search-bar search-float"
          role="search"
          aria-label="Product search"
          onSubmit={(event) => {
            event.preventDefault();
            const value = query.trim();
            if (value) { remember(value); window.location.assign(targetFor(value)); }
          }}
        >
          <Search aria-hidden="true" />
          <input ref={input} enterKeyHint="search" aria-label="Search products" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search products…" />
          <button type="submit" aria-label="Submit search" disabled={!query.trim()}><ArrowRight /></button>
          <button type="button" aria-label="Close search" onClick={onClose}><X /></button>
        </form>
        {query.trim().length < 2 && (history.length > 0 || searchRules.popular.length > 0) && <div className="search-float-results">
          {history.length > 0 && <section className="search-result-state"><strong>Recent searches</strong>{history.map(term => <a key={term} href={targetFor(term)} onClick={() => remember(term)}>{term}</a>)}
            <button type="button" onClick={() => { clearSearchHistory(); setHistory([]); }}>Clear recent searches</button></section>}
          {searchRules.popular.length > 0 && <section className="search-result-state"><strong>Popular searches</strong>{searchRules.popular.map(term => <a key={term} href={targetFor(term)} onClick={() => remember(term)}>{term}</a>)}</section>}
        </div>}
        {query.trim().length >= 2 && (
          <div className="search-float-results" aria-live="polite" aria-busy={loading}>
            {loading && <div className="search-loading" role="status">
              <span className="sr-only">Finding products…</span>
              <span aria-hidden="true" /><span aria-hidden="true" />
            </div>}
            {!loading && error && <p className="search-result-state search-result-error">{error}</p>}
            {!loading && !error && suggestions.length === 0 && (
              <p className="search-result-state">No matching products found.</p>
            )}
            {!loading && suggestions.map((suggestion) => (
              <a key={suggestion.id} href={productPath(suggestion)} onClick={onClose}>
                <span className="search-result-thumb">
                  {suggestion.image ? <img src={suggestion.image} alt="" loading="lazy" decoding="async" /> : <Search aria-hidden="true" />}
                </span>
                <span><strong>{suggestion.name}</strong><small>{suggestion.category}</small></span>
                <b>{money(priceIncludingTax(suggestion.price, suggestion.taxRate, suggestion.priceIncludesTax))}</b>
              </a>
            ))}
            <a className="search-view-all" href={targetFor(query.trim())} onClick={() => { remember(query); onClose(); }}>
              View all results <ArrowRight aria-hidden="true" />
            </a>
          </div>
        )}
      </Dialog.Content>
    </Dialog.Root>
  );
}
