import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { storefrontProductWhere } from "./catalog-publication.js";

export function normalizeStoreSearch(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

const term = z.string().transform(normalizeStoreSearch).pipe(z.string().min(2).max(80).regex(/^[\p{L}\p{M}0-9 &'-]+$/u));
const safePath = z.string().max(160).regex(/^\/(?:shop|(?:product|collections|pages)\/[a-z0-9-]{1,100})$/);
const id = z.string().uuid();
export const catalogSearchRules = z.object({
  synonyms: z.array(z.array(term).min(2).max(8)).max(48),
  redirects: z.array(z.object({ term, path: safePath }).strict()).max(60),
  featured: z.array(z.object({ term, products: z.array(id).min(1).max(12) }).strict()).max(60),
  popular: z.array(term).max(12),
}).strict().superRefine((rules, ctx) => {
  const lists = [rules.synonyms.flat(), rules.redirects.map(row => row.term), rules.featured.map(row => row.term), rules.popular];
  lists.forEach((terms, i) => {
    if (new Set(terms).size !== terms.length) ctx.addIssue({ code: "custom", path: [["synonyms", "redirects", "featured", "popular"][i]!], message: "Use each search phrase once in this section." });
  });
});
export type SearchRules = z.infer<typeof catalogSearchRules>;
export const emptySearchRules: SearchRules = { synonyms: [], redirects: [], featured: [], popular: [] };
const key = "catalog:search-rules";
const revision = z.number().int().min(0);

export const searchRulesUpdate = z.object({ revision, rules: catalogSearchRules }).strict();

export async function loadSearchRules(db?: PrismaClient) {
  const row = db && await db.setting.findUnique({ where: { key } });
  const parsed = searchRulesUpdate.safeParse(row?.value);
  return parsed.success ? parsed.data : { revision: 0, rules: emptySearchRules };
}

export async function saveSearchRules(db: PrismaClient, actor: string, update: z.infer<typeof searchRulesUpdate>) {
  return db.$transaction(async tx => {
    await tx.$executeRaw`INSERT INTO \`Setting\` (\`key\`, value, encrypted, updatedAt) VALUES (${key}, '{}', false, NOW(3)) ON DUPLICATE KEY UPDATE \`key\` = \`key\``;
    await tx.$queryRaw`SELECT \`key\` FROM \`Setting\` WHERE \`key\` = ${key} FOR UPDATE`;
    const previous = searchRulesUpdate.safeParse((await tx.setting.findUniqueOrThrow({ where: { key } })).value);
    if (update.revision !== (previous.success ? previous.data.revision : 0)) throw new AppError(409, "SEARCH_RULES_CHANGED", "Reload the latest search rules before saving.");
    const products = [...new Set(update.rules.featured.flatMap(row => row.products))];
    if (products.length && await tx.product.count({ where: { id: { in: products }, ...storefrontProductWhere() } }) !== products.length)
      throw new AppError(422, "SEARCH_PRODUCT_UNAVAILABLE", "Featured search results must use published products.");
    const value = { revision: update.revision + 1, rules: update.rules };
    await tx.setting.update({ where: { key }, data: { value } });
    await tx.auditLog.create({ data: { userId: actor, action: "catalog.search_rules_updated", resource: "setting", resourceId: key,
      after: { revision: value.revision, synonyms: update.rules.synonyms.length, redirects: update.rules.redirects.length, featured: update.rules.featured.length, popular: update.rules.popular.length } } });
    return value;
  });
}

export function termsForSearch(rules: SearchRules, query: string) {
  const normalized = normalizeStoreSearch(query);
  return rules.synonyms.find(group => group.includes(normalized)) ?? [normalized];
}
