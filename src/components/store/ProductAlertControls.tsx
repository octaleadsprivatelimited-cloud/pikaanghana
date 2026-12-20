import { useEffect, useState, type FormEvent } from "react";
import { commerceApi, CommerceApiError } from "@/lib/commerce-api";
import { localCampaignHost } from "@/lib/local-campaign-tracking";
import { money } from "@/data/commerce";

export function ProductAlertControls({ variantId, available, currentPrice }: { variantId: string; available: boolean; currentPrice: number }) {
  const [shown, setShown] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [price, setPrice] = useState("");
  useEffect(() => { setShown(localCampaignHost()); }, []);
  if (!shown) return null;
  const subscribe = async (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    setBusy(true);
    setFeedback("");
    try {
      await commerceApi("/api/v1/account/product-alerts", { method: "POST", body: JSON.stringify({
        variantId, kind: event ? "PRICE_DROP" : "BACK_IN_STOCK", thresholdMinor: event ? Math.round(Number(price) * 100) : undefined,
      }) });
      setFeedback("Alert saved. Updates appear under Notifications in your account.");
    } catch (reason) {
      setFeedback(reason instanceof CommerceApiError && reason.status === 401 ? "Sign in to create a product alert." : reason instanceof Error ? reason.message : "The alert couldn't be saved.");
    } finally { setBusy(false); }
  };
  return <section aria-label="Product alerts">
    {!available && <button className="secondary" type="button" disabled={busy} onClick={() => void subscribe()}>Notify me when back in stock</button>}
    {currentPrice > 0.01 && <button className="secondary" type="button" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>Set a price alert</button>}
    {expanded && <form onSubmit={event => void subscribe(event)}>
      <label>Notify me at or below <input type="number" min="0.01" max={Math.round(currentPrice * 100 - 1) / 100} step="0.01" value={price} onChange={event => setPrice(event.target.value)} required /></label>
      <small>Current price {money(currentPrice)}</small>
      <button className="secondary" type="submit" disabled={busy}>Save price alert</button>
    </form>}
    {feedback && <p role="status">{feedback}</p>}
  </section>;
}
