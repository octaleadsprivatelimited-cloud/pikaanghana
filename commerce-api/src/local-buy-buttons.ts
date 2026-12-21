import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import type express from "express";
import { z } from "zod";
import { storefrontProductWhere } from "./catalog-publication.js";
import { AppError } from "./errors.js";
import { localCampaignsAllowed } from "./local-campaigns.js";
import { authorize } from "./security.js";
import { validate } from "./validate.js";

const maxAge = 90 * 24 * 60 * 60 * 1000;
const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
const plainOrigin = (value: string) => {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && localHosts.has(url.hostname) &&
      (value === url.origin || value === url.origin + "/") ? url.origin : undefined;
  } catch { return undefined; }
};
const originField = z.string().trim().max(120).transform((value, ctx) => {
  const origin = plainOrigin(value);
  if (origin) return origin;
  ctx.addIssue({ code: "custom", message: "Enter a local website origin, such as http://localhost:8080." });
  return z.NEVER;
});
const selection = z.object({ productId: z.uuid(), variantId: z.uuid().optional(), origin: originField }).strict();
const claimSchema = selection.extend({ expires: z.number().int().positive() });
const urlToken = z.object({ token: z.string().max(650).regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/) });
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
const signature = (secret: string, value: string) => createHmac("sha256", secret).update(`store-buy-button:v1:${value}`).digest("base64url");
const unavailable = () => new AppError(404, "BUY_BUTTON_UNAVAILABLE", "This buy button is unavailable.");

function parseToken(secret: string, token: string): z.infer<typeof claimSchema> {
  const [encoded, tag] = token.split(".") as [string, string];
  const expected = Buffer.from(signature(secret, encoded));
  const supplied = Buffer.from(tag);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw unavailable();
  try {
    const claim = claimSchema.parse(JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")));
    if (claim.expires <= Date.now()) throw unavailable();
    return claim;
  } catch { throw unavailable(); }
}

async function productTarget(db: PrismaClient, id: string, variantId: string | undefined, origin: string) {
  const product = await db.product.findFirst({
    where: { id, ...storefrontProductWhere(), variants: { some: { active: true, ...(variantId && { id: variantId }) } } },
    select: { slug: true, name: true, variants: { where: { active: true, ...(variantId && { id: variantId }) }, select: { title: true }, take: 1 } },
  });
  if (!product) throw unavailable();
  const destination = new URL(`/product/${encodeURIComponent(product.slug)}`, origin);
  if (variantId) destination.searchParams.set("variant", variantId);

  return { url: destination.toString(), name: product.name, variant: variantId ? product.variants[0]?.title : undefined };
}

const style = "body{font:16px system-ui,sans-serif;margin:0;padding:12px;color:#1c0710;background:#f7f3ee}main{display:grid;gap:8px}h1,p{margin:0;font-size:1rem}p{font-size:.85rem}a{display:block;text-align:center;color:#fff;background:#622f2e;padding:.6rem;border-radius:.4rem;text-decoration:none}a:focus-visible{outline:3px solid #777648;outline-offset:2px}";
const styleHash = createHash("sha256").update(style).digest("base64");

type Options = {
  db?: PrismaClient; environment: string; databaseUrl: string; secret: string; storefrontUrl: string;
  auth: express.RequestHandler; limit: (count: number, windowMs: number) => express.RequestHandler;
  ok: (res: express.Response, data: unknown, message?: string, status?: number) => express.Response;
};

export function registerLocalBuyButtons(app: express.Express, { db, environment, databaseUrl, secret, storefrontUrl, auth, limit, ok }: Options) {
  const storefrontOrigin = plainOrigin(storefrontUrl);
  if (!db || !storefrontOrigin || !localCampaignsAllowed(environment, databaseUrl)) return;
  const available: express.RequestHandler = (req, _res, next) => localCampaignsAllowed(environment, databaseUrl, req.hostname)
    ? next() : next(unavailable());

  app.post("/api/v1/admin/content/buy-buttons", available, auth, authorize("content:read", "content:update", "products:read"), limit(15, 60_000), validate(selection), async (req, res) => {
    const input = selection.parse(req.body);
    const product = await productTarget(db, input.productId, input.variantId, storefrontOrigin);
    const expires = Date.now() + maxAge;
    const encoded = Buffer.from(JSON.stringify({ ...input, expires })).toString("base64url");
    const iframeUrl = `${storefrontOrigin}/api/v1/storefront/buy-buttons/${encoded}.${signature(secret, encoded)}`;
    const title = `Shop ${product.name} on pikaanghana`;
    const link = `<a href="${escapeHtml(product.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(title)}</a>`;
    const embed = `<iframe src="${iframeUrl}" title="${escapeHtml(title)}" width="320" height="155" loading="lazy" sandbox="allow-top-navigation-by-user-activation" referrerpolicy="no-referrer"></iframe>`;
    return ok(res, { link, embed, expiresAt: new Date(expires).toISOString() });
  });

  app.get("/api/v1/storefront/buy-buttons/:token", available, limit(90, 60_000), validate(urlToken, "params"), async (req, res) => {
    const claim = parseToken(secret, String(req.params.token));
    const product = await productTarget(db, claim.productId, claim.variantId, storefrontOrigin);
    // Only this static document is embeddable. Its authorized ancestor comes
    // from the signed claim, and the purchase always continues on the store.
    res.removeHeader("X-Frame-Options");
    res.set("Content-Security-Policy", `default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors ${claim.origin}; style-src 'sha256-${styleHash}'; sandbox allow-top-navigation-by-user-activation`);
    res.set("Cross-Origin-Resource-Policy", "cross-origin");
    res.set("Cache-Control", "no-store");
    res.set("Referrer-Policy", "no-referrer");
    res.set("X-Robots-Tag", "noindex");
    return res.type("html").send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(product.name)}</title><style>${style}</style></head>
      <body><main><h1>${escapeHtml(product.name)}</h1>${product.variant ? `<p>${escapeHtml(product.variant)}</p>` : ""}
      <a href="${escapeHtml(product.url)}" target="_top">Buy on pikaanghana</a></main></body></html>`);
  });
}
