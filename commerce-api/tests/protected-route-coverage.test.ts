import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { themeScriptPreviewPath } from "../src/theme-script-preview-contract.js";
import { loadConfig } from "../src/config.js";
import { signAccessToken } from "../src/security.js";
import { CommerceStore } from "../src/store.js";

type DocumentedRoute = { method: string; path: string; registered: string };
type RouteLayer = { route?: { path: string | string[]; methods: Record<string, boolean> } };
const methods = new Set(["get", "post", "put", "patch", "delete"]);
// This document serves a static sandbox with synthetic data to an iframe, which
// cannot send the admin's bearer. The corresponding theme data APIs are audited.
const staticFixtures = new Set<string>([themeScriptPreviewPath]);
const protectedRoles = /^\/api\/v1\/(admin|staff)(\/|$)/;
const config = loadConfig({
  NODE_ENV: "test", USE_DATABASE: "false", DATABASE_URL: "mysql://unused:unused@localhost/test",
  JWT_SECRET: "test-route-boundary-access-key-000001", JWT_REFRESH_SECRET: "test-route-boundary-refresh-key-000001",
  INTEGRATION_ENCRYPTION_KEY: "test-route-boundary-encryption-key-000001",
});

function documentedEndpoints(layers: RouteLayer[], id: string) {
  return layers.flatMap(({ route }) => {
    if (!route) return [];
    const paths = Array.isArray(route.path) ? route.path : [route.path];
    return paths.filter(path => typeof path === "string" && protectedRoles.test(path) && !staticFixtures.has(path)).flatMap(path =>
      Object.keys(route.methods).filter(method => methods.has(method)).map(method => ({
        method: method.toUpperCase(), path: path.replace(/:[a-zA-Z0-9_]+/g, name => name === ":kind" ? "product" : id), registered: path,
      })));
  });
}

it("denies guest and customer requests across every registered admin and staff route", async () => {
  const store = new CommerceStore();
  const customer = store.createUser({ name: "Synthetic route audit shopper", email: "rbac-regression@example.test", role: "CUSTOMER", permissions: [] });
  const { app } = await createApp({ config, store, persistence: null, logDestination: { write() {} } });
  const paths = documentedEndpoints((app.router as unknown as { stack: RouteLayer[] }).stack, randomUUID());
  // A silent Express upgrade or empty route list must never make this pass.
  expect(paths.length).toBeGreaterThan(100);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const auth = signAccessToken({ sub: customer.id, role: "CUSTOMER", permissions: ["*"] }, config.JWT_SECRET);
    const call = async (route: DocumentedRoute, token?: string) => {
      const response = await fetch(base + route.path, { method: route.method,
        headers: token ? { authorization: `Bearer ${token}` } : {}, redirect: "manual", signal: AbortSignal.timeout(10_000) });
      const body = await response.json().catch(() => null);
      return { status: response.status, private: response.headers.get("cache-control"), code: body?.error?.code };
    };
    const failures: Array<{ route: string; role: string; status: number }> = [];
    for (let cursor = 0; cursor < paths.length; cursor += 15) {
      await Promise.all(paths.slice(cursor, cursor + 15).map(async route => {
        const [guest, shopper] = await Promise.all([call(route), call(route, auth)]);
        const label = `${route.method} ${route.registered}`;
        const unavailable = (result: Awaited<ReturnType<typeof call>>) => result.status === 404 &&
          typeof result.code === "string" && /(?:UNAVAILABLE|DISABLED|NOT_FOUND)$/.test(result.code);
        if ((guest.status !== 401 && !unavailable(guest)) || guest.private !== "private, no-store")
          failures.push({ route: label, role: "guest", status: guest.status });
        if ((shopper.status !== 403 && !unavailable(shopper)) || shopper.private !== "private, no-store")
          failures.push({ route: label, role: "customer", status: shopper.status });
      }));
    }
    expect(failures).toEqual([]);
    console.log(`Verified ${paths.length} protected routes against guest and customer requests.`);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
}, 45_000);
