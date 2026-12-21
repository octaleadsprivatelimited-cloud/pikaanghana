import { useEffect } from "react";
import { readAnalyticsConsent } from "./analytics";
import { cartNoticeEvent } from "./cart-state";
import { commerceApi } from "./commerce-api";

export const localCampaignHost = () => typeof window !== "undefined" && ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
const storedToken = "pikaanghana_local_campaign";
const visitorKey = "pikaanghana_campaign_visitor";
const tracked = new Set<string>();

export function readLocalCampaignToken() {
  if (!localCampaignHost() || !readAnalyticsConsent()?.analytics) return undefined;
  try {
    const value = sessionStorage.getItem(storedToken);
    return value && /^[A-Za-z0-9._-]{30,400}$/.test(value) ? value : undefined;
  } catch { return undefined; }
}

export function useLocalCampaignTracking(pathname: string, search: string, analyticsEnabled: boolean) {
  useEffect(() => {
    if (!localCampaignHost()) return;
    const clear = () => {
      tracked.clear();
      try { sessionStorage.removeItem(storedToken); sessionStorage.removeItem(visitorKey); } catch { /* Optional browser storage may be disabled. */ }
    };
    if (analyticsEnabled && !readAnalyticsConsent()?.analytics) clear();
    const onConsent = () => { if (!readAnalyticsConsent()?.analytics) clear(); };
    window.addEventListener("pikaanghana:analytics-consent", onConsent);
    return () => window.removeEventListener("pikaanghana:analytics-consent", onConsent);
  }, [analyticsEnabled]);
  useEffect(() => {
    if (!localCampaignHost() || !analyticsEnabled || !/^\/(?:shop|cart|checkout|product\/[a-z0-9-]+|collections(?:\/[a-z0-9-]+)?)?$/.test(pathname)) return;
    const query = new URLSearchParams(search);
    const campaignId = query.get("utm_id"), source = query.get("utm_source"), medium = query.get("utm_medium"), tag = query.get("utm_campaign");
    const share = query.get("social");
    if (!campaignId || !source || !medium || !tag) return;
    let active = true;
    const eventKey = JSON.stringify([campaignId, source, medium, tag, share]);
    const record = async () => {
      if (!readAnalyticsConsent()?.analytics || tracked.has(eventKey)) return;
      tracked.add(eventKey);
      try {
        const visitorId = sessionStorage.getItem(visitorKey) || crypto.randomUUID();
        sessionStorage.setItem(visitorKey, visitorId);
        // This anonymous, same-origin POST deliberately excludes credentials and the original URL.
        const response = await fetch("/api/v1/storefront/campaign-visit", { method: "POST", credentials: "omit", referrerPolicy: "no-referrer",
          headers: { "content-type": "application/json" }, body: JSON.stringify({ campaignId, source, medium, tag, visitorId, ...(share && { share }) }) });
        if (!response.ok) { tracked.delete(eventKey); return; }
        const { data } = await response.json() as { data?: { token?: string } };
        if (active && data?.token && readAnalyticsConsent()?.analytics) sessionStorage.setItem(storedToken, data.token);
        else tracked.delete(eventKey);
      } catch { tracked.delete(eventKey); }
    };
    void record();
    const onConsent = () => { if (readAnalyticsConsent()?.analytics) void record(); };
    window.addEventListener("pikaanghana:analytics-consent", onConsent);
    return () => { active = false; window.removeEventListener("pikaanghana:analytics-consent", onConsent); };
  }, [pathname, search, analyticsEnabled]);
}

export function trackCampaignCheckoutStart() {
  if (localCampaignHost()) void commerceApi("/api/v1/account/campaigns/checkout-started", { method: "POST" }).catch(() => undefined);
}

export function useCampaignCartRecovery() {
  useEffect(() => {
    if (!localCampaignHost()) return;
    const hash = new URLSearchParams(location.hash.slice(1));
    const token = hash.get("campaign-recovery");
    if (!token) return;
    let active = true;
    void commerceApi<{ destination: string; trackingPath?: string }>("/api/v1/account/campaigns/recover", { method: "POST", body: JSON.stringify({ token }) }).then(result => {
      if (!active) return;
      window.history.replaceState(null, "", location.pathname + location.search);
      const trackingPath = result.trackingPath && readAnalyticsConsent()?.analytics && /^\/(?:cart|checkout)\?utm_id=/.test(result.trackingPath) ? result.trackingPath : undefined;
      if (result.destination === "/checkout" || trackingPath) location.assign(trackingPath ?? "/checkout");
      else window.dispatchEvent(new CustomEvent(cartNoticeEvent, { detail: { kind: "info", message: "Your saved shopping bag is ready." } }));
    }).catch(() => {
      if (!active) return;
      window.history.replaceState(null, "", location.pathname + location.search);
      window.dispatchEvent(new CustomEvent(cartNoticeEvent, { detail: { kind: "info", message: "The saved shopping bag has changed or this reminder is unavailable." } }));
    });
    return () => { active = false; };
  }, []);
}
