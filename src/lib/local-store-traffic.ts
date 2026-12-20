import type { StoreInsightEvent } from "../../commerce-api/src/store-insights-contract";

const visitorStorageKey = "pikaanghana_local_visitor";
const sessionStorageKey = "pikaanghana_local_session";
const sessionIdle = 30 * 60_000;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const sent = new Set<string>();
const pending = new Set<string>();

export function clearLocalTrafficIdentity() {
  try { localStorage.removeItem(visitorStorageKey); sessionStorage.removeItem(sessionStorageKey); } catch { /* Anonymous reports remain optional. */ }
  sent.clear();
}

export function trackLocalTraffic(event: StoreInsightEvent) {
  if (typeof window === "undefined" || !["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname)) return;
  try {
    const now = Date.now();
    const existing = JSON.parse(localStorage.getItem(visitorStorageKey) || "null") as { id?: string; time?: number } | null;
    const visitor = typeof existing?.id === "string" && uuidPattern.test(existing.id) && typeof existing.time === "number" && now - existing.time < 35 * 24 * 60 * 60_000 ? existing.id : crypto.randomUUID();
    if (visitor !== existing?.id) localStorage.setItem(visitorStorageKey, JSON.stringify({ id: visitor, time: now }));
    const previous = JSON.parse(sessionStorage.getItem(sessionStorageKey) || "null") as { id?: string; time?: number } | null;
    const session = typeof previous?.id === "string" && uuidPattern.test(previous.id) && typeof previous.time === "number" && now - previous.time < sessionIdle ? previous.id : crypto.randomUUID();
    sessionStorage.setItem(sessionStorageKey, JSON.stringify({ id: session, time: now }));
    const date = new Date(now + 330 * 60_000).toISOString().slice(0, 10);
    const key = `${date}:${session}:${event}`;
    if (sent.has(key) || pending.has(key)) return;
    if (sent.size > 100) sent.clear();
    pending.add(key);
    void fetch("/api/v1/storefront/traffic", { method: "POST", credentials: "omit", referrerPolicy: "no-referrer", keepalive: true,
      headers: { "content-type": "application/json" }, body: JSON.stringify({ event, visitor, session }),
    }).then(result => { if (result.ok) sent.add(key); }).catch(() => {}).finally(() => pending.delete(key));
  } catch { /* Optional analytics must never affect a shopping action. */ }
}
