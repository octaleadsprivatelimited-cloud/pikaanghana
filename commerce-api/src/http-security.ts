import { randomBytes } from "node:crypto";
import { firebaseWebDefaults } from "./firebase-web-config.js";

export function baseSecurityHeaders(production: boolean): Record<string, string> {
  return {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    // Firebase opens Google sign-in in a separate browsing context.
    "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), browsing-topics=()",
    ...(production ? { "Strict-Transport-Security": "max-age=31536000" } : {}),
  };
}

export function storefrontRequestPath(target: string | undefined, origin: string): string | null {
  if (!target?.startsWith("/") || target.startsWith("//") || target.includes("\\") || /[\s#]/.test(target)) return null;
  try { return new URL(target, origin).pathname; }
  catch { return null; }
}

export const createDocumentNonce = () => randomBytes(32).toString("base64url");
export function documentSecurityHeaders(nonce: string, production: boolean): Record<string, string> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(nonce)) throw new Error("Invalid document nonce");
  const domain = process.env.FIREBASE_AUTH_DOMAIN || firebaseWebDefaults.FIREBASE_AUTH_DOMAIN;
  const authOrigin = /^[a-z0-9.-]+\.[a-z]+$/i.test(domain || "") ? `https://${domain}` : "";
  const scripts = ["'self'", `'nonce-${nonce}'`, "https://apis.google.com", "https://www.gstatic.com",
    "https://www.googletagmanager.com", "https://www.google-analytics.com", "https://www.clarity.ms",
    "https://scripts.clarity.ms", "https://connect.facebook.net", "https://sdk.cashfree.com", "https://checkout.razorpay.com"];
  const connect = ["'self'", authOrigin, "https://identitytoolkit.googleapis.com", "https://securetoken.googleapis.com",
    "https://firebaseinstallations.googleapis.com", "https://www.googleapis.com", "https://accounts.google.com",
    "https://www.google-analytics.com", "https://*.google-analytics.com", "https://www.googletagmanager.com",
    "https://*.clarity.ms", "https://www.facebook.com", "https://graph.facebook.com", "https://api.razorpay.com", "https://checkout.razorpay.com", "https://api.cashfree.com",
    "https://sandbox.cashfree.com", "https://sdk.cashfree.com", "https://payments.cashfree.com", "https://payments-test.cashfree.com"];
  const images = ["'self'", "https:", "data:", "blob:"];
  const media = ["'self'", "https:", "blob:"];
  const mobileOtpEnabled = process.env.MOBILE_OTP_ENABLED === "true";
  if (mobileOtpEnabled) {
    scripts.push("https://www.google.com/recaptcha/");
    connect.push("https://www.google.com/recaptcha/", "https://recaptchaenterprise.googleapis.com");
  }
  if (!production) for (const value of [process.env.APP_URL, process.env.PUBLIC_UPLOAD_BASE_URL, process.env.VITE_COMMERCE_API_URL]) {
    try {
      const url = new URL(value || "");
      if (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) { images.push(url.origin); media.push(url.origin); }
    } catch { /* Unconfigured development media origins are not allowed. */ }
  }
  if (!production) { scripts.push("'unsafe-inline'", "'unsafe-eval'"); connect.push("http:", "ws:", "wss:"); }
  const policy = [
    "default-src 'self'", "base-uri 'self'", "object-src 'none'", "frame-ancestors 'none'", "form-action 'self'",
    `script-src ${scripts.join(" ")}`, "script-src-attr 'none'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com", `img-src ${images.join(" ")}`,
    `media-src ${media.join(" ")}`,
    `connect-src ${connect.filter(Boolean).join(" ")}`,
    `frame-src 'self' https://api.razorpay.com https://checkout.razorpay.com https://www.youtube-nocookie.com ${authOrigin}${mobileOtpEnabled ? " https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/" : ""} https://accounts.google.com https://sdk.cashfree.com https://api.cashfree.com https://sandbox.cashfree.com https://payments.cashfree.com https://payments-test.cashfree.com`,
    "worker-src 'self' blob:", ...(production ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
  return { ...baseSecurityHeaders(production), "Content-Security-Policy": policy };
}

/** Never serialize raw headers, query parameters, cookies or request bodies. */
export const privateRequestLog = (request: { id?: unknown; method?: unknown }) => ({ id: request.id, method: request.method });
export const privateResponseLog = (response: { statusCode?: unknown }) => ({ statusCode: response.statusCode });
export function privateErrorLog(error: { name?: unknown; code?: unknown; status?: unknown } | undefined) {
  return {
    type: typeof error?.name === "string" && /^[a-z]+$/i.test(error.name) ? error.name : "Error",
    ...(typeof error?.code === "string" && /^[A-Z_0-9]{1,80}$/.test(error.code) ? { code: error.code } : {}),
    ...(typeof error?.status === "number" ? { status: error.status } : {}),
  };
}

/** Enough to identify an operational failure, without SQL, values or stacks. */
export function internalFailureSummary(error: { name?: unknown; code?: unknown; meta?: { code?: unknown } } | undefined) {
  const safe = privateErrorLog(error);
  const databaseCode = typeof error?.meta?.code === "string" && /^\d{1,6}$/.test(error.meta.code) ? error.meta.code : "";
  return `Internal request failure: ${[safe.type, safe.code, databaseCode].filter(Boolean).join(" ")}`;
}
