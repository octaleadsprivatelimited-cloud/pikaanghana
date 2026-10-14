import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";

process.env.NODE_ENV = "production";
process.env.VERCEL = "1";
delete process.env.COMMERCE_API_URL;
const { default: handler } = await import("../.vercel/output/functions/__server.func/index.mjs");
const originalFetch = globalThis.fetch;
let backendRequests = 0;
globalThis.fetch = async () => { backendRequests++; throw new Error("A frontend preview must not call a backend."); };
try {
  const paths = ["/", "/shop", "/product/rose-cotton-kurta-set", "/cart", "/checkout", "/login", "/account", "/admin/settings", "/track", "/privacy", "/terms", "/shipping-returns", "/contact"];
  for (const path of paths) {
    const response = await handler.fetch(new Request(`https://pikaanghana.vercel.app${path}`), {});
    assert.equal(response.status, 200, path);
    const html = await response.text();
    assert.ok(html.includes("pikaanghana"), path);
    assert.ok(html.includes("Ordering opens soon"), path);
    assert.ok(!html.includes("This page didn&#x27;t load"), path);
    if (path === "/" || path === "/shop" || path.startsWith("/product/")) assert.ok(html.includes("Rose Cotton Kurta Set"), path);
    if (path === "/checkout") assert.ok(!html.includes("Place order") && !html.includes('name="email"'), "Preview checkout must not collect orders or personal details.");
  }
  const missing = await handler.fetch(new Request("https://pikaanghana.vercel.app/product/missing-product"), {});
  assert.equal(missing.status, 404);
  const api = await handler.fetch(new Request("https://pikaanghana.vercel.app/api/v1/products"), {});
  assert.equal(api.status, 404, "No commerce API is deployed in frontend mode.");
  assert.equal(backendRequests, 0);
  assert.deepEqual((await readdir(new URL("../.vercel/output/functions", import.meta.url))).filter(name => name.endsWith(".func")), ["__server.func"]);
  console.log(`Frontend preview smoke passed: ${paths.length} pages and sample products render without a backend; ordering and private features are unavailable; missing products and API paths return 404.`);
} finally {
  globalThis.fetch = originalFetch;
}
