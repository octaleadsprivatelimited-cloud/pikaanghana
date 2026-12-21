import "@vitejs/plugin-react/preamble";
import { hydrateRoot } from "react-dom/client";
import { RouterClient } from "@tanstack/react-router/ssr/client";
import { getRouter } from "./router";
import { storefrontPreview } from "./lib/storefront-preview";

hydrateRoot(document, <RouterClient router={getRouter()} />);

if (import.meta.env.DEV && !storefrontPreview && window.isSecureContext && "serviceWorker" in navigator &&
    ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname)) {
  void navigator.serviceWorker.register("/local-store-worker.js", { updateViaCache: "none" }).catch(() => {
    // Browsing and checkout still work in browsers where workers are unavailable.
  });
}
