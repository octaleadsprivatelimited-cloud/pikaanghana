import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { commerceApi, CommerceApiError } from "@/lib/commerce-api";
import { localCampaignHost } from "@/lib/local-campaign-tracking";
import "@/components/portal/trade-workspace.css";

type Offer = { expectedOn: string; maximum: number };
export function useProductRetailBackorderOptions(productId?: string) {
  const [data, setData] = useState<{ productId: string; ids: string[] }>();
  useEffect(() => {
    if (!productId || !localCampaignHost()) return;
    const controller = new AbortController();
    void commerceApi<string[]>(`/api/v1/storefront/retail-backorders/products/${productId}`, { signal: controller.signal })
      .then(ids => { if (!controller.signal.aborted) setData({ productId, ids }); }).catch(() => {});
    return () => controller.abort();
  }, [productId]);
  return data?.productId === productId ? data?.ids ?? [] : [];
}
export function ProductRetailBackorder({ variantId }: { variantId: string }) {
  const [offer, setOffer] = useState<Offer>();
  const [failure, setFailure] = useState("");
  const [requested, setRequested] = useState(false);
  const [key, setKey] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [needSignIn, setNeedSignIn] = useState(false);
  useEffect(() => {
    if (!localCampaignHost()) return;
    const controller = new AbortController();
    void commerceApi<Offer | null>(`/api/v1/storefront/retail-backorders/${variantId}`, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted && data) setOffer(data); }).catch(() => {});
    return () => controller.abort();
  }, [variantId]);
  if (!offer) return null;
  return <section className="trade-block trade-workspace" aria-label="Backorder availability">
    <h3>Request a backorder</h3>
    <p>Expected availability {offer.expectedOn}. Checkout opens after stock arrives.</p>
    {failure && <p role="alert">{failure}</p>}
    {needSignIn && <Link to="/login" className="trade-link">Sign in to request a backorder</Link>}
    {requested ? <p role="status">Backorder requested. <Link to="/account">Track it in My account</Link>.</p> :
      <form className="trade-form" onSubmit={event => {
        event.preventDefault(); if (busy) return;
        const quantity = Number(new FormData(event.currentTarget).get("quantity"));
        const requestId = key ?? crypto.randomUUID(); setKey(requestId); setBusy(true); setFailure(""); setNeedSignIn(false);
        void commerceApi("/api/v1/account/retail-backorders", { method: "POST", body: JSON.stringify({ variantId, quantity, requestId }) })
          .then(() => setRequested(true)).catch(reason => {
            if (reason instanceof CommerceApiError && reason.status === 401) setNeedSignIn(true);
            else setFailure(reason instanceof Error ? reason.message : "Could not request this backorder.");
          }).finally(() => setBusy(false));
      }}><label>Units requested<input name="quantity" type="number" min="1" max={offer.maximum} defaultValue="1" required disabled={busy} onChange={() => setKey(undefined)} /></label>
        <button type="submit" className="trade-primary" disabled={busy}>Request backorder</button></form>}
  </section>;
}
