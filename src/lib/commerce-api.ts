import { storefrontPreview, previewData } from "./storefront-preview";
import { workflowChangedEvent } from "../../commerce-api/src/commerce-workflow-contract";

const API_URL = (
  import.meta.env.VITE_COMMERCE_API_URL ?? ""
).replace(/\/$/, "");

type ApiEnvelope<T> = { success: true; data: T; message: string };

let refreshInFlight: Promise<string | null> | null = null;
let sessionRevision = 0;
let guestSessionChecked = false;
export const sessionExpiredEvent = "pikaanghana-commerce-session-expired";

export class CommerceApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

function accessToken() {
  return typeof window !== "undefined"
    ? sessionStorage.getItem("pikaanghana_commerce_access_token")
    : null;
}

async function withSessionCookieLock<T>(operation: () => Promise<T>): Promise<T> {
  return typeof navigator !== "undefined" && navigator.locks
    ? await navigator.locks.request(`pikaanghana-commerce-session:${API_URL}`, operation)
    : await operation();
}

async function refreshAccessToken() {
  if (typeof window === "undefined") return null;
  if (!refreshInFlight) {
    const revision = sessionRevision;
    const refresh = async () => {
      // A sign-in or sign-out that happened while waiting takes precedence.
      if (revision !== sessionRevision) return accessToken();
      try {
        const response = await fetch(`${API_URL}/api/v1/auth/refresh`, {
          method: "POST",
          credentials: "include",
          cache: "no-store",
          signal: AbortSignal.timeout(15_000),
          headers: { "content-type": "application/json" },
        });
        if (revision !== sessionRevision) return accessToken();
        if (response.status === 401 || response.status === 403) {
          const hadSession = Boolean(accessToken());
          clearAccessToken();
          if (hadSession) window.dispatchEvent(new Event(sessionExpiredEvent));
          return null;
        }
        if (!response.ok) throw new Error("Session refresh unavailable");
        const body = (await response.json()) as ApiEnvelope<{ accessToken: string }>;
        if (!body?.data?.accessToken || typeof body.data.accessToken !== "string")
          throw new Error("Invalid session refresh response");
        if (revision !== sessionRevision) return accessToken();
        sessionRevision++;
        guestSessionChecked = false;
        sessionStorage.setItem("pikaanghana_commerce_access_token", body.data.accessToken);
        return body.data.accessToken;
      } catch {
        if (revision !== sessionRevision) return accessToken();
        // Connectivity or service failures must not erase a signed-in session
        // or silently turn an authenticated checkout into a guest order.
        throw new CommerceApiError(503, "SESSION_REFRESH_UNAVAILABLE", "Your session could not be refreshed. Please try again.");
      }
    };
    // Refresh cookies are shared across tabs and rotate after every use. Keep
    // their requests sequential when the browser supports Web Locks.
    const pending = withSessionCookieLock(refresh).finally(() => {
        if (refreshInFlight === pending) refreshInFlight = null;
      });
    refreshInFlight = pending;
  }
  return refreshInFlight;
}

async function commerceFetch(
  path: string,
  init: RequestInit = {},
  retryAfterRefresh = true,
) {
  const pathname = path.split("?", 1)[0];
  const optionalSessionRequest = /^\/api\/v1\/(?:cart(?:\/|$)|checkout(?:\/quote)?$|coupons\/(?:validate|available)$|payments\/providers$)/.test(pathname);
  // sessionStorage is empty in a newly opened tab, even while the secure
  // refresh cookie still represents a signed-in customer.
  if (optionalSessionRequest && !accessToken() && !guestSessionChecked)
    await refreshAccessToken();
  const providerLogin = ["/api/v1/auth/google", "/api/v1/auth/apple", "/api/v1/auth/microsoft",
    "/api/v1/auth/facebook", "/api/v1/auth/mobile"].includes(pathname);
  const changesSessionCookie = providerLogin || pathname === "/api/v1/auth/logout";
  // Finish an older renewal before login/logout can replace its cookie. The
  // browser lock also covers other tabs; waiting here supports older browsers.
  if (changesSessionCookie && refreshInFlight)
    await refreshInFlight.catch(() => null);
  const token = accessToken();
  let cartToken: string | null = null;
  if (typeof window !== "undefined" && pathname.startsWith("/api/v1/cart")) {
    try {
      cartToken = localStorage.getItem("pikaanghana_commerce_cart_token");
      if (!cartToken && !token && typeof crypto.randomUUID === "function") {
        cartToken = crypto.randomUUID();
        localStorage.setItem("pikaanghana_commerce_cart_token", cartToken);
      }
    } catch { /* The server supplies a token when storage is unavailable. */ }
  }
  const request = () => fetch(`${API_URL}${path}`, {
    ...init,
    credentials: "include",
    cache: "no-store",
    headers: {
      ...(!(typeof FormData !== "undefined" && init.body instanceof FormData)
        ? { "content-type": "application/json" }
        : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(cartToken ? { "x-cart-token": cartToken } : {}),
      ...init.headers,
    },
  });
  const response = changesSessionCookie
    ? await withSessionCookieLock(request)
    : await request();
  const nextCartToken = response.headers.get("x-cart-token");
  if (typeof window !== "undefined" && nextCartToken) {
    try { localStorage.setItem("pikaanghana_commerce_cart_token", nextCartToken); } catch { /* The request has already completed. */ }
  }
  const publicAuthRequest = providerLogin || pathname === "/api/v1/auth/refresh";
  const sessionFailure = response.status === 401 && !publicAuthRequest &&
    ["AUTHENTICATION_REQUIRED", "INVALID_TOKEN"].includes(
      (await response.clone().json().catch(() => null))?.error?.code,
    );
  if (
    sessionFailure &&
    retryAfterRefresh
  ) {
    // A slower request may fail after another one has already renewed the
    // session. Retry with that token instead of rotating its cookie again.
    const currentToken = accessToken();
    if ((currentToken && currentToken !== token) || await refreshAccessToken())
      return commerceFetch(path, init, false);
  }
  if (sessionFailure && token && accessToken() === token) {
    clearAccessToken();
    window.dispatchEvent(new Event(sessionExpiredEvent));
  }
  return response;
}

export async function commerceApi<T>(path: string, init: RequestInit = {}) {
  if (storefrontPreview) {
    const data = await previewData(path, init);
    if (data !== undefined) return data as T;
    throw new CommerceApiError(503, "STOREFRONT_PREVIEW", "This website preview does not accept orders or account changes.");
  }
  const response = await commerceFetch(path, init);
  const body = await response.json().catch(() => null);
  if (body?.error?.code === "WORKFLOW_APPROVAL_REQUIRED" && typeof window !== "undefined")
    window.dispatchEvent(new Event(workflowChangedEvent));
  if (!response.ok)
    throw new CommerceApiError(
      response.status,
      body?.error?.code || "REQUEST_FAILED",
      body?.error?.message || "The request could not be completed",
    );
  return (body as ApiEnvelope<T>).data;
}

async function fetchCommerceDownload(path: string, init?: RequestInit) {
  if (storefrontPreview) throw new CommerceApiError(503, "STOREFRONT_PREVIEW", "Downloads are unavailable in this website preview.");
  const response = await commerceFetch(path, init);
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new CommerceApiError(
      response.status,
      body?.error?.code || "DOWNLOAD_FAILED",
      body?.error?.message || "The file could not be downloaded",
    );
  }
  return response;
}

export async function commerceDownload(path: string) {
  return (await fetchCommerceDownload(path)).blob();
}

export async function saveCommerceDownload(path: string, fallbackFilename: string, init?: RequestInit) {
  const response = await fetchCommerceDownload(path, init);
  const header = response.headers.get("content-disposition") || "";
  const filename = /filename="?([A-Za-z0-9_-]+\.pdf)"?(?:;|$)/i.exec(header)?.[1] || fallbackFilename;
  const href = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = href;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 1_000);
}

export type ApiProduct = {
  maxPerOrder?: number | null;
  maxPerCustomer?: number | null;
  id: string;
  name: string;
  variants: Array<{
    id: string;
    title: string;
    attributes: Record<string, string>;
  }>;
};

export type ApiSearchSuggestion = {
  slug: string;
  id: string;
  name: string;
  category: string;
  image: string | null;
  price: number;
  taxRate?: number;
  priceIncludesTax?: boolean;
};

export function saveAccessToken(token: string) {
  sessionRevision++;
  guestSessionChecked = false;
  sessionStorage.setItem("pikaanghana_commerce_access_token", token);
  window.dispatchEvent(new Event("pikaanghana-commerce-auth"));
}

export function clearAccessToken() {
  const hadSession = Boolean(accessToken());
  sessionRevision++;
  guestSessionChecked = true;
  sessionStorage.removeItem("pikaanghana_commerce_access_token");
  if (hadSession && typeof window !== "undefined") window.dispatchEvent(new Event("pikaanghana-commerce-auth"));
}
