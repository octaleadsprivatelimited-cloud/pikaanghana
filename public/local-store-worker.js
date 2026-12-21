/* global self, clients, URL, fetch, Response */
const offlinePage = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Store offline · pikaanghana</title><body><main><h1>You're offline</h1><p>Reconnect to browse pikaanghana and check current prices and availability.</p><a href="/shop">Try the shop again</a></main></body></html>`;
const publicPage = /^\/(?:shop|product\/[a-z0-9-]+|collections(?:\/[a-z0-9-]+)?|pages\/[a-z0-9-]+)?\/?$/i;

self.addEventListener("activate", event => event.waitUntil(clients.claim()));
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || request.mode !== "navigate") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !publicPage.test(url.pathname)) return;
  event.respondWith(fetch(request).catch(() => new Response(offlinePage, { status: 503, headers: {
    "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    "X-Robots-Tag": "noindex, nofollow",
  } })));
});
