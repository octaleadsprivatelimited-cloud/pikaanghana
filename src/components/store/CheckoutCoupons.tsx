import { useEffect, useState } from "react";
import { money } from "@/data/commerce";
import { commerceApi } from "@/lib/commerce-api";
import "./checkout-coupons.css";

type Offer = {
  code: string; type: "PERCENTAGE" | "FIXED_AMOUNT" | "FREE_SHIPPING" | "BUY_X_GET_Y";
  value: number; minimumSpend: number; minimumQuantity?: number; maximumDiscount?: number;
  endsAt: number; buyQuantity?: number; rewardQuantity?: number; firstOrderOnly?: boolean;
  usageLimit?: number; remaining: number | null; perUserLimit: number; accountRemaining: number | null;
  reason: string; savings: number;
};

function offerLabel(offer: Offer) {
  switch (offer.type) {
    case "FREE_SHIPPING": return "Free delivery";
    case "PERCENTAGE": return offer.value + "% off";
    case "FIXED_AMOUNT": return money(offer.value) + " off";
    case "BUY_X_GET_Y": return `Buy ${offer.buyQuantity}, get ${offer.rewardQuantity} at ${offer.value}% off`;
  }
}

type Line = { variant?: { id: string } | null; entry: { quantity: number }; unresolved?: boolean };
export function CheckoutCoupons({ lines, applied, disabled, apply }: {
  lines: Line[]; applied?: string; disabled: boolean; apply: (code: string) => void;
}) {
  const body = lines.length && lines.every(line => line.variant && !line.unresolved)
    ? JSON.stringify({ lines: lines.map(line => ({ variantId: line.variant!.id, quantity: line.entry.quantity })) }) : "";
  const [offers, setOffers] = useState<Offer[]>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!body) return;
    const controller = new AbortController();
    setOffers(undefined);
    setError(false);
    commerceApi<Offer[]>("/api/v1/coupons/available", { method: "POST", body, signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setOffers(data); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [body, retry]);
  if (!body) return null;
  if (error) return <div className="checkout-coupons">Offers unavailable. <button type="button" onClick={() => setRetry(x => x + 1)}>Retry</button></div>;
  if (!offers) return <small role="status">Checking offers…</small>;
  if (!offers.length) return <small>No public coupons available right now.</small>;
  return <section className="checkout-coupons" aria-label="Active coupons">
    {offers.map(o => (
      <button type="button" key={o.code} className="coupon-offer"
        disabled={disabled || !!applied || !!o.reason}
        title={o.reason || (applied === o.code ? "Applied" : "Apply " + o.code)}
        aria-label={applied === o.code ? o.code + " applied" : "Apply " + o.code}
        aria-pressed={applied === o.code}
        onClick={() => apply(o.code)}>
        <strong>{o.code}</strong>
        <span>{o.savings > 0 ? money(o.savings) + " off" : offerLabel(o)}</span>
      </button>
    ))}
  </section>;
}
