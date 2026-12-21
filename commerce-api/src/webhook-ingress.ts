import type { Request } from "express";
import { TextDecoder } from "node:util";
import { AppError } from "./errors.js";

export function requireCallbackBody(request: Request) {
  if (!Buffer.isBuffer(request.body) || !request.body.length)
    throw new AppError(400, "INVALID_WEBHOOK_BODY", "Webhook body must be JSON.");
  return request.body as Buffer;
}

export function readCallbackHeader(request: Request, name: string) {
  const values = request.headersDistinct[name];
  // The provider supplies one credential. Multiple field lines or a list are
  // ambiguous across intermediaries and must not be treated as a credential.
  if (values?.length !== 1) return "";
  const value = values[0];
  return value && value.length <= 256 && !value.includes(",") ? value : "";
}

export function parseCallbackObject(raw: Buffer): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
    if (value !== null && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch { /* Keep parser errors and callback values private. */ }
  throw new AppError(400, "INVALID_WEBHOOK_BODY", "Webhook body must be a valid UTF-8 JSON object.");
}

export function providerReference(value: unknown) {
  const text = typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? String(value) : value;
  return typeof text === "string" && /^[A-Za-z0-9][A-Za-z0-9_:\-./]{0,149}$/.test(text) ? text : "";
}

export function providerMoney(value: unknown, scale: 1 | 100) {
  if (typeof value !== "number" && (typeof value !== "string" || !/^\d{1,14}(?:\.\d{1,2})?$/.test(value))) return NaN;
  const numeric = Number(value), scaled = numeric * scale, minor = Math.round(scaled);
  if (minor <= 0 || !Number.isSafeInteger(minor) || Math.abs(scaled - minor) > 0.000001) return NaN;
  return minor;
}
