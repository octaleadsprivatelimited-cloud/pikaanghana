import { useState } from "react";
import { commerceApi } from "@/lib/commerce-api";
import { useStorefrontConfig } from "@/lib/storefront-config";
import type { DeliveryKind } from "../../../commerce-api/src/delivery-service-contract";

type Result = { available: boolean; rates: Array<{ service: string; label: string; etaDays: number; etaMinDays?: number; fulfillment?: DeliveryKind }> };

export function ProductDeliveryEstimate({ productId, variantId, quantity = 1, selectionRequired }: { productId: string; variantId?: string; quantity?: number; selectionRequired: boolean }) {
  const storefront = useStorefrontConfig();
  const [postalCode, setPostalCode] = useState("");
  const [city, setCity] = useState(""), [state, setState] = useState("");
  const [quote, setQuote] = useState<{ key: string; data?: Result; error?: string }>();
  const [pending, setPending] = useState(false);
  const key = JSON.stringify([productId, variantId, quantity, postalCode, city, state]);
  const result = quote?.key === key ? quote : undefined;
  async function estimate() {
    if (pending || selectionRequired || !/^[1-9]\d{5}$/.test(postalCode)) return;
    setPending(true); setQuote(undefined);
    try {
      const query = new URLSearchParams({ postalCode, quantity: String(quantity), ...(variantId ? { variantId } : {}), ...(city.trim() && { city: city.trim() }), ...(state.trim() && { state: state.trim() }) });
      setQuote({ key, data: await commerceApi<Result>(`/api/v1/products/${encodeURIComponent(productId)}/delivery-estimate?${query}`) });
    } catch { setQuote({ key, error: "Delivery estimates are currently unavailable. Please try again." }); }
    finally { setPending(false); }
  }
  return <form className="product-delivery-estimate" onSubmit={event => { event.preventDefault(); void estimate(); }}>
    <label>Delivery PIN code<input inputMode="numeric" autoComplete="postal-code" required pattern="[1-9][0-9]{5}" maxLength={6} value={postalCode} onChange={event => setPostalCode(event.target.value.replace(/\D/g, ""))} /></label>
    {storefront.configuredDeliveryHasRegionalServices && <details><summary>City and state for local services</summary><label>City<input autoComplete="address-level2" maxLength={100} value={city} onChange={event => setCity(event.target.value)} /></label><label>State<input autoComplete="address-level1" maxLength={100} value={state} onChange={event => setState(event.target.value)} /></label></details>}
    <button className="primary" type="submit" disabled={pending || selectionRequired}>{pending ? "Checking…" : "Check delivery"}</button>
    <div role="status">{selectionRequired && "Choose a product option to check delivery."}{result?.error}
      {result?.data && (result.data.available ? <ul>{result.data.rates.map(rate => <li key={rate.service}>{rate.label}: {rate.fulfillment === "PICKUP" ? "Store pickup" : rate.etaDays === 0 ? "Same day" : `${rate.etaMinDays && rate.etaMinDays !== rate.etaDays ? `${rate.etaMinDays}–` : ""}${rate.etaDays} ${rate.etaDays === 1 ? "day" : "days"}`}</li>)}</ul> : <p>Delivery is unavailable for this product option and location.</p>)}
    </div>
  </form>;
}
