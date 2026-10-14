/** Server functions only. Vercel injects COMMERCE_API_URL at request time. */
export function commerceServiceUrl(path: string): string {
  const binding = process.env.COMMERCE_API_URL;
  if (!binding && process.env.VERCEL) throw new Error("Missing commerce-api service binding");
  const base = binding || `http://127.0.0.1:${process.env.COMMERCE_API_PORT || process.env.PORT || "4020"}`;
  // Retain any prefix in the generated internal URL; never replace its origin.
  return new URL(path.replace(/^\/+/, ""), `${base.replace(/\/+$/, "")}/`).href;
}

export function commerceServiceHeaders(): HeadersInit {
  // Tenant selection uses only the configured storefront origin, never a
  // caller-supplied forwarded hostname or the internal service hostname.
  return process.env.APP_URL ? { Origin: new URL(process.env.APP_URL).origin } : {};
}
