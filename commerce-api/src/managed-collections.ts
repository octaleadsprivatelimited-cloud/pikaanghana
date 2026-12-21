import { Prisma, type ManagedCollection, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { storefrontProductWhere } from "./catalog-publication.js";
import type { CollectionAdminList, CollectionDraft, CollectionRecord, CollectionRule, PublishedCollection, PublishedCollectionDetail } from "./managed-collection-contract.js";

const collectionLimit = 150;
const manualLimit = 150;
const productChoiceLimit = 1500;
const uuid = z.uuid().toLowerCase();
const slug = z.string().trim().max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const revision = z.number().int().min(1).max(2_000_000_000);
const position = z.number().int().min(0).max(9999);
const status = z.enum(["DRAFT", "ACTIVE"]);
const publicProduct = (now = new Date()) => ({ ...storefrontProductWhere(now), variants: { some: { active: true } } }) satisfies Prisma.ProductWhereInput;
const safeImage = (value: string) => {
  if (!value || /^\/uploads\/[A-Za-z0-9][A-Za-z0-9_.-]+$/.test(value)) return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch { return false; }
};

const rulesInput = z.object({
  match: z.enum(["ALL", "ANY"]),
  items: z.array(z.discriminatedUnion("field", [
    z.object({ field: z.literal("CATEGORY"), value: uuid }).strict(),
    z.object({ field: z.literal("BRAND"), value: uuid }).strict(),
    z.object({ field: z.literal("NAME"), value: z.string().trim().min(2).max(80) }).strict(),
    z.object({ field: z.literal("IN_STOCK"), value: z.enum(["yes", "no"]) }).strict(),
  ])).max(8),
}).strict();
const draftInput = z.object({
  title: z.string().trim().min(2).max(120), slug, description: z.string().trim().max(10000),
  imageUrl: z.string().trim().max(2000).refine(safeImage, "Use an HTTPS image or a local uploaded image"), imageAlt: z.string().trim().max(200),
  seoTitle: z.string().trim().max(70), seoDescription: z.string().trim().max(170), status, mode: z.enum(["MANUAL", "RULE"]),
  featured: z.boolean(), position, publishAt: z.iso.datetime().nullable(), productIds: z.array(uuid).max(manualLimit), rules: rulesInput,
}).strict();

function validateDraft(input: CollectionDraft, context: z.RefinementCtx) {
  if (input.status === "DRAFT" && input.publishAt) context.addIssue({ code: "custom", path: ["publishAt"], message: "Choose Active to schedule publication." });
  if (input.imageUrl && !input.imageAlt) context.addIssue({ code: "custom", path: ["imageAlt"], message: "Describe the collection image." });
  if (new Set(input.productIds).size !== input.productIds.length) context.addIssue({ code: "custom", path: ["productIds"], message: "Select each product once." });
  if ((input.mode === "MANUAL" && input.rules.items.length) || (input.mode === "RULE" && (input.productIds.length || !input.rules.items.length))) {
    context.addIssue({ code: "custom", path: ["mode"], message: "Use product selections for manual collections or conditions for automatic collections." });
  }
}

export const collectionIdParams = z.object({ id: uuid }).strict();
export const collectionSlugParams = z.object({ slug }).strict();
export const collectionCreateSchema = draftInput.superRefine(validateDraft);
export const collectionUpdateSchema = draftInput.extend({ revision }).superRefine(validateDraft);
export const collectionDeleteSchema = z.object({ revision }).strict();
export const collectionBulkSchema = z.object({
  changes: z.array(z.object({ id: uuid, revision, position: position.optional(), featured: z.boolean().optional(), status: status.optional() }).strict()
    .refine(change => change.position !== undefined || change.featured !== undefined || change.status !== undefined)).min(1).max(25),
}).strict().refine(input => new Set(input.changes.map(change => change.id)).size === input.changes.length, "Select each collection once.");

const includeItems = { items: { select: { productId: true }, orderBy: { position: "asc" } } } as const;
type RecordWithItems = Prisma.ManagedCollectionGetPayload<{ include: typeof includeItems }>;
type Reader = Prisma.TransactionClient | PrismaClient;
const listOrder = [{ position: "asc" }, { title: "asc" }, { id: "asc" }] as const;
const publicOrder = [{ featured: "desc" }, ...listOrder] as const;
const activeAt = (now: Date) => ({ status: "ACTIVE", OR: [{ publishAt: null }, { publishAt: { lte: now } }] } satisfies Prisma.ManagedCollectionWhereInput);

function adminRecord(row: RecordWithItems): CollectionRecord {
  return { id: row.id, title: row.title, slug: row.slug, description: row.description, imageUrl: row.imageUrl || "", imageAlt: row.imageAlt || "",
    seoTitle: row.seoTitle || "", seoDescription: row.seoDescription || "", status: row.status as CollectionRecord["status"], mode: row.mode as CollectionRecord["mode"],
    featured: row.featured, position: row.position, publishAt: row.publishAt?.toISOString() ?? null, revision: row.revision,
    updatedAt: row.updatedAt.toISOString(), productIds: row.items.map(item => item.productId), rules: rulesInput.parse(row.rules),
  };
}

function publicRecord(row: ManagedCollection): PublishedCollection {
  return { title: row.title, slug: row.slug, description: row.description, imageUrl: row.imageUrl || "", imageAlt: row.imageAlt || "",
    seoTitle: row.seoTitle || "", seoDescription: row.seoDescription || "", featured: row.featured, updatedAt: row.updatedAt.toISOString(),
  };
}

export async function collectionAdminList(db: Reader): Promise<CollectionAdminList> {
  const [rows, products, categories, brands] = await Promise.all([
    db.managedCollection.findMany({ include: includeItems, orderBy: [...listOrder], take: collectionLimit }),
    db.product.findMany({ where: { deletedAt: null }, orderBy: [{ name: "asc" }, { id: "asc" }], select: { id: true, name: true, status: true }, take: productChoiceLimit + 1 }),
    db.category.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.brand.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  const bounded = products.slice(0, productChoiceLimit);
  if (products.length > productChoiceLimit) {
    const known = new Set(bounded.map(product => product.id));
    const previouslySelected = [...new Set(rows.flatMap(row => row.items.filter(item => !known.has(item.productId)).map(item => item.productId)))];
    if (previouslySelected.length) bounded.push(...await db.product.findMany({ where: { id: { in: previouslySelected }, deletedAt: null }, select: { id: true, name: true, status: true } }));
  }
  return { items: rows.map(adminRecord), products: bounded, categories, brands, productChoicesTruncated: products.length > productChoiceLimit };
}

function productRule(db: Reader, rule: CollectionRule): Prisma.ProductWhereInput {
  switch (rule.field) {
    case "CATEGORY": return { categoryId: rule.value };
    case "BRAND": return { brandId: rule.value };
    case "NAME": return { name: { contains: rule.value.replace(/[\\%_]/g, "\\$&") } };
    case "IN_STOCK": {
      const available = { active: true, inventory: { is: { OR: [{ tracked: false }, { onHand: { gt: db.inventory.fields.reserved } }] } } } satisfies Prisma.ProductVariantWhereInput;
      return { variants: rule.value === "yes" ? { some: available } : { none: available } };
    }
  }
}

function ruleWhere(db: Reader, collection: { rules: Prisma.JsonValue }): Prisma.ProductWhereInput {
  const parsed = rulesInput.parse(collection.rules);
  const conditions = parsed.items.map(rule => productRule(db, rule));
  return parsed.match === "ANY" ? { OR: conditions } : { AND: conditions };
}

async function publicProductIds(db: Reader, row: RecordWithItems, now: Date): Promise<string[]> {
  if (row.mode === "RULE") {
    const products = await db.product.findMany({ where: { AND: [publicProduct(now), ruleWhere(db, row)] }, orderBy: [{ name: "asc" }, { id: "asc" }], select: { id: true } });
    return products.map(product => product.id);
  }
  const ids = row.items.map(item => item.productId);
  if (!ids.length) return [];
  const active = new Set((await db.product.findMany({ where: { ...publicProduct(now), id: { in: ids } }, select: { id: true } })).map(product => product.id));
  return ids.filter(id => active.has(id));
}

export async function listPublishedCollections(db: Reader, now = new Date()): Promise<PublishedCollection[]> {
  return (await db.managedCollection.findMany({ where: activeAt(now), orderBy: [...publicOrder], take: collectionLimit })).map(publicRecord);
}

export async function readPublishedCollection(db: Reader, key: string, now = new Date()): Promise<PublishedCollectionDetail | null> {
  const row = await db.managedCollection.findFirst({ where: { ...activeAt(now), slug: key }, include: includeItems });
  return row ? { ...publicRecord(row), productIds: await publicProductIds(db, row, now) } : null;
}

export async function matchingCollectionProducts(db: Reader, collectionIds: string[], productIds: string[]): Promise<Set<string>> {
  if (!collectionIds.length || !productIds.length) return new Set();
  const rows = await db.managedCollection.findMany({ where: { ...activeAt(new Date()), id: { in: collectionIds } }, include: includeItems });
  const groups = rows.map(row => row.mode === "RULE" ? ruleWhere(db, row) : { id: { in: row.items.map(item => item.productId) } });
  if (!groups.length) return new Set();
  const matches = await db.product.findMany({ where: { ...publicProduct(), id: { in: productIds }, OR: groups }, select: { id: true } });
  return new Set(matches.map(product => product.id));
}

const stale = () => new AppError(409, "COLLECTION_CHANGED", "This collection changed. Reload it before saving again.");
const missing = () => new AppError(404, "COLLECTION_NOT_FOUND", "Collection not found.");

async function validateReferences(db: Reader, input: CollectionDraft) {
  const categoryIds = [...new Set(input.rules.items.filter(rule => rule.field === "CATEGORY").map(rule => rule.value))];
  const brandIds = [...new Set(input.rules.items.filter(rule => rule.field === "BRAND").map(rule => rule.value))];
  const [products, categories, brands] = await Promise.all([
    input.productIds.length ? db.product.count({ where: { id: { in: input.productIds }, deletedAt: null } }) : 0,
    categoryIds.length ? db.category.count({ where: { id: { in: categoryIds } } }) : 0,
    brandIds.length ? db.brand.count({ where: { id: { in: brandIds } } }) : 0,
  ]);
  if (products !== input.productIds.length || categories !== categoryIds.length || brands !== brandIds.length) throw new AppError(422, "COLLECTION_REFERENCE_INVALID", "Some selected products, categories or brands are unavailable.");
}

function fields(input: CollectionDraft) {
  const { title, slug: handle, description, imageUrl, imageAlt, seoTitle, seoDescription, status, mode, featured, position, rules, publishAt } = input;
  return { title, slug: handle, description, imageUrl: imageUrl || null, imageAlt: imageAlt || null, seoTitle: seoTitle || null, seoDescription: seoDescription || null,
    status, mode, featured, position, rules, publishAt: publishAt ? new Date(publishAt) : null,
  };
}

const membership = (ids: string[]) => ids.map((productId, position) => ({ productId, position }));

async function lockCollection(tx: Reader, id: string, expected: number) {
  const records = await tx.$queryRaw<Array<{ revision: number }>>`SELECT revision FROM \`ManagedCollection\` WHERE id = ${id} FOR UPDATE`;
  if (!records[0]) throw missing();
  if (records[0].revision !== expected) throw stale();
}

async function mutate<T>(db: PrismaClient, run: (tx: Prisma.TransactionClient) => Promise<T>) {
  try { return await db.$transaction(run, { isolationLevel: "ReadCommitted" }); }
  catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2002") throw new AppError(409, "COLLECTION_HANDLE_TAKEN", "A collection already uses this handle.");
      if (error.code === "P2003" || error.code === "P2025" || error.code === "P2034") throw stale();
    }
    throw error;
  }
}

export function createManagedCollection(db: PrismaClient, input: z.infer<typeof collectionCreateSchema>, actorId: string) {
  return mutate(db, async tx => {
    const catalogLock = "catalog:managed-collection-creation";
    await tx.$executeRaw`INSERT INTO \`Setting\` (\`key\`, \`value\`, \`updatedAt\`) VALUES (${catalogLock}, 'true', NOW(3)) ON DUPLICATE KEY UPDATE \`key\` = \`key\``;
    if (await tx.managedCollection.count() >= collectionLimit) throw new AppError(422, "COLLECTION_LIMIT", "The store can have up to 150 managed collections.");
    await validateReferences(tx, input);
    const row = await tx.managedCollection.create({ data: { ...fields(input), items: { create: membership(input.productIds) } }, include: includeItems });
    await tx.auditLog.create({ data: { userId: actorId, action: "collection.created", resource: "collection", resourceId: row.id, after: { revision: row.revision, status: row.status } } });
    return adminRecord(row);
  });
}

export function updateManagedCollection(db: PrismaClient, id: string, input: z.infer<typeof collectionUpdateSchema>, actorId: string) {
  return mutate(db, async tx => {
    await lockCollection(tx, id, input.revision);
    await validateReferences(tx, input);
    await tx.managedCollectionItem.deleteMany({ where: { collectionId: id } });
    const row = await tx.managedCollection.update({ where: { id }, data: { ...fields(input), revision: { increment: 1 }, items: { create: membership(input.productIds) } }, include: includeItems });
    await tx.auditLog.create({ data: { userId: actorId, action: "collection.updated", resource: "collection", resourceId: id, after: { revision: row.revision, status: row.status } } });
    return adminRecord(row);
  });
}

export function deleteManagedCollection(db: PrismaClient, id: string, input: z.infer<typeof collectionDeleteSchema>, actorId: string) {
  return mutate(db, async tx => {
    await lockCollection(tx, id, input.revision);
    const row = await tx.managedCollection.findUniqueOrThrow({ where: { id }, select: { status: true } });
    if (row.status === "ACTIVE") throw new AppError(409, "COLLECTION_UNPUBLISH_REQUIRED", "Move this collection to draft before deleting it.");
    const dependencies = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM \`Coupon\` WHERE JSON_CONTAINS(collectionIds, JSON_QUOTE(${id})) LIMIT 1`;
    if (dependencies.length) throw new AppError(409, "COLLECTION_USED_BY_COUPON", "Remove this collection from discount targeting before deleting it.");
    await tx.managedCollection.delete({ where: { id } });
    await tx.auditLog.create({ data: { userId: actorId, action: "collection.deleted", resource: "collection", resourceId: id, before: { revision: input.revision } } });
    return { id, deleted: true };
  });
}

export function bulkManagedCollections(db: PrismaClient, input: z.infer<typeof collectionBulkSchema>, actorId: string) {
  return mutate(db, async tx => {
    const changes = [...input.changes].sort((a, b) => a.id.localeCompare(b.id));
    for (const change of changes) await lockCollection(tx, change.id, change.revision);
    const updated: CollectionRecord[] = [];
    for (const { id, position, featured, status } of changes) {
      const row = await tx.managedCollection.update({ where: { id }, include: includeItems, data: {
        position, featured, status, ...(status !== undefined && { publishAt: null }), revision: { increment: 1 },
      } });
      updated.push(adminRecord(row));
    }
    await tx.auditLog.create({ data: { userId: actorId, action: "collection.bulk_updated", resource: "collection", after: { ids: changes.map(change => change.id) } } });
    return { items: updated };
  });
}
