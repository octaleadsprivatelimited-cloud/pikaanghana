export class EmailTemplateError extends Error {}

export type EmailTemplateOptions = { appUrl?: string };
export const notificationObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
export const containsEmailControl = (value: string) => [...value].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);

export function notificationText(value: unknown, fallback = "", maximum = 5000) {
  const normalized = typeof value === "string" ? value.trim() : "";
  return [...(normalized || fallback)].map(character => containsEmailControl(character) ? " " : character).join("").replace(/\s+/g, " ").slice(0, maximum);
}

export const escapeEmailHtml = (value: string) => value.replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]!);

/** Only server-approved storefront origins can receive an email action link. */
export function emailActionUrl(path: string, options: EmailTemplateOptions) {
  if (!options.appUrl || containsEmailControl(options.appUrl)) return null;
  try {
    const origin = new URL(options.appUrl);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
    if ((origin.protocol !== "https:" && !(origin.protocol === "http:" && local)) || origin.username || origin.password ||
      origin.pathname !== "/" || origin.search || origin.hash || !path.startsWith("/") || path.startsWith("//") || path.includes("\\") || containsEmailControl(path)) return null;
    const target = new URL(path, origin);
    return target.origin === origin.origin ? target.href : null;
  } catch {
    return null;
  }
}

export function isEmailMailbox(value: string) {
  return value.length <= 254 && !containsEmailControl(value) && !/\s/.test(value) && /^[^@<>"(),;:\\]+@[^@<>"(),;:\\]+\.[^@<>"(),;:\\]+$/.test(value);
}
