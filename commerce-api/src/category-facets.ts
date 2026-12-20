import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { storefrontProductWhere } from "./catalog-publication.js";
import type { CategoryFacetRecord, PublicCategoryFacets } from "./category-facet-contract.js";

const prefix = "catalog:facets:";
const recordSchema = z.object({ revision: z.number().int().min(0).max(2_000_000_000), facets: z.array(z.object({
  name: z.string().trim().min(2).max(40).regex(/^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u), source: z.enum(["VARIANT", "PRODUCT"]),
}).strict()).max(6) }).strict();
export const categoryFacetSchema = recordSchema.refine(record => new Set(record.facets.map(facet => facet.name.toLowerCase())).size === record.facets.length,
  "Choose each filter name once.");
export const categoryFacetParams = z.object({ id: z.uuid().toLowerCase() }).strict();

function parse(value: Prisma.JsonValue | undefined) {
  return recordSchema.safeParse(value).data ?? { revision: 0, facets: [] };
}

export async function readCategoryFacets(db: PrismaClient, id: string): Promise<CategoryFacetRecord> {
  const category = await db.category.findUnique({ where: { id }, select: { id: true } });
  if (!category) throw new AppError(404, "CATEGORY_NOT_FOUND", "Category not found.");
  const row = await db.setting.findUnique({ where: { key: prefix + id }, select: { value: true } });
  return parse(row?.value);
}

export async function listPublicCategoryFacets(db: PrismaClient): Promise<PublicCategoryFacets[]> {
  const rows = await db.setting.findMany({ where: { key: { startsWith: prefix } }, select: { key: true, value: true } });
  const values = new Map(rows.flatMap(row => {
    const facets = parse(row.value).facets;
    return facets.length ? [[row.key.slice(prefix.length), facets] as const] : [];
  }));
  if (!values.size) return [];
  const active = await db.category.findMany({ where: { id: { in: [...values.keys()] }, products: { some: storefrontProductWhere() } }, select: { id: true, name: true } });
  return active.map(category => ({ category: category.name, facets: values.get(category.id)! }));
}

export async function saveCategoryFacets(db: PrismaClient, id: string, input: z.infer<typeof categoryFacetSchema>, actorId: string): Promise<CategoryFacetRecord> {
  const key = prefix + id;
  return db.$transaction(async tx => {
    const category = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM \`Category\` WHERE id = ${id} FOR UPDATE`;
    if (!category.length) throw new AppError(404, "CATEGORY_NOT_FOUND", "Category not found.");
    const current = parse((await tx.setting.findUnique({ where: { key }, select: { value: true } }))?.value);
    if (current.revision !== input.revision) throw new AppError(409, "CATEGORY_FACETS_CHANGED", "Filters changed. Reopen this category before saving.");
    const value = { revision: current.revision + 1, facets: input.facets };
    await tx.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
    await tx.auditLog.create({ data: { userId: actorId, action: "category.filters_saved", resource: "category", resourceId: id, after: { count: value.facets.length, revision: value.revision } } });
    return value;
  }, { isolationLevel: "ReadCommitted" });
}
