import { randomBytes } from "node:crypto";
import type express from "express";
import { analyticsPreviewChannel, analyticsPreviewPath, previewEvents, previewProviderLabels, previewSurfaces } from "./analytics-preview-contract.js";
import { AppError } from "./errors.js";
import { localCampaignsAllowed } from "./local-campaigns.js";
import { localAdEvents } from "./local-ad-preview-contract.js";

export function registerAnalyticsPreviewFrame(app: express.Express, environment: string, databaseUrl: string, limit: express.RequestHandler) {
  if (!localCampaignsAllowed(environment, databaseUrl)) return;
  app.get(analyticsPreviewPath, limit, (req, res) => {
    if (!localCampaignsAllowed(environment, databaseUrl, req.hostname) || req.get("Sec-GPC") === "1")
      throw new AppError(404, "ANALYTICS_PREVIEW_UNAVAILABLE", "The local analytics preview is unavailable.");
    const nonce = randomBytes(24).toString("base64");
    res.removeHeader("X-Frame-Options");
    res.set({
      "Content-Security-Policy": `default-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'none'; sandbox allow-scripts; script-src 'nonce-${nonce}'; connect-src 'none'`,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex",
    });
    return res.type("html").send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Local analytics preview</title></head><body><script nonce="${nonce}">
      if (window.parent !== window) {
        const channel = ${JSON.stringify(analyticsPreviewChannel)};
        const providers = new Set(${JSON.stringify(Object.keys(previewProviderLabels))});
        const events = new Set(${JSON.stringify(previewEvents)});
        const surfaces = new Set(${JSON.stringify(previewSurfaces)});
        const protocols = ${JSON.stringify(localAdEvents)};
        window.addEventListener("message", ({ source, origin, data }) => {
          if (source !== parent || origin !== location.origin || data?.channel !== channel || data.type !== "event") return;
          const { provider, event, surface, itemCount } = data.signal || {};
          if (!providers.has(provider) || !events.has(event) || !surfaces.has(surface)) return;
          const signal = { provider, event, surface };
          if (Object.hasOwn(protocols, provider)) {
            if (!Object.hasOwn(protocols[provider], event)) return;
            signal.adapter = provider;
            signal.providerEvent = protocols[provider][event];
          }
          if (provider !== "CLARITY" && Number.isInteger(itemCount) && itemCount >= 0 && itemCount <= 100) signal.itemCount = itemCount;
          parent.postMessage({ channel, type: "sample", signal }, origin);
        });
        parent.postMessage({ channel, type: "ready" }, location.origin);
      }
    </script></body></html>`);
  });
}
