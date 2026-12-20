/** Catalog/API amounts are INR major units before GST, never paise. */
export function priceIncludingTax(basePrice: number, taxRate = 0, priceIncludesTax = false) {
  const tax = Math.round(basePrice * taxRate) / 100;
  if (priceIncludesTax) return basePrice;
  return Math.round((basePrice + tax) * 100) / 100;
}
