import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { commerceApi } from "@/lib/commerce-api";
import { localJournalAvailable } from "@/lib/content-page";
import { displayCurrencies, formatDisplayPrice, refreshLocalDisplayPrices, type DisplayCurrency } from "@/lib/local-display-prices";
import "./admin-commerce-evidence.css";
import { AdminLocalMarkets } from "./AdminLocalMarkets";

type Book = { revision: number; defaultCurrency: DisplayCurrency; quotes: { variantId: string; sku: string; currency: Exclude<DisplayCurrency, "INR">; amountMinor: number }[] };
const endpoint = "/api/v1/admin/local-price-book";
export function AdminLocalPriceBook() {
  const [book, setBook] = useState<Book>();
  const [busy, setBusy] = useState(false);
  const [defaultCurrency, setDefaultCurrency] = useState<DisplayCurrency>("INR");
  const load = useCallback(async () => {
    const next = await commerceApi<Book>(endpoint);
    setDefaultCurrency(next.defaultCurrency);
    setBook(next);
  }, []);
  useEffect(() => { if (localJournalAvailable()) void load().catch(() => {}); }, [load]);
  if (!book) return <AdminLocalMarkets />;
  async function save(change?: { sku: string; currency: string; amountMinor: number } | { variantId: string; currency: string; amountMinor: null }) {
    if (!book || busy) return false;
    setBusy(true);
    try {
      await commerceApi(endpoint, { method: "PUT", body: JSON.stringify({ revision: book.revision, defaultCurrency, change }) });
      await load();
      refreshLocalDisplayPrices();
      toast.success("Display price book saved");
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Display prices could not be saved.");
      return false;
    } finally { setBusy(false); }
  }
  return <><details className="panel admin-commerce-evidence"><summary>Local display currencies</summary>
    <p>Set display prices per SKU. Checkout, refunds and reports use INR.</p>
    <label>Default display currency<select value={defaultCurrency} onChange={event => setDefaultCurrency(event.target.value as DisplayCurrency)}>
      {displayCurrencies.map(option => <option key={option}>{option}</option>)}
    </select></label>
    <button type="button" className="secondary" disabled={busy || defaultCurrency === book.defaultCurrency} onClick={() => void save()}>Save default</button>
    <form onSubmit={async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const fields = new FormData(form);
      const saved = await save({ sku: String(fields.get("sku")), currency: String(fields.get("currency")), amountMinor: Math.round(Number(fields.get("amount")) * 100) });
      if (saved) form.reset();
    }}>
      <label>Variant SKU<input name="sku" maxLength={100} required /></label>
      <label>Currency<select name="currency">{displayCurrencies.slice(1).map(option => <option key={option}>{option}</option>)}</select></label>
      <label>Display amount<input name="amount" type="number" min="0.01" max="1000000" step="0.01" required /></label>
      <button className="secondary" disabled={busy}>Save price</button>
    </form>
    <ul>{book.quotes.map(row => <li key={row.variantId + row.currency}>{row.sku} · {formatDisplayPrice(row.currency, row.amountMinor)}
      {" "}<button className="secondary" disabled={busy} onClick={() => void save({ variantId: row.variantId, currency: row.currency, amountMinor: null })}>Remove</button></li>)}</ul>
  </details><AdminLocalMarkets /></>;
}
