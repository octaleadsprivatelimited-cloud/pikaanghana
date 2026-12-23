import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";
import tsConfigPaths from "vite-tsconfig-paths";

export default defineConfig(({ command }) => ({
  // Keep local service assets out of Vercel dev's source-file passthrough.
  // Production assets retain their normal root-relative URLs.
  base: command === "serve" && process.env.VERCEL ? "/__vite/" : "/",
  build: { outDir: "dist" },
  environments: {
    client: { build: { rollupOptions: { input: "src/entry-client.tsx" } } },
  },
  server: {
    // Browser image requests skip Nitro's document middleware in development.
    proxy: process.env.VERCEL ? undefined : {
      "^/api/v1/storefront/(style-images|hero-slides)/[a-f0-9-]+/image(?:[?]|$)": {
        target: `http://127.0.0.1:${process.env.COMMERCE_API_PORT || 4020}`,
        changeOrigin: true,
      },
    },
    port: Number(process.env.PORT && process.env.VERCEL ? process.env.PORT : process.env.FRONTEND_PORT || 5190),
    strictPort: true,
  },
  plugins: [
    {
      name: "vercel-dev-public-assets",
      apply: "serve",
      enforce: "pre",
      configureServer(server) {
        if (server.config.base !== "/__vite/") return;
        server.middlewares.use((req, _res, next) => {
          if ((req.method === "GET" || req.method === "HEAD") && /^\/(?:images\/|favicon\.svg(?:\?|$)|site\.webmanifest(?:\?|$))/.test(req.url || "")) {
            req.url = `/__vite${req.url}`;
          }
          next();
        });
      },
    },
    tailwindcss(),
    tsConfigPaths({ projects: ["./tsconfig.json"] }),
    tanstackRouter({ target: "react", autoCodeSplitting: true }),
    nitro({
      preset: process.env.NITRO_PRESET || (command === "serve" ? "node-server" : "node-middleware"),
      // Nitro handles document requests before Vite's proxy middleware.
      // Route backend requests through Nitro's own development proxy.
      ...(command === "serve" && !process.env.VERCEL ? {
        devProxy: Object.fromEntries([
          "/api/**", "/webhooks/**", "/uploads/**", "/robots.txt", "/sitemap.xml", "/sitemap-*.xml", "/merchant-feed.xml", "/meta-catalog.tsv",
        ].map(path => [path, {
          target: `http://127.0.0.1:${process.env.COMMERCE_API_PORT || 4020}`,
          changeOrigin: true,
        }])),
      } : {}),
    }),
    viteReact(),
  ],
  resolve: {
    dedupe: ["react", "react-dom", "@tanstack/react-router"],
  },
}));
