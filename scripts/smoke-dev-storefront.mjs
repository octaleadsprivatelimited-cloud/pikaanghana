import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createApp } from "../commerce-api/dist/src/app.js";
import { loadConfig } from "../commerce-api/dist/src/config.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const reservation = createServer();
await new Promise(resolve => reservation.listen(0, "127.0.0.1", resolve));
const port = reservation.address().port;
const origin = `http://127.0.0.1:${port}`;
const { app, persistence } = await createApp({
  config: loadConfig({ ...process.env, NODE_ENV: "test", CORS_ORIGINS: origin }),
  logDestination: { write() {} },
});
const api = app.listen(0, "127.0.0.1");
await new Promise(resolve => api.once("listening", resolve));
// Keep the storefront port occupied until the API has selected a different one.
// Otherwise a reused port lets the API impersonate the not-yet-started proxy.
assert.notEqual(api.address().port, port, "Development API and storefront ports must differ.");
await new Promise(resolve => reservation.close(resolve));
const env = {
  ...process.env, NODE_ENV: "development", PORT: String(port), FRONTEND_PORT: String(port),
  COMMERCE_API_PORT: String(api.address().port), APP_URL: origin, VITE_COMMERCE_API_URL: "",
};
delete env.VERCEL;
delete env.COMMERCE_API_URL;
delete env.NITRO_PRESET;
const child = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "dev", "--host", "127.0.0.1"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
let output = "";
child.stdout.on("data", data => { output = (output + data).slice(-4000); });
child.stderr.on("data", data => { output = (output + data).slice(-4000); });
const exited = new Promise(resolve => child.once("exit", resolve));
const read = async (path, status = 200, options) => {
  const response = await fetch(origin + path, { ...options, signal: AbortSignal.timeout(15_000) });
  assert.equal(response.status, status, path);
  return response;
};

try {
  const deadline = Date.now() + 30_000;
  let ready = false;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error("Development server exited before becoming ready.");
    try {
      const response = await fetch(origin + "/api/v1/storefront/config", { signal: AbortSignal.timeout(1000) });
      if (response.ok) { ready = true; break; }
    } catch { /* Wait for Vite and Nitro to start. */ }
    await delay(100);
  }
  assert.ok(ready, "Development API proxy must become ready within 30 seconds.");
  // An <img> takes a different route through Nitro than a normal fetch.
  for (const gallery of ["style-images", "hero-slides"]) {
    const path = `/api/v1/storefront/${gallery}/00000000-0000-4000-8000-000000000000/image`;
    const response = await read(path, 404, { headers: { "sec-fetch-dest": "image", accept: "image/webp,image/*" } });
    assert.match(response.headers.get("content-type") ?? "", /application\/json/, "Missing images must reach the API, not Vite's HTML fallback");
    assert.match(await response.text(), /HERO_SLIDE_NOT_FOUND/);
  }
  const config = await (await read("/api/v1/storefront/config")).json();
  assert.equal(config.data.storeName, "pikaanghana");
  assert.equal(config.data.supportEmail, "support@pikaanghana.com");
  const catalog = await (await read("/api/v1/products")).json();
  assert.ok(Array.isArray(catalog.data), "API proxy must return catalog JSON.");
  const direct = await (await fetch(`http://127.0.0.1:${api.address().port}/api/v1/products`)).json();
  assert.deepEqual(catalog.data, direct.data, "Proxy must preserve the backend catalog.");
  for (const path of ["/", "/shop", "/login", "/cart", "/checkout", "/account", "/admin/settings", "/contact"]) {
    const html = await (await read(path)).text();
    assert.ok(html.includes("pikaanghana"), path);
  }
  if (catalog.data.length) {
    const product = catalog.data[0];
    const html = await (await read(`/product/${encodeURIComponent(product.slug)}`)).text();
    assert.ok(html.includes(product.name), "Product SSR must read the separate API port.");
  }
  await read("/api/v1/admin/products", 401);
  await read("/api/v1/auth/google", 400, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  await read("/webhooks/cashfree", 401, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.ok((await (await read("/robots.txt")).text()).includes("User-agent:"));
  assert.ok((await (await read("/sitemap.xml")).text()).includes("<urlset"));
  assert.ok((await (await read("/merchant-feed.xml")).text()).includes("<rss"));
  console.log("Development smoke passed: API GET/POST forwarding, signed-webhook enforcement, catalog-backed SSR, discovery routes and private admin denial.");
} catch (error) {
  console.error(output);
  throw error;
} finally {
  child.kill("SIGTERM");
  await Promise.race([exited, delay(5000)]);
  if (child.exitCode === null && child.signalCode === null) { child.kill("SIGKILL"); await exited; }
  await new Promise(resolve => api.close(resolve));
  await persistence?.disconnect();
}
