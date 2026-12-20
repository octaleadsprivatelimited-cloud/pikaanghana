import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { presentationFromMetadata } from "./product-presentation.js";

const revision = z.iso.datetime({ precision: 3 });
const productVersion = z.object({ id: z.uuid().toLowerCase(), updatedAt: revision }).strict();
export const catalogProductParams = z.object({ id: z.uuid().toLowerCase() }).strict();
export const catalogDuplicateRequest = z.object({ requestId: z.uuid().toLowerCase(), updatedAt: revision }).strict();
export const catalogBulkStatusRequest = z.object({
  status: z.enum(["ACTIVE", "DRAFT", "ARCHIVED"]),
  products: z.array(productVersion).min(1).max(25),
}).strict().refine(input => new Set(input.products.map(product => product.id)).size === input.products.length, "Select each product once");
export const catalogDeleteRequest = z.object({ updatedAt: revision }).strict();

const missingProduct = () => new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
const productChanged = () => new AppError(409, "CATALOG_CHANGED", "A product changed. Refresh the product list before retrying.");
const timestampAfter = (date: Date) => new Date(Math.max(Date.now(), date.getTime() + 1));
const requireRevision = (date: Date, expected: string) => {
  if (date.getTime() !== new Date(expected).getTime()) throw productChanged();
};

async function lockProducts(tx: Prisma.TransactionClient, ids: string[]) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM \`Product\` WHERE id IN (${Prisma.join(ids)}) AND deletedAt IS NULL ORDER BY id FOR UPDATE`;
  if (rows.length !== ids.length) throw missingProduct();
}

function conflict(error: unknown, codes: string[]) {
  return error instanceof Prisma.PrismaClientKnownRequestError && codes.includes(error.code);
}

const copyReceipt = z.object({ actorId: z.string(), sourceId: z.string(), updatedAt: revision, id: z.uuid() }).strict();

export async function duplicateCatalogProduct(db: PrismaClient, id: string, input: z.infer<typeof catalogDuplicateRequest>, actorId: string) {
  const key = `catalog:duplicate:${input.requestId}`;
  const replay = async (tx: Prisma.TransactionClient) => {
    const receipt = await tx.setting.findUnique({ where: { key }, select: { value: true } });
    if (!receipt) return null;
    const saved = copyReceipt.safeParse(receipt.value);
    if (!saved.success || saved.data.actorId !== actorId || saved.data.sourceId !== id || saved.data.updatedAt !== input.updatedAt)
      throw new AppError(409, "CATALOG_DUPLICATE_REQUEST_USED", "This request was used for another product or revision.");
    const copiedProduct = await tx.product.findFirst({ where: { id: saved.data.id, deletedAt: null }, select: { id: true } });
    if (!copiedProduct) throw missingProduct();
    return { id: copiedProduct.id, created: false };
  };
  try {
    return await db.$transaction(async tx => {
      const earlier = await replay(tx);
      if (earlier) return earlier;
      await lockProducts(tx, [id]);
      const concurrent = await replay(tx);
      if (concurrent) return concurrent;
      const source = await tx.product.findUniqueOrThrow({ where: { id }, include: {
        variants: { orderBy: { id: "asc" }, take: 201 },
        media: { orderBy: [{ position: "asc" }, { id: "asc" }], take: 31 },
      } });
      requireRevision(source.updatedAt, input.updatedAt);
      if (!source.variants.length || source.variants.length > 200 || source.media.length > 30)
        throw new AppError(422, "CATALOG_DUPLICATE_LIMIT", "The source needs 1–200 variants and at most 30 media items.");

      const copyId = randomUUID();
      const presentation = presentationFromMetadata(source.metadata);
      const suffix = copyId.replaceAll("-", "");
      const baseHandle = source.slug.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 153).replace(/^-|-$/g, "") || "product";
      const created = await tx.product.create({ data: {
        id: copyId, name: `${source.name.slice(0, 190).trimEnd()} (copy)`, slug: `${baseHandle}-copy-${suffix}`, status: "DRAFT",
        description: source.description, categoryId: source.categoryId, brandId: source.brandId,
        taxRate: source.taxRate, hsnCode: source.hsnCode, specifications: source.specifications ?? Prisma.JsonNull,
        seoTitle: source.seoTitle, seoDescription: source.seoDescription,
        metadata: presentation ? { productPresentation: presentation } : Prisma.JsonNull,
      }, select: { id: true } });
      const variantIds = new Map(source.variants.map(variant => [variant.id, randomUUID()]));
      await tx.productVariant.createMany({ data: source.variants.map((variant, index) => ({
        id: variantIds.get(variant.id)!, productId: created.id,
        sku: `${variant.sku.slice(0, 39).trimEnd()}-CP-${suffix}-${index + 1}`,
        title: variant.title, price: variant.price, mrp: variant.mrp, attributes: variant.attributes ?? Prisma.JsonNull,
        active: variant.active, weightGrams: variant.weightGrams, unitCost: variant.unitCost,
        packageLengthMm: variant.packageLengthMm, packageWidthMm: variant.packageWidthMm, packageHeightMm: variant.packageHeightMm,
      })) });
      await tx.inventory.createMany({ data: [...variantIds.values()].map(variantId => ({ variantId, onHand: 0, reserved: 0 })) });
      if (source.media.length) await tx.productMedia.createMany({ data: source.media.map((item, position) => ({
        productId: created.id, url: item.url, alt: item.alt, type: item.type, position,
        variantId: item.variantId ? variantIds.get(item.variantId) ?? null : null,
      })) });
      await tx.setting.create({ data: { key, value: { actorId, sourceId: id, updatedAt: input.updatedAt, id: created.id } } });
      await tx.auditLog.create({ data: { userId: actorId, action: "catalog.product_duplicated", resource: "Product", resourceId: created.id, after: { sourceId: id } } });
      return { id: created.id, created: true };
    }, { isolationLevel: "ReadCommitted" });
  } catch (error) {
    if (!conflict(error, ["P2002", "P2034"])) throw error;
    const saved = await replay(db);
    if (saved) return saved;
    throw productChanged();
  }
}

export async function bulkCatalogProductStatus(db: PrismaClient, input: z.infer<typeof catalogBulkStatusRequest>, actorId: string) {
  const revisions = new Map(input.products.map(product => [product.id, product.updatedAt]));
  const ids = [...revisions.keys()].sort();
  try {
    return await db.$transaction(async tx => {
      await lockProducts(tx, ids);
      const rows = await tx.product.findMany({ where: { id: { in: ids } }, select: {
        id: true, name: true, status: true, updatedAt: true,
        variants: { where: { active: true }, select: { id: true }, take: 1 },
      } });
      const changed = rows.filter(row => row.status !== input.status);
      // Retries after a committed request are harmless if every selected status already matches.
      if (!changed.length) return { ids, changed: 0 };
      for (const row of rows) {
        requireRevision(row.updatedAt, revisions.get(row.id)!);
        if (input.status === "ACTIVE" && !row.variants.length)
          throw new AppError(409, "ACTIVE_VARIANT_REQUIRED", `${row.name} needs an active variant before it can be published.`);
      }
      for (const row of changed) await tx.product.update({ where: { id: row.id }, data: { status: input.status, updatedAt: timestampAfter(row.updatedAt) } });
      await tx.auditLog.create({ data: { userId: actorId, action: "catalog.product_status_bulk", resource: "catalog",
        before: { products: changed.map(row => ({ id: row.id, status: row.status })) }, after: { ids: changed.map(row => row.id), status: input.status },
      } });
      return { ids, changed: changed.length };
    }, { isolationLevel: "ReadCommitted" });
  } catch (error) {
    if (conflict(error, ["P2025", "P2034"])) throw productChanged();
    throw error;
  }
}

const protectedProduct = () => new AppError(409, "CATALOG_PRODUCT_REFERENCED", "This product has inventory, history or a stored reference. Keep it archived.");

export async function deleteArchivedCatalogProduct(db: PrismaClient, id: string, input: z.infer<typeof catalogDeleteRequest>, actorId: string) {
  try {
    return await db.$transaction(async tx => {
      await lockProducts(tx, [id]);
      const product = await tx.product.findUniqueOrThrow({ where: { id }, select: { status: true, updatedAt: true } });
      requireRevision(product.updatedAt, input.updatedAt);
      if (product.status !== "ARCHIVED") throw new AppError(409, "CATALOG_ARCHIVE_REQUIRED", "Archive this product before deleting it.");

      const [protectedRelations, coupon, draft, replacement, externalMedia, relatedProduct] = await Promise.all([
        tx.product.findFirst({ where: { id, OR: [
          { reviews: { some: {} } }, { wishlistItems: { some: {} } }, { managedCollectionItems: { some: {} } },
          { variants: { some: { OR: [
            { orderItems: { some: {} } }, { cartItems: { some: {} } },
            { inventory: { is: { OR: [{ onHand: { not: 0 } }, { reserved: { not: 0 } }, { movements: { some: {} } }, { stockCounts: { some: {} } }] } } },
          ] } } },
        ] }, select: { id: true } }),
        tx.coupon.findFirst({ where: { productIds: { array_contains: id } }, select: { id: true } }),
        tx.$queryRaw<{ id: string }[]>`SELECT d.id FROM \`DraftOrder\` d JOIN \`ProductVariant\` v ON v.productId = ${id}
          WHERE d.status = 'OPEN' AND JSON_SEARCH(d.payload, 'one', v.id, NULL, '$.lines[*].variantId') IS NOT NULL LIMIT 1`,
        tx.returnExchange.findFirst({ where: { replacementVariantId: { in: (await tx.productVariant.findMany({ where: { productId: id }, select: { id: true } })).map(variant => variant.id) } }, select: { returnId: true } }),
        tx.productMedia.findFirst({ where: { productId: { not: id }, variant: { productId: id } }, select: { id: true } }),
        tx.$queryRaw<{ id: string }[]>`SELECT id FROM \`Product\` WHERE id <> ${id}
          AND JSON_SEARCH(metadata, 'one', ${id}) IS NOT NULL LIMIT 1`,
      ]);
      if (protectedRelations || coupon || draft.length || replacement || externalMedia || relatedProduct.length) throw protectedProduct();

      await tx.product.delete({ where: { id } });
      await tx.auditLog.create({ data: { userId: actorId, action: "catalog.product_deleted", resource: "Product", resourceId: id, before: { status: product.status } } });
      return { id, deleted: true as const };
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    if (conflict(error, ["P2003", "P2014"])) throw protectedProduct();
    if (conflict(error, ["P2025", "P2034"])) throw productChanged();
    throw error;
  }
}
