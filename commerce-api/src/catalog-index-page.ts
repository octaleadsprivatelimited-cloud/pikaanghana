import { Prisma, type PrismaClient } from "@prisma/client";
import type { AdminProductQuery } from "./admin-products.js";

const searchPattern = (value: string) => `%${value.replaceAll("=", "==").replaceAll("%", "=%").replaceAll("_", "=_")}%`;
const summary = Prisma.sql`
  FROM Product p JOIN Category c ON c.id = p.categoryId
  LEFT JOIN Brand b ON b.id = p.brandId
`;

export const catalogListIndex = {
  category: true,
  brand: true,
  variants: { include: { inventory: true } },
  media: { orderBy: [{ position: "asc" as const }, { id: "asc" as const }] },
} satisfies Prisma.ProductInclude;

function catalogIndexFilters(query: AdminProductQuery) {
  const search = query.search?.trim().toLowerCase();
  const filters = [Prisma.sql`p.deletedAt IS NULL`];
  if (search) {
    const pattern = searchPattern(search);
    const content = Prisma.sql`CONCAT_WS(' ', p.name, p.slug, c.name, b.name,
        JSON_UNQUOTE(JSON_EXTRACT(p.metadata, '$.productPresentation.typeLabel')),
        JSON_UNQUOTE(JSON_EXTRACT(p.metadata, '$.productPresentation.tags')))`;
    filters.push(Prisma.sql`(${content} COLLATE utf8mb4_unicode_ci LIKE ${pattern} ESCAPE '=' OR EXISTS (
      SELECT 1 FROM ProductVariant v WHERE v.productId = p.id AND
      CONCAT_WS(' ', v.sku, v.title, v.barcode) COLLATE utf8mb4_unicode_ci LIKE ${pattern} ESCAPE '='))`);
  }
  const facetWhere = Prisma.join(filters, " AND ");
  if (query.status && query.status !== "ALL") filters.push(Prisma.sql`p.status = ${query.status}`);
  if (query.category?.trim()) filters.push(Prisma.sql`LOWER(c.name) = ${query.category.trim().toLowerCase()}`);
  return { facetWhere, where: Prisma.join(filters, " AND ") };
}

export async function selectCatalogIndexPage(tx: Prisma.TransactionClient, query: AdminProductQuery) {
  const { where, facetWhere } = catalogIndexFilters(query);
  const direction = query.sortOrder === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  const limit = query.limit ?? 25, page = query.page ?? 1;
  const sort = query.sortBy === "name" ? Prisma.sql`p.name` : query.sortBy === "inventory" ? Prisma.sql`GREATEST(COALESCE((
    SELECT SUM(i.onHand - i.reserved) FROM ProductVariant v
    JOIN Inventory i ON i.variantId = v.id WHERE v.productId = p.id AND v.active = TRUE
  ), 0), 0)` : Prisma.sql`p.updatedAt`;
  type Facet = { value: string; count: bigint };
  const [ids, count, statuses, categories, brands] = await Promise.all([
    tx.$queryRaw<{ id: string }[]>`SELECT p.id ${summary} WHERE ${where} ORDER BY ${sort} ${direction}, p.id ASC LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
    tx.$queryRaw<{ total: bigint }[]>`SELECT COUNT(*) AS total ${summary} WHERE ${where}`,
    tx.$queryRaw<Facet[]>`SELECT p.status AS value, COUNT(*) AS count ${summary} WHERE ${facetWhere} GROUP BY p.status ORDER BY p.status`,
    tx.$queryRaw<Facet[]>`SELECT c.name AS value, COUNT(*) AS count ${summary} WHERE ${facetWhere} GROUP BY c.name ORDER BY c.name`,
    tx.$queryRaw<Facet[]>`SELECT b.name AS value, COUNT(*) AS count ${summary} WHERE ${facetWhere} AND b.name IS NOT NULL GROUP BY b.name ORDER BY b.name`,
  ]);
  const total = Number(count[0]?.total ?? 0), totalPages = Math.max(1, Math.ceil(total / limit));
  const facets = (rows: Facet[]) => rows.map(row => ({ value: row.value, count: Number(row.count) }));
  return { ids: ids.map(row => row.id), pagination: { page, limit, total, totalPages, hasPreviousPage: page > 1, hasNextPage: page < totalPages },
    facets: { statuses: facets(statuses), categories: facets(categories), brands: facets(brands) } };
}

export async function selectCatalogExportIds(tx: Prisma.TransactionClient, query: AdminProductQuery, maxVariants: number) {
  const { where } = catalogIndexFilters(query);
  return tx.$queryRaw<{ id: string }[]>`SELECT p.id ${summary} JOIN ProductVariant csvVariant ON csvVariant.productId = p.id
    WHERE ${where} ORDER BY p.id, csvVariant.id LIMIT ${maxVariants + 1}`;
}

export async function loadCatalogIndexPage(db: PrismaClient, query: AdminProductQuery) {
  return db.$transaction(async tx => {
    const index = await selectCatalogIndexPage(tx, query);
    const products = index.ids.length ? await tx.product.findMany({ where: { id: { in: index.ids } }, include: catalogListIndex }) : [];
    const byId = new Map(products.map(product => [product.id, product]));
    return { ...index, products: index.ids.flatMap(id => {
      const row = byId.get(id);
      return row ? [row] : [];
    }) };
  }, { isolationLevel: "RepeatableRead" });
}
