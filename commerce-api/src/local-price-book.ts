import type { PrismaClient } from "@prisma/client";
import type express from "express";
import { z } from "zod";
import { storefrontProductWhere } from "./catalog-publication.js";
import { AppError } from "./errors.js";
import { localCheckoutRequest } from "./local-checkout-payments.js";
import { authorize } from "./security.js";
import { validate } from "./validate.js";

const key = "local-storefront-price-book-v1";
const currency = z.enum(["USD", "EUR", "GBP"]);
const quote = z.object({ variantId: z.uuid(), currency, amountMinor: z.number().int().min(1).max(100_000_000) });
const state = z.object({ revision: z.number().int().nonnegative(), defaultCurrency: z.union([z.literal("INR"), currency]), quotes: z.array(quote).max(500) });
const update = z.object({ revision: state.shape.revision, defaultCurrency: state.shape.defaultCurrency,
  change: z.union([
    z.object({ sku: z.string().trim().min(1).max(100), currency, amountMinor: quote.shape.amountMinor }).strict(),
    z.object({ variantId: z.uuid(), currency, amountMinor: z.null() }).strict(),
  ]).optional(),
}).strict();
const empty = { revision: 0, defaultCurrency: "INR", quotes: [] } satisfies z.infer<typeof state>;
const read = (value: unknown) => state.safeParse(value).data ?? empty;
const select = { id: true, sku: true } as const;
const unavailable = () => new AppError(404, "LOCAL_PRICE_BOOK_UNAVAILABLE", "The local display price book is unavailable.");

export function registerLocalPriceBook(app: express.Express, options: {
  db?: PrismaClient; environment: string; databaseUrl: string; auth: express.RequestHandler;
  limiter: (max: number, milliseconds: number) => express.RequestHandler;
}) {
  const { auth, limiter } = options;
  const admin = "/api/v1/admin/local-price-book";
  const database = (req: express.Request) => {
    if (!options.db || !localCheckoutRequest(options.environment, options.databaseUrl, req)) throw unavailable();
    return options.db;
  };
  const send = (res: express.Response, data: unknown) => res.json({ success: true, data });
  app.get("/api/v1/storefront/local-price-book", limiter(45, 60_000), async (req, res) => {
    const db = database(req);
    const book = read((await db.setting.findUnique({ where: { key } }))?.value);
    const visible = book.quotes.length ? await db.productVariant.findMany({
      where: { id: { in: book.quotes.map(row => row.variantId) }, active: true, product: storefrontProductWhere() },
      select: { id: true },
    }) : [];
    const liveIds = new Set(visible.map(row => row.id));
    const quotes = book.quotes.filter(row => liveIds.has(row.variantId));
    const currencies = [...new Set(quotes.map(row => row.currency))];
    return send(res, { defaultCurrency: currencies.some(code => code === book.defaultCurrency) ? book.defaultCurrency : "INR", currencies, quotes });
  });
  app.get(admin, auth, authorize("settings:read", "products:read"), limiter(35, 60_000), async (req, res) => {
    const db = database(req);
    const book = read((await db.setting.findUnique({ where: { key } }))?.value);
    const variants = await db.productVariant.findMany({ where: { id: { in: book.quotes.map(row => row.variantId) } }, select });
    const skus = new Map(variants.map(row => [row.id, row.sku]));
    return send(res, { ...book, quotes: book.quotes.map(row => ({ ...row, sku: skus.get(row.variantId) ?? "Removed variant" })) });
  });
  app.put(admin, auth, authorize("*"), limiter(25, 60_000), validate(update), async (req, res) => {
    const db = database(req), input = update.parse(req.body);
    const saved = await db.$transaction(async tx => {
      await tx.setting.createMany({ data: { key, value: empty }, skipDuplicates: true });
      await tx.$queryRaw`SELECT \`key\` FROM Setting WHERE \`key\` = ${key} FOR UPDATE`;
      const current = read((await tx.setting.findUniqueOrThrow({ where: { key } })).value);
      if (current.revision !== input.revision) throw new AppError(409, "LOCAL_PRICE_BOOK_CHANGED", "Reload the price book before saving.");
      const next = { ...current, revision: current.revision + 1, defaultCurrency: input.defaultCurrency };
      const change = input.change;
      let changedVariantId: string | undefined;
      if (change) {
        const variantId = "variantId" in change ? change.variantId : (await tx.productVariant.findFirst({ where: { sku: change.sku, product: { deletedAt: null } }, select }))?.id;
        if (!variantId) throw new AppError(404, "VARIANT_NOT_FOUND", "Enter a saved SKU.");
        changedVariantId = variantId;
        next.quotes = next.quotes.filter(item => item.variantId !== variantId || item.currency !== change.currency);
        if (change.amountMinor !== null) next.quotes.push({ variantId, currency: change.currency, amountMinor: change.amountMinor });
        if (next.quotes.length > 500) throw new AppError(422, "LOCAL_PRICE_BOOK_LIMIT", "Remove an existing display price before adding another.");
      }
      if (next.defaultCurrency !== "INR" && !next.quotes.some(item => item.currency === next.defaultCurrency))
        throw new AppError(422, "LOCAL_PRICE_BOOK_DEFAULT", "Save a display price in that currency before making it the default.");
      await tx.setting.update({ where: { key }, data: { value: next } });
      await tx.auditLog.create({ data: { userId: req.principal!.sub, action: "catalog.local_display_price_updated", resource: "Setting", resourceId: key,
        after: { revision: next.revision, defaultCurrency: next.defaultCurrency, ...(change ? { variantId: changedVariantId, currency: change.currency, amountMinor: change.amountMinor } : {}) } } });
      return { revision: next.revision };
    }, { isolationLevel: "ReadCommitted" });
    return send(res, saved);
  });
}
