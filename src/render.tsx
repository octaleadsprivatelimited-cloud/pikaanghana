import { createRequestHandler, defaultRenderHandler } from "@tanstack/react-router/ssr/server";
import { getRouter } from "./router";
import clientAssets from "./entry-client.tsx?assets=client";

export default {
  async fetch(request: Request) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    return createRequestHandler({
      request,
      createRouter: () => getRouter({
        nonce: request.headers.get("x-pikaanghana-csp-nonce") || undefined,
        hostname: new URL(request.url).hostname,
        clientEntry: clientAssets.entry,
      }),
    })(defaultRenderHandler);
  },
};
