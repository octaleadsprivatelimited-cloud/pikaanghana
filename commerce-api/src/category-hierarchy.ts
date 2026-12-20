import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { storefrontProductWhere } from "./catalog-publication.js";
import { catalogCategoryHandle, type CatalogCategory, type PublicCatalogCategory } from "./category-hierarchy-contract.js";

const hierarchyLock = "catalog:category-hierarchy";
const depthLimit = 8;
const uuid = z.uuid().toLowerCase();
const output = { id: true, name: true, slug: true, parentId: true } as const;
const orderBy = [{ name: "asc" }, { id: "asc" }] satisfies Prisma.CategoryOrderByWithRelationInput[];
type Database = PrismaClient | Prisma.TransactionClient;

export const hierarchyParams = z.object({ id: uuid }).strict();
export const hierarchyCreate = z.object({ name: z.string().trim().min(2).max(100), parentId: uuid.nullable() }).strict()
  .refine(input => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(catalogCategoryHandle(input.name)), { path: ["name"], message: "Start and end the category name with a letter or number." });
export const hierarchyUpdate = z.object({ parentId: uuid.nullable(), previousParentId: uuid.nullable() }).strict();

export function listCatalogCategoryHierarchy(db: Database) {
  return db.category.findMany({ select: output, orderBy });
}

export async function listPublicCatalogCategoryHierarchy(db: Database): Promise<PublicCatalogCategory[]> {
  const rows = await db.category.findMany({ select: { ...output, products: { select: { id: true }, take: 1,
    where: { ...storefrontProductWhere(), variants: { some: { active: true } } },
  } }, orderBy });
  const byId = new Map(rows.map(row => [row.id, row]));
  const visible = new Set<string>();
  for (const row of rows) {
    if (!row.products.length) continue;
    let current: typeof row | undefined = row;
    const chain = []; const seen = new Set<string>();
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      chain.push(current.id);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    if (!current) chain.forEach(id => visible.add(id));
  }
  return rows.filter(row => visible.has(row.id)).map(({ products, ...row }) => ({ ...row, hasProducts: Boolean(products.length) }));
}

function assertValidParent(rows: CatalogCategory[], id: string | null, parentId: string | null) {
  const byId = new Map(rows.map(row => [row.id, row]));
  if (parentId && !byId.has(parentId)) throw new AppError(422, "CATEGORY_PARENT_UNAVAILABLE", "Choose an existing parent category.");
  if (id) byId.set(id, { ...byId.get(id)!, parentId });
  else byId.set("new", { id: "new", name: "", slug: "", parentId });

  // Check all affected descendants so reparenting an existing subtree cannot
  // introduce a cycle or extend its deepest branch past the public limit.
  const subject = id ?? "new";
  const children = new Map<string, string[]>();
  for (const row of byId.values()) if (row.parentId) children.set(row.parentId, [...(children.get(row.parentId) ?? []), row.id]);
  const affected = [subject], visited = new Set<string>();
  while (affected.length) {
    const current = affected.pop()!;
    if (visited.has(current)) throw new AppError(422, "CATEGORY_CYCLE", "A category cannot be placed inside its own subcategories.");
    visited.add(current);
    affected.push(...(children.get(current) ?? []));
    const chain = new Set<string>();
    let child: string | null = current;
    while (child) {
      if (chain.has(child)) throw new AppError(422, "CATEGORY_CYCLE", "A category cannot be placed inside its own subcategories.");
      chain.add(child);
      child = byId.get(child)?.parentId ?? null;
    }
    if (chain.size > depthLimit) throw new AppError(422, "CATEGORY_DEPTH_LIMIT", "Categories can be nested up to eight levels.");
  }
}

async function change<T>(db: PrismaClient, fn: (tx: Prisma.TransactionClient) => Promise<T>) {
  try {
    return await db.$transaction(async tx => {
      await tx.$executeRaw`INSERT INTO \`Setting\` (\`key\`, \`value\`, \`updatedAt\`) VALUES (${hierarchyLock}, 'true', NOW(3)) ON DUPLICATE KEY UPDATE \`key\` = \`key\``;
      return fn(tx);
    }, { isolationLevel: "ReadCommitted" });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2002") throw new AppError(409, "CATEGORY_SLUG_TAKEN", "A category already uses this handle.");
      if (["P2003", "P2025", "P2034"].includes(error.code)) throw new AppError(409, "CATEGORY_CHANGED", "The categories changed. Reload and try again.");
    }
    throw error;
  }
}

export function createCatalogCategoryHierarchy(db: PrismaClient, input: z.infer<typeof hierarchyCreate>, actorId: string) {
  return change(db, async tx => {
    assertValidParent(await listCatalogCategoryHierarchy(tx), null, input.parentId);
    const row = await tx.category.create({ data: { ...input, slug: catalogCategoryHandle(input.name) }, select: output });
    await tx.auditLog.create({ data: { userId: actorId, action: "category.created", resource: "category", resourceId: row.id, after: { parentId: row.parentId } } });
    return row;
  });
}

export function updateCatalogCategoryHierarchy(db: PrismaClient, id: string, input: z.infer<typeof hierarchyUpdate>, actorId: string) {
  return change(db, async tx => {
    const rows = await listCatalogCategoryHierarchy(tx);
    const current = rows.find(row => row.id === id);
    if (!current) throw new AppError(404, "CATEGORY_NOT_FOUND", "Category not found.");
    if (current.parentId === input.parentId) return current;
    if (current.parentId !== input.previousParentId) throw new AppError(409, "CATEGORY_CHANGED", "The category parent changed. Reload and try again.");
    assertValidParent(rows, id, input.parentId);
    const row = await tx.category.update({ where: { id }, data: { parentId: input.parentId }, select: output });
    await tx.auditLog.create({ data: { userId: actorId, action: "category.reparented", resource: "category", resourceId: row.id,
      before: { parentId: current.parentId }, after: { parentId: row.parentId },
    } });
    return row;
  });
}
