import { useEffect, useState } from "react";
import { commerceApi } from "@/lib/commerce-api";
import { localCampaignHost } from "@/lib/local-campaign-tracking";
import { money } from "@/data/commerce";
import type { CampaignPreviewDto } from "../../../commerce-api/src/local-campaigns-contract";

type Alert = { id: string; kind: "BACK_IN_STOCK" | "PRICE_DROP"; title: string; thresholdMinor: number | null; href: string | null; triggeredAt: string | null };
function useLocalList<T>(path: string) {
  const [items, setItems] = useState<T[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!localCampaignHost()) return;
    let active = true;
    void commerceApi<T[]>(path).then(data => { if (active) setItems(data); }).catch(() => {});
    return () => { active = false; };
  }, [path]);
  return { items, setItems, error, setError };
}

export function CustomerCampaigns() {
  const { items, setItems, error, setError } = useLocalList<CampaignPreviewDto>("/api/v1/account/campaigns");
  const [view, setView] = useState<CampaignPreviewDto>();
  const [busy, setBusy] = useState(false);
  if (!items?.length) return null;
  const open = async (item: CampaignPreviewDto) => {
    setBusy(true);
    setError("");
    try {
      const next = await commerceApi<CampaignPreviewDto>(`/api/v1/account/campaigns/${item.id}/view`, { method: "POST" });
      setItems(previous => previous?.map(row => row.id === next.id ? next : row));
      setView(next);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not open the campaign."); }
    finally { setBusy(false); }
  };
  return <section aria-label="Campaign previews">
    <h3>Campaign previews</h3>
    {error && <p role="alert">{error}</p>}
    <ul>{items.map(item => <li key={item.id}>
      <button className="secondary" type="button" onClick={() => void open(item)} disabled={busy}>{item.subject} · {item.channel} preview{item.viewed ? "" : " · New"}</button>
    </li>)}</ul>
    {view && <article aria-label="Selected campaign">
      <h4>{view.subject}</h4><p style={{ whiteSpace: "pre-line" }}>{view.body}</p>
      <a href={view.href} referrerPolicy="no-referrer">{view.callToAction}</a>
    </article>}
  </section>;
}

export function CustomerProductAlerts() {
  const { items, setItems, error, setError } = useLocalList<Alert>("/api/v1/account/product-alerts");
  const [busy, setBusy] = useState("");
  const remove = async (item: Alert) => {
    setBusy(item.id);
    setError("");
    try {
      await commerceApi(`/api/v1/account/product-alerts/${item.id}`, { method: "DELETE" });
      setItems(previous => previous?.filter(row => row.id !== item.id));
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not remove this alert."); }
    finally { setBusy(""); }
  };
  if (!items) return null;
  return <section aria-label="Product alerts">
    <h3>Product alerts</h3>
    {error && <p role="alert">{error}</p>}
    {!items.length && <p>Set an alert from a product page to follow a sold-out option or a target price.</p>}
    <ul>{items.map(item => <li key={item.id}>
      {item.href ? <a href={item.href}>{item.title}</a> : item.title}
      {" · "}{item.kind === "PRICE_DROP" && item.thresholdMinor ? `Price alert at ${money(item.thresholdMinor / 100)}` : "Stock alert"}
      {" · "}{item.triggeredAt ? "Notified" : "Watching"}{" "}
      <button className="secondary" type="button" onClick={() => void remove(item)} disabled={!!busy}>Remove alert</button>
    </li>)}</ul>
  </section>;
}
