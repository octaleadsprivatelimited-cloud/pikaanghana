import { randomBytes } from "node:crypto";
import type express from "express";
import { AppError } from "./errors.js";
import { localCampaignsAllowed } from "./local-campaigns.js";
import { tagManagerActions, tagManagerChannel, tagManagerContainer, tagManagerFramePath, tagManagerSurfaces } from "./tag-manager-contract.js";
import { registerAnalyticsPreviewFrame } from "./analytics-preview-frame.js";

type Options = {
  container: () => string | undefined;
  environment: string;
  databaseUrl: string;
  limit: (count: number, windowMs: number) => express.RequestHandler;
};

const google = "https://www.googletagmanager.com";
const allowedAnalytics = "https://www.google-analytics.com https://*.google-analytics.com";
export function registerTagManagerFrame(app: express.Express, { container, environment, databaseUrl, limit }: Options) {
  registerAnalyticsPreviewFrame(app, environment, databaseUrl, limit(40, 60_000));
  app.get(tagManagerFramePath, limit(40, 60_000), (req, res) => {
    const id = container(), test = environment !== "production";
    if (!id || !tagManagerContainer.test(id) || req.get("Sec-GPC") === "1" || (test && !localCampaignsAllowed(environment, databaseUrl, req.hostname)))
      throw new AppError(404, "TAG_MANAGER_UNAVAILABLE", "Tag Manager is unavailable.");

    const nonce = randomBytes(24).toString("base64");
    res.removeHeader("X-Frame-Options");
    res.set({
      "Content-Security-Policy": `default-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'none'; sandbox allow-scripts; script-src 'nonce-${nonce}'${test ? "" : ` ${google}`}; connect-src ${test ? "'none'" : `${google} ${allowedAnalytics}`}; img-src ${test ? "'none'" : allowedAnalytics}`,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex",
    });
    const script = `
      if (window.parent !== window) {
        const channel = ${JSON.stringify(tagManagerChannel)};
        const actions = new Set(${JSON.stringify(tagManagerActions)});
        const surfaces = new Set(${JSON.stringify(tagManagerSurfaces)});
        const sink = [];
        const local = ${test};
        if (!local) {
          window.dataLayer = sink;
          function gtag() { sink.push(arguments); }
          gtag('consent', 'default', { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
          sink.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
        }
        window.addEventListener('message', ({ source, origin, data }) => {
          if (source !== parent || origin !== location.origin || data?.channel !== channel || data.type !== 'event') return;
          const { event, surface, itemCount } = data.signal || {};
          if (!actions.has(event) || !surfaces.has(surface)) return;
          const safe = { event, surface };
          if (Number.isInteger(itemCount) && itemCount >= 0 && itemCount <= 10000) safe.itemCount = itemCount;
          sink.push(safe);
          if (local) {
            sink.splice(0, Math.max(0, sink.length - 30));
            parent.postMessage({ channel, type: 'sample', signal: safe }, origin);
          }
        });
        if (!local) {
          const tag = document.createElement('script');
          tag.async = true;
          tag.referrerPolicy = 'no-referrer';
          tag.src = ${JSON.stringify(`${google}/gtm.js?id=${id}`)};
          document.head.appendChild(tag);
        }
        parent.postMessage({ channel, type: 'ready' }, location.origin);
      }`;
    return res.type("html").send(`<!doctype html><html lang="en"><head><title>Store tag manager</title><meta charset="utf-8"></head><body><script nonce="${nonce}">${script}</script></body></html>`);
  });
}
