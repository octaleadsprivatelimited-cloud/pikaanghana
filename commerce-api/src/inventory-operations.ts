import { Prisma, type Inventory, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { orderExportDates } from "./orders-export.js";
import { hasTradeDeferredCommitment } from "./trade-deferred.js";

export const inventoryVariantParams = z.object({ variantId: z.uuid() });
export const variantDeleteParams = inventoryVariantParams.extend({ id: z.uuid() });
export const variantDeleteRequest = z.object({ updatedAt: z.iso.datetime({ precision: 3 }) }).strict();
const version = z.number().int().min(0).max(2_147_483_646);
export const inventoryThresholdRequest = z.object({ lowStockAt: z.number().int().min(0).max(1_000_000), version }).strict();
export const inventoryTrackingRequest = z.object({ inventoryTracked: z.boolean(), version }).strict();
export const inventoryCountRequest = z.object({ countedOnHand: z.number().int().min(0).max(1_000_000), version, requestKey: z.uuid(), note: z.string().trim().min(3).max(500) }).strict();
export const inventoryCountsQuery = z.object({ page: z.coerce.number().int().min(1).max(1000).default(1) }).strict();
export const inventoryValuationQuery = z.object({ search: z.string().trim().max(120).default(""), stock: z.enum(["all", "low", "out"]).default("all"), includeArchived: z.enum(["true", "false"]).default("false") }).strict();
export const inventoryValuationPageQuery = inventoryValuationQuery.extend({ page: z.coerce.number().int().min(1).max(200).default(1) });
const discrepancyFilters = z.object({ from: z.iso.date(), to: z.iso.date(), search: z.string().trim().max(120).default(""), direction: z.enum(["all", "shortage", "overage"]).default("all") }).strict();
const boundedDiscrepancyDates = <T extends z.infer<typeof discrepancyFilters>>(input: T) => {
  const { from, until } = orderExportDates(input);
  return Boolean(from && until && until > from && until.getTime() - from.getTime() <= 93 * 86_400_000);
};
const discrepancyDateMessage = "Choose a valid date range of up to 93 days.";
export const inventoryDiscrepancyQuery = discrepancyFilters.refine(boundedDiscrepancyDates, discrepancyDateMessage);
export const inventoryDiscrepancyPageQuery = discrepancyFilters.extend({ page: z.coerce.number().int().min(1).max(200).default(1) }).refine(boundedDiscrepancyDates, discrepancyDateMessage);

export const inventoryRecord = (inventory: Pick<Inventory, "variantId" | "onHand" | "reserved" | "lowStockAt" | "version"> & { tracked?: boolean }) => {
  const available = Math.max(0, inventory.onHand - inventory.reserved);
  const inventoryTracked = inventory.tracked !== false;
  return { variantId: inventory.variantId, onHand: inventory.onHand, reserved: inventory.reserved, lowStockAt: inventory.lowStockAt,
    version: inventory.version, inventoryTracked, available, lowStock: inventoryTracked && available <= inventory.lowStockAt };
};
const missing = () => new AppError(404, "INVENTORY_NOT_FOUND", "Inventory record not found.");
const changed = () => new AppError(409, "INVENTORY_CHANGED", "Stock changed. Refresh inventory before retrying.");

async function inventoryLock(tx: Prisma.TransactionClient, variantId: string) {
  await tx.$queryRaw`SELECT id FROM \`Inventory\` WHERE variantId = ${variantId} FOR UPDATE`;
  const row = await tx.inventory.findUnique({ where: { variantId }, select: { id: true, variantId: true, tracked: true, onHand: true, reserved: true, lowStockAt: true, version: true } });
  if (!row) throw missing();
  return row;
}

export async function updateInventoryTracking(db: PrismaClient, variantId: string, input: z.infer<typeof inventoryTrackingRequest>, actorId: string) {
  return db.$transaction(async tx => {
    const { id, ...current } = await inventoryLock(tx, variantId);
    if (current.tracked === input.inventoryTracked) return inventoryRecord(current);
    if (current.version !== input.version) throw changed();
    if (!input.inventoryTracked) {
      const [siteStock, purchase, transfer, backorder, policy, order, wholesale, replacement, posReturn] = await Promise.all([
        tx.warehouseStock.findFirst({ where: { variantId, onHand: { not: 0 } }, select: { variantId: true } }),
        tx.warehousePurchaseLine.findFirst({ where: { variantId, purchase: { status: { in: ["EXPECTED", "PARTIAL"] } } }, select: { variantId: true } }),
        tx.warehouseTransfer.findFirst({ where: { variantId, status: "IN_TRANSIT" }, select: { id: true } }),
        tx.retailBackorder.findFirst({ where: { variantId, OR: [{ status: "QUEUED" }, { status: "READY", readyUntil: { gt: new Date() } }] }, select: { id: true } }),
        tx.retailBackorderPolicy.findFirst({ where: { variantId, enabled: true }, select: { variantId: true } }),
        tx.orderItem.findFirst({ where: { variantId, inventoryTracked: true,
          order: { status: { in: ["PENDING", "PAYMENT_PENDING", "PAID", "CONFIRMED", "PROCESSING", "PACKED"] } } }, select: { id: true } }),
        hasTradeDeferredCommitment(tx, variantId),
        tx.returnExchange.findFirst({ where: { replacementVariantId: variantId, status: { in: ["REQUESTED", "APPROVED", "RECEIVED"] } }, select: { returnId: true } }),
        tx.localPosReturn.findFirst({ where: { status: "PENDING", OR: [{ replacementId: variantId }, { restock: true, item: { variantId } }] }, select: { id: true } }),
      ]);
      if (current.onHand !== 0 || current.reserved !== 0 || siteStock || purchase || transfer || backorder || policy || order || wholesale || replacement || posReturn)
        throw new AppError(409, "INVENTORY_TRACKING_IN_USE", "Clear physical stock and finish open stock orders, transfers, receipts and backorders before turning tracking off.");
    }
    const updated = await tx.inventory.update({ where: { id }, data: { tracked: input.inventoryTracked, version: { increment: 1 } } });
    await tx.auditLog.create({ data: { userId: actorId, action: "inventory.tracking_updated", resource: "variant", resourceId: variantId,
      before: { inventoryTracked: current.tracked }, after: { inventoryTracked: updated.tracked, version: updated.version },
    } });
    return inventoryRecord(updated);
  }, { isolationLevel: "ReadCommitted" });
}

export async function updateInventoryThreshold(db: PrismaClient, variantId: string, input: z.infer<typeof inventoryThresholdRequest>, actorId: string) {
  return db.$transaction(async tx => {
    const { id, ...current } = await inventoryLock(tx, variantId);
    if (current.lowStockAt === input.lowStockAt) return inventoryRecord(current);
    if (current.version !== input.version) throw changed();
    await tx.inventory.update({ where: { id }, data: { lowStockAt: input.lowStockAt, version: { increment: 1 } } });
    await tx.auditLog.create({ data: { userId: actorId, action: "inventory.threshold_updated", resource: "variant", resourceId: variantId,
      before: { lowStockAt: current.lowStockAt }, after: { lowStockAt: input.lowStockAt },
    } });
    return inventoryRecord({ ...current, lowStockAt: input.lowStockAt, version: current.version + 1 });
  }, { isolationLevel: "ReadCommitted" });
}

const countSummary = (row: { id: string; previousOnHand: number; countedOnHand: number; reserved: number; note: string; createdAt: Date }) => ({
  id: row.id, previousOnHand: row.previousOnHand, countedOnHand: row.countedOnHand, reserved: row.reserved, difference: row.countedOnHand - row.previousOnHand, note: row.note, createdAt: row.createdAt.toISOString(),
});

export async function recordInventoryCount(db: PrismaClient, variantId: string, input: z.infer<typeof inventoryCountRequest>, actorId: string) {
  try {
    return await db.$transaction(async tx => {
      const { id, ...current } = await inventoryLock(tx, variantId);
      const prior = await tx.inventoryStockCount.findUnique({ where: { requestKey: input.requestKey } });
      if (prior) {
        if (prior.inventoryId !== id || prior.expectedVersion !== input.version || prior.countedOnHand !== input.countedOnHand || prior.note !== input.note)
          throw new AppError(409, "INVENTORY_COUNT_REQUEST_USED", "This stock count request was already used with different details.");
        return { count: countSummary(prior), inventory: inventoryRecord(current), replayed: true };
      }
      if (current.version !== input.version) throw changed();
      if (!current.tracked) throw new AppError(409, "INVENTORY_NOT_TRACKED", "Enable inventory tracking before recording a physical count.");
      if (input.countedOnHand < current.reserved) throw new AppError(409, "INVENTORY_COUNT_BELOW_RESERVED", "The physical count is below reserved stock. Review the reservations before recording it.");
      const saved = await tx.inventoryStockCount.create({ data: { inventoryId: id, requestKey: input.requestKey, expectedVersion: input.version, previousOnHand: current.onHand, countedOnHand: input.countedOnHand, reserved: current.reserved, note: input.note } });
      const result = countSummary(saved);
      await tx.inventory.update({ where: { id }, data: { onHand: input.countedOnHand, version: { increment: 1 } } });
      if (result.difference) await tx.inventoryMovement.create({ data: { inventoryId: id, quantity: result.difference, reason: "STOCK_COUNT", referenceId: saved.id, idempotencyKey: `stock-count:${input.requestKey}` } });
      await tx.auditLog.create({ data: { userId: actorId, action: "inventory.stock_counted", resource: "variant", resourceId: variantId,
        before: { onHand: current.onHand }, after: { countId: saved.id, onHand: input.countedOnHand, difference: result.difference },
      } });
      return { count: result, inventory: inventoryRecord({ ...current, onHand: input.countedOnHand, version: current.version + 1 }), replayed: false };
    }, { isolationLevel: "ReadCommitted" });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
      throw new AppError(409, "INVENTORY_COUNT_REQUEST_USED", "This stock count request was already recorded.");
    throw error;
  }
}

export async function listInventoryCounts(db: PrismaClient, variantId: string, page: number) {
  const inventory = await db.inventory.findUnique({ where: { variantId }, select: { id: true } });
  if (!inventory) throw missing();
  const where = { inventoryId: inventory.id };
  const [rows, total] = await db.$transaction([
    db.inventoryStockCount.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * 10, take: 10 }),
    db.inventoryStockCount.count({ where }),
  ]);
  return { items: rows.map(countSummary), page, pages: Math.max(1, Math.ceil(total / 10)), total };
}

export async function deleteUnusedVariant(db: PrismaClient, productId: string, variantId: string, updatedAt: string, actorId: string) {
  const protectedVariant = () => new AppError(409, "VARIANT_REFERENCED", "This variant has stock, history or a saved reference. Keep it inactive.");
  try {
    return await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM \`Product\` WHERE id = ${productId} FOR UPDATE`;
      const product = await tx.product.findFirst({ where: { id: productId, deletedAt: null }, select: { updatedAt: true, _count: { select: { variants: true } } } });
      const variant = await tx.productVariant.findFirst({ where: { id: variantId, productId }, include: { inventory: { include: { _count: { select: { movements: true, stockCounts: true } } } }, _count: { select: { orderItems: true, cartItems: true, media: true } } } });
      if (!variant || !product) throw new AppError(404, "VARIANT_NOT_FOUND", "Variant not found on this product.");
      if (product.updatedAt.toISOString() !== updatedAt) throw new AppError(409, "CATALOG_CHANGED", "The product changed. Reopen it before retrying.");
      if (variant.active || product._count.variants < 2) throw new AppError(409, "VARIANT_DELETE_UNAVAILABLE", "Deactivate the variant and keep at least one other variant on the product.");
      if (variant._count.orderItems || variant._count.cartItems || variant._count.media || variant.inventory?.onHand || variant.inventory?.reserved || variant.inventory?._count.movements || variant.inventory?._count.stockCounts)
        throw protectedVariant();
      const [replacement, draft] = await Promise.all([
        tx.returnExchange.findFirst({ where: { replacementVariantId: variantId }, select: { returnId: true } }),
        tx.$queryRaw<{ id: string }[]>`SELECT id FROM \`DraftOrder\` WHERE status = 'OPEN' AND JSON_SEARCH(payload, 'one', ${variantId}, NULL, '$.lines[*].variantId') IS NOT NULL LIMIT 1`,
      ]);
      if (replacement || draft.length) throw protectedVariant();
      await tx.productVariant.delete({ where: { id: variantId } });
      const time = new Date(Math.max(Date.now(), product.updatedAt.getTime() + 1));
      await tx.product.update({ where: { id: productId }, data: { updatedAt: time } });
      await tx.auditLog.create({ data: { userId: actorId, action: "catalog.variant_deleted", resource: "variant", resourceId: variantId, before: { productId, sku: variant.sku } } });
      return { id: variantId, updatedAt: time.toISOString() };
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && ["P2003", "P2014"].includes(error.code)) throw protectedVariant();
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") throw changed();
    throw error;
  }
}

type ReportFilters = z.infer<typeof inventoryValuationQuery>;
const moneyString = (minor: bigint) => `${minor / 100n}.${String(minor % 100n).padStart(2, "0")}`;
async function reportRows(tx: Prisma.TransactionClient, input: ReportFilters) {
  const terms = input.search ? { OR: [{ sku: { contains: input.search } }, { title: { contains: input.search } }, { barcode: { contains: input.search } }, { product: { name: { contains: input.search } } }] } : {};
  const variants = await tx.productVariant.findMany({ where: { ...terms, product: { deletedAt: null, ...(input.includeArchived === "true" ? {} : { status: { not: "ARCHIVED" } }) } },
    select: { id: true, sku: true, title: true, barcode: true, unitCost: true, inventory: true, product: { select: { name: true, status: true } } },
    orderBy: [{ product: { name: "asc" } }, { sku: "asc" }, { id: "asc" }], take: 5001,
  });
  if (variants.length > 5000) throw new AppError(422, "INVENTORY_REPORT_LIMIT", "More than 5,000 variants match. Narrow the report search.");
  const totals = { onHand: 0, reserved: 0, available: 0, low: 0, out: 0, unpricedUnits: 0, value: 0n };
  const rows = variants.flatMap(variant => {
    if (variant.inventory?.tracked === false) return [];
    const { available, onHand, reserved, lowStock } = inventoryRecord(variant.inventory ?? { variantId: variant.id, onHand: 0, reserved: 0, lowStockAt: 5, version: 0 });
    if ((input.stock === "low" && !lowStock) || (input.stock === "out" && available !== 0)) return [];
    const cost = variant.unitCost === null ? null : BigInt(variant.unitCost.mul(100).toFixed(0));
    const value = cost === null ? null : cost * BigInt(onHand);
    totals.onHand += onHand; totals.reserved += reserved; totals.available += available;
    totals.low += Number(lowStock); totals.out += Number(available === 0);
    if (value === null) totals.unpricedUnits += onHand;
    else totals.value += value;
    return [{ variantId: variant.id, product: variant.product.name, status: variant.product.status, title: variant.title, sku: variant.sku, barcode: variant.barcode,
      onHand, reserved, available, unitCost: cost === null ? null : moneyString(cost), value: value === null ? null : moneyString(value),
    }];
  });
  const { value, ...counted } = totals;
  return { rows, totals: { ...counted, value: moneyString(value) } };
}

export async function inventoryValuation(db: PrismaClient, input: z.infer<typeof inventoryValuationPageQuery>) {
  const { rows, totals } = await db.$transaction(tx => reportRows(tx, input), { isolationLevel: "RepeatableRead" });
  return { items: rows.slice((input.page - 1) * 25, input.page * 25), totals, total: rows.length, page: input.page, pages: Math.max(1, Math.ceil(rows.length / 25)), currency: "INR" };
}

const csvText = (value: string) => `"${(/^[\s\uFEFF]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`;
export async function exportInventoryValuation(db: PrismaClient, input: ReportFilters, actorId: string) {
  const { rows } = await db.$transaction(async tx => {
    const report = await reportRows(tx, input);
    await tx.auditLog.create({ data: { userId: actorId, action: "inventory.report_exported", resource: "inventory", after: { stock: input.stock, records: report.rows.length } } });
    return report;
  }, { isolationLevel: "RepeatableRead" });
  return ["Product,Variant,Product status,SKU,Barcode,On hand,Reserved,Available,Unit cost (INR),On-hand value (INR)", ...rows.map(row => [
    ...[row.product, row.title, row.status, row.sku, row.barcode ?? ""].map(csvText), row.onHand, row.reserved, row.available, row.unitCost ?? "", row.value ?? "",
  ].join(",")), ""].join("\r\n");
}

type DiscrepancyFilters = z.infer<typeof inventoryDiscrepancyQuery>;
async function discrepancyRows(tx: Prisma.TransactionClient, input: DiscrepancyFilters) {
  const { from, until } = orderExportDates(input);
  const recorded = tx.inventoryStockCount.fields.previousOnHand;
  const shortage = { countedOnHand: { lt: recorded } };
  const overage = { countedOnHand: { gt: recorded } };
  const rows = await tx.inventoryStockCount.findMany({
    where: {
      createdAt: { gte: from, lt: until },
      ...(input.direction === "shortage" ? shortage : input.direction === "overage" ? overage : { OR: [shortage, overage] }),
      ...(input.search ? { inventory: { variant: { OR: [
        { sku: { contains: input.search } }, { barcode: { contains: input.search } }, { title: { contains: input.search } }, { product: { name: { contains: input.search } } },
      ] } } } : {}),
    },
    include: { inventory: { select: { variant: { select: { id: true, sku: true, barcode: true, title: true, product: { select: { name: true } } } } } } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 5001,
  });
  if (rows.length > 5000) throw new AppError(422, "INVENTORY_DISCREPANCY_LIMIT", "More than 5,000 counts match. Choose a shorter date range or search by SKU.");
  const totals = { shortageEvents: 0, overageEvents: 0, shortageUnits: 0, overageUnits: 0 };
  const items = rows.map(row => {
    const count = countSummary(row);
    const { id: variantId, sku, barcode, title, product } = row.inventory.variant;
    if (count.difference < 0) { totals.shortageEvents++; totals.shortageUnits -= count.difference; }
    else { totals.overageEvents++; totals.overageUnits += count.difference; }
    return { ...count, variantId, sku, barcode, title, product: product.name };
  });
  return { items, totals };
}

export async function inventoryDiscrepancies(db: PrismaClient, input: z.infer<typeof inventoryDiscrepancyPageQuery>) {
  const { items, totals } = await discrepancyRows(db, input);
  return { items: items.slice((input.page - 1) * 25, input.page * 25), totals, total: items.length, page: input.page, pages: Math.max(1, Math.ceil(items.length / 25)) };
}

export async function exportInventoryDiscrepancies(db: PrismaClient, input: DiscrepancyFilters, actorId: string) {
  const { items } = await db.$transaction(async tx => {
    const report = await discrepancyRows(tx, input);
    await tx.auditLog.create({ data: { userId: actorId, action: "inventory.discrepancies_exported", resource: "inventory",
      after: { from: input.from, to: input.to, direction: input.direction, records: report.items.length },
    } });
    return report;
  }, { isolationLevel: "RepeatableRead" });
  return ["Count ID,Recorded at (UTC),Product,Variant,SKU,Barcode,Recorded on hand,Counted on hand,Reserved,Unit difference,Count note", ...items.map(row => [
    ...[row.id, row.createdAt, row.product, row.title, row.sku, row.barcode ?? ""].map(csvText), row.previousOnHand, row.countedOnHand, row.reserved, row.difference, csvText(row.note),
  ].join(",")), ""].join("\r\n");
}
