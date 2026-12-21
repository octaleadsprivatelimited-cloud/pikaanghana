import { formatDisplayPrice, selectDisplayCurrency, useDisplayPrices, type DisplayCurrency } from "@/lib/local-display-prices";

export function DisplayCurrencySelector() {
  const { currency, book, market } = useDisplayPrices();
  if (!book.currencies.length) return null;
  return <label className="storefront-language-selector">Display currency
    <select value={currency} disabled={Boolean(market)} onChange={event => selectDisplayCurrency(event.target.value as DisplayCurrency)}>
      <option value="INR">INR</option>
      {book.currencies.map(code => <option key={code}>{code}</option>)}
    </select>
    <small>Orders are charged in INR.</small>
  </label>;
}
export function AdditionalDisplayPrice({ variantId }: { variantId?: string }) {
  const { currency, book } = useDisplayPrices();
  const quote = book.quotes.find(row => row.variantId === variantId && row.currency === currency);
  return quote ? <small className="local-display-price">{formatDisplayPrice(currency, quote.amountMinor)} display price</small> : null;
}
