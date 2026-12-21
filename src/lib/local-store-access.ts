import { commerceServiceHeaders, commerceServiceUrl } from "./commerce-service";

type State = { mode: "OPEN" | "PASSWORD" | "MAINTENANCE" | "CLOSED"; allowed: boolean };
const localHost = new Set(["localhost", "127.0.0.1", "[::1]"]);
const bypass = /^\/(?:admin|account|login|track|transaction)(?:\/|$)/;

export function storeGateCookieFrom(request: Request) {
  if (!import.meta.env.DEV || !localHost.has(new URL(request.url).hostname)) return;
  return request.headers.get("cookie")?.split(";").map(part => part.trim()).find(part => /^pikaanghana_store_access=\d{1,12}\.\d{1,12}\.[a-f0-9]{64}$/.test(part));
}

export async function renderRestrictedStore(request: Request, securityHeaders: Record<string, string>) {
  const url = new URL(request.url);
  if (!import.meta.env.DEV || !localHost.has(url.hostname) || bypass.test(url.pathname) || !["GET", "HEAD"].includes(request.method)) return;
  let state: State;
  try {
    const headers = new Headers(commerceServiceHeaders());
    const gate = storeGateCookieFrom(request);
    if (gate) headers.set("cookie", gate);
    const status = await fetch(commerceServiceUrl("/api/v1/storefront/access"), { headers, signal: AbortSignal.timeout(1200) });
    if (!status.ok) return;
    state = ((await status.json()) as { data: State }).data;
  } catch { return; }
  if (state.allowed) return;
  const password = state.mode === "PASSWORD";
  const title = password ? "This store is password protected" : state.mode === "CLOSED" ? "This store is closed" : "We’ll be back soon";
  const content = password
    ? `${url.searchParams.get("access") === "denied" ? '<p role="alert">The password was incorrect. Try again.</p>' : ""}
      <form method="post" action="/api/v1/storefront/access"><label for="store-password">Store password</label>
      <input autofocus id="store-password" name="password" type="password" maxlength="100" required autocomplete="current-password"><button>Enter store</button></form>`
    : "<p>The storefront is temporarily unavailable.</p>";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <meta name="robots" content="noindex,nofollow"><title>${title} · pikaanghana</title><link rel="stylesheet" href="/store-access.css"></head>
    <body><main><p class="wordmark">pikaanghana</p><h1>${title}</h1>${content}<a href="/track">Track an existing order</a></main></body></html>`;
  return new Response(request.method === "HEAD" ? null : html, { status: password ? 403 : 503,
    headers: { ...securityHeaders, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow",
      // Chromium sends an opaque Origin for form submissions under no-referrer.
      ...(password ? { "Referrer-Policy": "same-origin" } : { "Retry-After": "120" }) },
  });
}
