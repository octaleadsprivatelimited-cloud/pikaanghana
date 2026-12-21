import { randomBytes } from "node:crypto";
import type express from "express";
import { themeScriptMaxLength, themeScriptPreviewChannel } from "./theme-script-preview-contract.js";

const syntheticFixture = { product: { title: "Sample cotton kurta", colors: ["Plum", "Taupe"], priceMinor: 140000 }, storefront: { locale: "en-IN", currency: "INR" } };
function previewWorker() {
  const reply = self.postMessage.bind(self);
  for (const name of ["Worker", "SharedWorker", "postMessage"]) {
    Object.defineProperty(self, name, { value: undefined });
  }
  self.addEventListener("message", event => {
    const { code, fixture } = event.data;
    try {
      // User code runs only inside a disposable Worker with the frame CSP.
      const result: unknown = Function("fixture", "'use strict';\n" + code)(fixture);
      if (typeof result !== "string" && typeof result !== "number" && typeof result !== "boolean") {
        reply({ success: false, text: "Return a string, number or boolean." });
        return;
      }
      reply({ success: true, text: String(result).slice(0, 500) });
    } catch {
      reply({ success: false, text: "The script could not run. Check the syntax and fixture fields." });
    }
  }, { once: true });
}
export function sendThemeScriptPreview(res: express.Response) {
  const nonce = randomBytes(24).toString("base64");
  res.removeHeader("X-Frame-Options");
  res.set({
    "Cache-Control": "no-store",
    "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}' 'unsafe-eval'; worker-src blob:; connect-src 'none'; img-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox allow-scripts`,
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex",
  });
  const script = `
    if (window.parent !== window) {
      const channel = ${JSON.stringify(themeScriptPreviewChannel)};
      const workerText = ${JSON.stringify(`(${previewWorker.toString()})();`)};
      const fixture = ${JSON.stringify(syntheticFixture)};
      let worker, timer, sourceUrl;
      function stop() {
        clearTimeout(timer);
        if (worker) worker.terminate();
        if (sourceUrl) URL.revokeObjectURL(sourceUrl);
        worker = timer = sourceUrl = undefined;
      }
      function report(id, success, text) {
        stop();
        parent.postMessage({ channel, type: "result", id, success, text }, location.origin);
      }
      window.addEventListener("message", ({ source, origin, data }) => {
        if (source !== parent || origin !== location.origin || data?.channel !== channel || data.type !== "run" ||
            !Number.isSafeInteger(data.id) || typeof data.code !== "string" || !data.code.length || data.code.length > ${themeScriptMaxLength}) return;
        const { id, code } = data;
        stop();
        try {
          sourceUrl = URL.createObjectURL(new Blob([workerText], { type: "text/javascript" }));
          worker = new Worker(sourceUrl);
          worker.addEventListener("message", ({ data: result }) => report(id, result?.success === true,
            typeof result?.text === "string" ? result.text.slice(0, 500) : "The script returned an unsupported value."), { once: true });
          worker.addEventListener("error", () => report(id, false, "The script preview failed."), { once: true });
          timer = setTimeout(() => report(id, false, "The script exceeded the preview time limit."), 800);
          worker.postMessage({ code, fixture });
        } catch { report(id, false, "A disposable script preview could not start."); }
      });
      parent.postMessage({ channel, type: "ready" }, location.origin);
    }`;
  return res.type("html").send(`<!doctype html><html lang="en"><head><title>Theme script fixture</title><meta charset="utf-8"></head><body><script nonce="${nonce}">${script}</script></body></html>`);
}
