import type { PrismaClient, Prisma } from "@prisma/client";
import type express from "express";
import { z } from "zod";
import { storefrontProductWhere } from "./catalog-publication.js";
import { AppError } from "./errors.js";
import { localCheckoutRequest } from "./local-checkout-payments.js";
import { localCampaignsAllowed } from "./local-campaigns.js";
import { localMarketPreviewHeader, marketCountries, marketCurrencies, marketPaths, type MarketWorkspace } from "./local-market-contract.js";
import { storefrontLanguages } from "./local-translation-contract.js";
import { authorize } from "./security.js";
import { validate } from "./validate.js";

const key = "local-storefront-markets-v1";
const distinct = (values: string[]) => new Set(values).size === values.length;
const market = z.object({
  country: z.enum(Object.keys(marketCountries) as [keyof typeof marketCountries, ...(keyof typeof marketCountries)[]]),
  name: z.string().trim().min(2).max(64).refine(value => !/[\p{Cc}]/u.test(value), "Enter a single-line market name."),
  language: z.enum(Object.keys(storefrontLanguages) as [keyof typeof storefrontLanguages, ...(keyof typeof storefrontLanguages)[]]),
  currency: z.enum(marketCurrencies),
  enabled: z.boolean(),
  hiddenProductIds: z.array(z.uuid().toLowerCase()).max(100).refine(distinct, "Remove duplicate products.").optional(),
  exclusiveCouponCodes: z.array(z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,40}$/)).max(50).refine(distinct, "Remove duplicate coupon codes.").optional(),
}).strict();
const revision = z.number().int().nonnegative();
const state = z.object({ revision, markets: z.array(market).max(Object.keys(marketCountries).length).refine(rows => new Set(rows.map(row => row.country)).size === rows.length) });
const mutation = z.object({ revision, action: z.enum(["CREATE", "UPDATE"]), market }).strict();
const blank: MarketWorkspace = { revision: 0, markets: [] };
const unavailable = () => new AppError(404, "LOCAL_MARKETS_UNAVAILABLE", "Local markets are unavailable.");
const response = (res: express.Response, data: unknown) => res.set("Cache-Control", "private, no-store").json({ success: true, data });
const productSearch = z.object({ q: z.string().trim().max(100).default(""),
  ids: z.string().max(3700).refine(value => z.array(z.uuid()).max(100).safeParse(value.split(",")).success, "Enter valid product IDs.").optional(),
}).strict();

export async function readLocalMarketWorkspace(tx: Pick<PrismaClient, "setting">): Promise<MarketWorkspace> {
  const setting = await tx.setting.findUnique({ where: { key }, select: { value: true } });
  return setting ? state.parse(setting.value) : blank;
}

export async function localMarketCatalogRules(db: PrismaClient | undefined, environment: string, databaseUrl: string, request: express.Request) {
  const markets = db && localCheckoutRequest(environment, databaseUrl, request) ? (await readLocalMarketWorkspace(db)).markets : [];
  const country = request.get(localMarketPreviewHeader) || request.query.market;
  const enabled = markets.filter(entry => entry.enabled);
  const profile = enabled.find(entry => entry.country === country) ?? enabled.find(entry => entry.country === "IN");
  return { hiddenProducts: new Set(profile?.hiddenProductIds), couponAllowed: (code: string) => couponAllowedInMarket(markets, profile, code) };
}

function couponAllowedInMarket(markets: MarketWorkspace["markets"], profile: MarketWorkspace["markets"][number] | undefined, code: string) {
  const normalized = code.trim().toUpperCase();
  return Boolean(profile?.exclusiveCouponCodes?.includes(normalized)) || !markets.some(entry => entry.exclusiveCouponCodes?.includes(normalized));
}

export async function assertLocalMarketOrder(db: PrismaClient | Prisma.TransactionClient, country: string | undefined, productIds: readonly string[], couponCode?: string,
  { transaction = false }: { transaction?: boolean } = {}) {
  if (transaction) {
    const locked = await db.$queryRaw<{ key: string }[]>`SELECT \`key\` FROM Setting WHERE \`key\` = ${key} LOCK IN SHARE MODE`;
    if (!locked.length) await db.setting.createMany({ data: { key, value: blank }, skipDuplicates: true });
  }
  const { markets } = await readLocalMarketWorkspace(db);
  const allowedCountry = (country || "IN").toUpperCase();
  const selected = markets.find(entry => entry.enabled && entry.country === allowedCountry);
  if (productIds.some(id => selected?.hiddenProductIds?.includes(id)))
    throw new AppError(409, "MARKET_PRODUCT_UNAVAILABLE", "An item in your bag is unavailable for the delivery country.");
  if (couponCode && !couponAllowedInMarket(markets, selected, couponCode))
    throw new AppError(422, "MARKET_COUPON_UNAVAILABLE", "This coupon is unavailable for the delivery country.");
}

type Options = { db?: PrismaClient; environment: string; databaseUrl: string; auth: express.RequestHandler; limiter: (max: number, milliseconds: number) => express.RequestHandler };
export function registerLocalMarkets(app: express.Express, { db, environment, databaseUrl, auth, limiter }: Options) {
  if (!db || !localCampaignsAllowed(environment, databaseUrl)) return;
  const available: express.RequestHandler = (req, _res, next) => localCheckoutRequest(environment, databaseUrl, req) ? next() : next(unavailable());
  app.get(marketPaths.storefront, available, limiter(80, 60_000), async (_req, res) => {
    const { markets } = await readLocalMarketWorkspace(db);
    return response(res, markets.flatMap(({ country, name, language, currency, enabled }) => enabled ? [{ country, name, language, currency }] : []));
  });
  const owner = authorize("*");
  app.get(marketPaths.admin, available, auth, owner, limiter(40, 60_000), async (_req, res) => response(res, await readLocalMarketWorkspace(db)));
  app.get(marketPaths.productSearch, available, auth, owner, limiter(60, 60_000), validate(productSearch, "query"), async (req, res) => {
    const query = productSearch.parse(req.query);
    const ids = query.ids === undefined ? undefined : z.array(z.uuid()).max(100).parse(query.ids.split(","));
    const rows = await db.product.findMany({
      where: ids ? { id: { in: ids }, deletedAt: null } : { ...storefrontProductWhere(), ...(query.q && { OR: [{ name: { contains: query.q } }, { slug: { contains: query.q } }] }) },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: { id: true, name: true },
      take: ids ? 100 : 20,
    });
    return response(res, rows);
  });
  app.put(marketPaths.admin, available, auth, owner, limiter(25, 60_000), validate(mutation), async (req, res) => {
    const input = mutation.parse(req.body);
    const value = await db.$transaction(async tx => {
      // Acquire an exclusive row lock immediately. INSERT IGNORE followed by
      // FOR UPDATE can deadlock two writers upgrading shared duplicate-key locks.
      await tx.$executeRaw`INSERT INTO Setting (\`key\`, \`value\`, updatedAt)
        VALUES (${key}, ${JSON.stringify(blank)}, CURRENT_TIMESTAMP(3))
        ON DUPLICATE KEY UPDATE \`key\` = ${key}`;
      const current = await readLocalMarketWorkspace(tx);
      if (current.revision !== input.revision) throw new AppError(409, "MARKETS_CHANGED", "Reload market settings before saving.");
      const exists = current.markets.some(row => row.country === input.market.country);
      if (input.action === "CREATE" && exists) throw new AppError(409, "MARKET_EXISTS", "This country already has a market.");
      if (input.action === "UPDATE" && !exists) throw new AppError(404, "MARKET_NOT_FOUND", "This country has no configured market.");
      const previous = current.markets.find(row => row.country === input.market.country);
      const candidate = { ...previous, ...input.market };
      const newIds = candidate.hiddenProductIds?.filter(id => !previous?.hiddenProductIds?.includes(id)) ?? [];
      if (newIds.length && await tx.product.count({ where: { id: { in: newIds }, ...storefrontProductWhere() } }) !== newIds.length)
        throw new AppError(422, "MARKET_PRODUCTS_INVALID", "One or more selected products are unavailable.");
      const newCodes = candidate.exclusiveCouponCodes?.filter(code => !previous?.exclusiveCouponCodes?.includes(code)) ?? [];
      if (newCodes.length && await tx.coupon.count({ where: { code: { in: newCodes } } }) !== newCodes.length)
        throw new AppError(422, "MARKET_COUPONS_INVALID", "Create each coupon under Marketing before assigning a market.");
      const next = { revision: current.revision + 1,
        markets: [...current.markets.filter(row => row.country !== candidate.country), candidate].sort((a, b) => a.name.localeCompare(b.name) || a.country.localeCompare(b.country)),
      };
      await tx.setting.update({ where: { key }, data: { value: next } });
      await tx.auditLog.create({ data: { userId: req.principal!.sub, action: "store.market_saved", resource: "local_market", resourceId: candidate.country,
        after: { ...candidate, revision: next.revision } } });
      return next;
    }, { isolationLevel: "ReadCommitted" });
    return response(res, value);
  });
}
