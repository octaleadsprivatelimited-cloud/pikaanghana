import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import type { z } from "zod";
import { AppError } from "./errors.js";
import type { Principal } from "./security.js";
import type { WarehouseActionInput, warehouseList } from "./warehouse-contract.js";

const stockMax = 1_000_000_000;
const variantSelect = { id: true, sku: true, title: true, product: { select: { name: true } } } as const;
const siteSelect = { id: true, code: true, label: true, address: true, kind: true } as const;
const activePurchases = ["EXPECTED", "PARTIAL"];
const manageOnly = new Set(["SITE", "ASSIGN", "SUPPLIER", "PURCHASE", "CANCEL_PURCHASE"]);
const canManage = (actor: Principal) => actor.permissions.includes("*") || actor.permissions.includes("warehouse:manage");
const warehouseDenied = () => new AppError(404, "WAREHOUSE_NOT_FOUND", "This location is unavailable to your account.");
const invalid = (message: string) => new AppError(422, "WAREHOUSE_INVALID", message);
const conflict = (message: string) => new AppError(409, "WAREHOUSE_CHANGED", message);
const openSites = (actor: Principal): Prisma.WarehouseSiteWhereInput => canManage(actor) ? {} : { assignments: { some: { userId: actor.sub } } };
const siteWhere = (siteId: string, actor: Principal) => ({ id: siteId, ...openSites(actor) });

async function requireSites(tx: Prisma.TransactionClient, actor: Principal, ids: string[], lockAlongside: string[] = []) {
  const sorted = [...new Set([...ids, ...lockAlongside])].sort();
  if (sorted.length) await tx.$queryRaw`SELECT id FROM \`WarehouseSite\` WHERE id IN (${Prisma.join(sorted)}) ORDER BY id FOR UPDATE`;
  const sites = await tx.warehouseSite.findMany({ where: { id: { in: ids }, ...openSites(actor) }, select: siteSelect });
  if (sites.length !== ids.length) throw warehouseDenied();
  return new Map(sites.map(site => [site.id, site]));
}
const canOperateVariant = (variantId: string): Prisma.ProductVariantWhereInput => ({ id: variantId, active: true, product: { deletedAt: null, status: { not: "ARCHIVED" } } });

async function lockWarehouseInventory(tx: Prisma.TransactionClient, ids: string[]) {
  const inventory = await tx.$queryRaw<Array<{ variantId: string; tracked: boolean }>>`SELECT variantId, tracked FROM \`Inventory\` WHERE variantId IN (${Prisma.join(ids.sort())}) ORDER BY variantId FOR UPDATE`;
  if (inventory.some(row => !row.tracked)) throw invalid("Choose variants with inventory tracking enabled for warehouse operations.");
}

async function changeStock(tx: Prisma.TransactionClient, siteId: string, variantId: string, quantity: number) {
  await lockWarehouseInventory(tx, [variantId]);
  const site = await tx.warehouseSite.findUniqueOrThrow({ where: { id: siteId }, select: { kind: true } });
  if (site.kind === "PRIMARY") {
    const inventory = await tx.inventory.findUnique({ where: { variantId } });
    if (!inventory) throw invalid("This variant has no storefront inventory record.");
    const next = inventory.onHand + quantity;
    if (next < inventory.reserved) throw conflict("There are not enough available units after protecting checkout reservations.");
    if (next > stockMax) throw invalid("Quantity exceeds the site stock limit.");
    await tx.inventory.update({ where: { id: inventory.id }, data: { onHand: next, version: { increment: 1 } } });
    return inventory.id;
  }

  const key = { siteId, variantId };
  const existing = await tx.warehouseStock.findUnique({ where: { siteId_variantId: key } });
  const next = (existing?.onHand || 0) + quantity;
  if (next < 0) throw conflict("Not enough stock remains at this location.");
  if (next > stockMax) throw invalid("Quantity exceeds the site stock limit.");
  await tx.warehouseStock.upsert({ where: { siteId_variantId: key }, create: { ...key, onHand: next }, update: { onHand: next } });
  return null;
}

async function recordMovement(tx: Prisma.TransactionClient, action: {
  siteId: string; variantId: string; quantity: number; requestKey: string; reason: string; note: string; referenceId?: string;
}) {
  const inventoryId = await changeStock(tx, action.siteId, action.variantId, action.quantity);
  const movement = await tx.warehouseMovement.create({ data: action, select: { id: true } });
  if (inventoryId)
    await tx.inventoryMovement.create({ data: { inventoryId, referenceId: movement.id, reason: `WAREHOUSE_${action.reason}`,
      quantity: action.quantity, idempotencyKey: `warehouse:${action.requestKey}:${action.siteId}:${action.variantId}` } });
  return movement.id;
}

async function siteAssignments(tx: Prisma.TransactionClient, actor: Principal, input: Extract<WarehouseActionInput, { action: "ASSIGN" }>) {
  await requireSites(tx, actor, [input.siteId]);
  const account = await tx.user.findFirst({ where: { email: input.email, role: { not: "CUSTOMER" }, disabledAt: null }, select: { id: true } });
  if (!account) throw invalid("Choose an active local staff account by its sign-in email.");
  const assignment = { siteId: input.siteId, userId: account.id };
  if (input.active) await tx.warehouseAssignment.upsert({ where: { siteId_userId: assignment }, create: assignment, update: {} });
  else await tx.warehouseAssignment.deleteMany({ where: assignment });
  return input.siteId;
}

async function receivePurchase(tx: Prisma.TransactionClient, actor: Principal, input: Extract<WarehouseActionInput, { action: "RECEIVE" | "CANCEL_PURCHASE" }>) {
  const context = await tx.warehousePurchase.findUnique({ where: { id: input.purchaseId }, select: { siteId: true } });
  if (!context) throw warehouseDenied();
  await requireSites(tx, actor, [context.siteId]);
  const purchase = await tx.warehousePurchase.findUniqueOrThrow({ where: { id: input.purchaseId }, include: { lines: true } });
  if (!activePurchases.includes(purchase.status)) throw conflict("This purchase order is already closed.");
  if (input.action === "CANCEL_PURCHASE") {
    await tx.warehousePurchase.update({ where: { id: purchase.id }, data: { status: "CANCELLED", closedAt: new Date() } });
    return purchase.id;
  }
  const lines = new Map(purchase.lines.map(line => [line.variantId, line]));
  for (const receipt of [...input.lines].sort((a, b) => a.variantId.localeCompare(b.variantId))) {
    const line = lines.get(receipt.variantId);
    if (!line || receipt.quantity > line.quantity - line.received)
      throw conflict("A receipt exceeds the remaining ordered units. Refresh the purchase order.");
    line.received += receipt.quantity;
    await tx.warehousePurchaseLine.update({ where: { purchaseId_variantId: { purchaseId: purchase.id, variantId: receipt.variantId } }, data: { received: line.received } });
    await recordMovement(tx, { siteId: purchase.siteId, ...receipt, requestKey: input.requestKey, reason: "PURCHASE_RECEIVED", note: input.note, referenceId: purchase.id });
  }
  const complete = purchase.lines.every(line => line.received === line.quantity);
  await tx.warehousePurchase.update({ where: { id: purchase.id }, data: { status: complete ? "RECEIVED" : "PARTIAL", closedAt: complete ? new Date() : null } });
  return purchase.id;
}

async function settleTransfer(tx: Prisma.TransactionClient, actor: Principal, input: Extract<WarehouseActionInput, { action: "TRANSFER_RECEIPT" | "TRANSFER_RETURN" }>) {
  const context = await tx.warehouseTransfer.findUnique({ where: { id: input.transferId }, select: { fromId: true, toId: true } });
  if (!context) throw warehouseDenied();
  const receiving = input.action === "TRANSFER_RECEIPT";
  const siteId = receiving ? context.toId : context.fromId;
  await requireSites(tx, actor, [siteId], [context.fromId, context.toId]);
  await tx.$queryRaw`SELECT id FROM \`WarehouseTransfer\` WHERE id = ${input.transferId} FOR UPDATE`;
  const transfer = await tx.warehouseTransfer.findUniqueOrThrow({ where: { id: input.transferId } });
  if (transfer.status !== "IN_TRANSIT") throw conflict("This transfer is already closed.");
  await recordMovement(tx, { siteId, variantId: transfer.variantId, quantity: transfer.quantity, requestKey: input.requestKey,
    reason: receiving ? "TRANSFER_RECEIVED" : "TRANSFER_RETURNED", note: input.note, referenceId: transfer.id });
  await tx.warehouseTransfer.update({ where: { id: transfer.id }, data: { status: receiving ? "RECEIVED" : "RETURNED", closedAt: new Date() } });
  return transfer.id;
}

async function applyWarehouseAction(tx: Prisma.TransactionClient, actor: Principal, input: WarehouseActionInput): Promise<string> {
  switch (input.action) {
    case "SITE": {
      return (await tx.warehouseSite.create({ data: { code: input.code, label: input.label, kind: input.kind, address: input.address } })).id;
    }
    case "ASSIGN":
      return siteAssignments(tx, actor, input);
    case "SUPPLIER": {
      const { code, name, email, phone, address, active } = input;
      const data = { code, name, email, phone, address, active };
      if (!input.supplierId) return (await tx.warehouseSupplier.create({ data })).id;
      const updated = await tx.warehouseSupplier.updateMany({ where: { id: input.supplierId, revision: input.revision ?? -1 },
        data: { ...data, revision: { increment: 1 } } });
      if (!updated.count) throw conflict("This supplier changed. Refresh before editing.");
      return input.supplierId;
    }
    case "PURCHASE": {
      await requireSites(tx, actor, [input.siteId]);
      await tx.$queryRaw`SELECT id FROM \`WarehouseSupplier\` WHERE id = ${input.supplierId} FOR UPDATE`;
      const supplier = await tx.warehouseSupplier.findFirst({ where: { id: input.supplierId, active: true }, select: { id: true } });
      if (!supplier) throw invalid("Select an active supplier.");
      const count = await tx.productVariant.count({ where: { ...canOperateVariant(""), id: { in: input.lines.map(line => line.variantId) } } });
      if (count !== input.lines.length) throw invalid("Choose active inventory variants for the purchase order.");
      await lockWarehouseInventory(tx, input.lines.map(line => line.variantId));
      return (await tx.warehousePurchase.create({ data: { siteId: input.siteId, supplierId: supplier.id, reference: input.reference, status: "EXPECTED",
        expectedAt: new Date(`${input.expectedAt}T00:00:00Z`), lines: { create: input.lines } }, select: { id: true } })).id;
    }
    case "RECEIVE":
    case "CANCEL_PURCHASE":
      return receivePurchase(tx, actor, input);
    case "SEND": {
      if (input.fromId === input.toId) throw invalid("Choose two different locations.");
      await requireSites(tx, actor, [input.fromId, input.toId]);
      if (!await tx.productVariant.count({ where: canOperateVariant(input.variantId) })) throw invalid("Choose an active inventory variant.");
      const transfer = await tx.warehouseTransfer.create({ data: { fromId: input.fromId, toId: input.toId, variantId: input.variantId,
        quantity: input.quantity, reason: input.note, status: "IN_TRANSIT" }, select: { id: true } });
      await recordMovement(tx, { siteId: input.fromId, variantId: input.variantId, quantity: -input.quantity,
        reason: "TRANSFER_SENT", note: input.note, referenceId: transfer.id, requestKey: input.requestKey });
      return transfer.id;
    }
    case "TRANSFER_RECEIPT":
    case "TRANSFER_RETURN":
      return settleTransfer(tx, actor, input);
    case "ADJUST": {
      await requireSites(tx, actor, [input.siteId]);
      if (!await tx.productVariant.count({ where: canOperateVariant(input.variantId) })) throw invalid("Choose an active inventory variant.");
      return recordMovement(tx, { siteId: input.siteId, variantId: input.variantId,
        quantity: input.kind === "STOCK_IN" ? input.quantity : -input.quantity, reason: input.kind, note: input.note, requestKey: input.requestKey });
    }
  }
}

export async function warehouseMutation(db: PrismaClient, actor: Principal, input: WarehouseActionInput) {
  if (manageOnly.has(input.action) && !canManage(actor))
    throw new AppError(403, "WAREHOUSE_MANAGE_REQUIRED", "Permission to manage warehouse settings is required.");
  const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  const { requestKey, action } = input;
  for (let retry = 0; ; retry++) {
    try {
      return await db.$transaction(async tx => {
        await tx.$executeRaw`INSERT INTO \`WarehouseAction\` (requestKey, actorId, fingerprint) VALUES (${requestKey}, ${actor.sub}, ${fingerprint})
          ON DUPLICATE KEY UPDATE requestKey = requestKey`;
        const command = await tx.warehouseAction.findUniqueOrThrow({ where: { requestKey } });
        if (command.actorId !== actor.sub || command.fingerprint !== fingerprint)
          throw conflict("This request key is already attached to a different operation.");
        if (command.result && typeof command.result === "object" && "id" in command.result && typeof command.result.id === "string")
          return { id: command.result.id, replayed: true };

        const id = await applyWarehouseAction(tx, actor, input);
        await tx.auditLog.create({ data: { userId: actor.sub, action: `warehouse.${action.toLowerCase()}`, resource: "warehouse",
          resourceId: id, after: { requestKey, ...(action === "CANCEL_PURCHASE" ? { note: input.note } : {}) } } });
        await tx.warehouseAction.update({ where: { requestKey }, data: { result: { id } } });
        return { id, replayed: false };
      }, { isolationLevel: "ReadCommitted" });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2034" || error.code === "P2010" && String(error.meta?.code) === "1213") && retry < 2) continue;
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
        throw conflict("The location code, supplier code or purchase reference is already in use.");
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003")
        throw conflict("The selected warehouse record changed. Refresh and retry.");
      throw error;
    }
  }
}

export async function findWarehouseVariants(db: PrismaClient, actor: Principal, siteId: string, search: string) {
  if (!await db.warehouseSite.findFirst({ where: siteWhere(siteId, actor), select: { id: true } })) throw warehouseDenied();
  return db.productVariant.findMany({ where: { active: true, NOT: { inventory: { is: { tracked: false } } }, product: { deletedAt: null, status: { not: "ARCHIVED" } },
    OR: [{ sku: { contains: search } }, { barcode: search }, { title: { contains: search } }, { product: { name: { contains: search } } }],
  }, select: variantSelect, take: 24, orderBy: [{ sku: "asc" }, { id: "asc" }] });
}

type WarehouseQuery = z.infer<typeof warehouseList>;
function variantsAtSite(actor: Principal, siteId: string, primary: boolean, search: string): Prisma.ProductVariantWhereInput {
  const filters: Prisma.ProductVariantWhereInput[] = [];
  if (search) filters.push({ OR: [{ sku: { contains: search } }, { barcode: search }, { title: { contains: search } }, { product: { name: { contains: search } } }] });
  if (!primary) filters.push({ OR: [
    { warehouseStock: { some: { siteId } } },
    { warehousePurchaseLines: { some: { purchase: { siteId, status: { in: activePurchases } } } } },
    { warehouseTransfers: { some: { toId: siteId, status: "IN_TRANSIT" } } },
  ] });
  if (!canManage(actor) && !primary) filters.push({ product: { deletedAt: null } });
  return { AND: filters, NOT: { inventory: { is: { tracked: false } } } };
}

async function stockAtSite(db: Prisma.TransactionClient, actor: Principal, siteId: string, primary: boolean, query: WarehouseQuery) {
  const where = variantsAtSite(actor, siteId, primary, query.search), take = 25;
  const [variants, total] = await Promise.all([
    db.productVariant.findMany({ where, select: { ...variantSelect, inventory: { select: { onHand: true, reserved: true } },
      warehouseStock: { where: { siteId }, select: { onHand: true } } },
      orderBy: [{ sku: "asc" }, { id: "asc" }], take, skip: (query.page - 1) * take }),
    db.productVariant.count({ where }),
  ]);
  const ids = variants.map(variant => variant.id);
  const committedRows = primary && ids.length ? await db.$queryRaw<{ variantId: string; committed: bigint }[]>`
    SELECT line.variantId, CAST(SUM(GREATEST(0, line.quantity - COALESCE((
      SELECT SUM(item.quantity)
      FROM ShipmentItem item JOIN Shipment parcel ON parcel.id = item.shipmentId
      WHERE item.orderItemId = line.id AND parcel.status NOT IN ('AWAITING_AWB', 'FAILED', 'CANCELLED', 'COURIER_CANCELLED')
    ), 0))) AS SIGNED) AS committed
    FROM OrderItem line JOIN \`Order\` orders ON orders.id = line.orderId
    WHERE line.variantId IN (${Prisma.join(ids)}) AND line.inventoryTracked = TRUE AND orders.status IN ('CONFIRMED','PAID','PROCESSING','PACKED')
    GROUP BY line.variantId` : [];
  const committed = new Map(committedRows.map(row => [row.variantId, Number(row.committed)]));
  const [purchaseLines, transferLines] = ids.length ? await Promise.all([
    db.warehousePurchaseLine.groupBy({ by: ["variantId"], where: { variantId: { in: ids }, purchase: { siteId, status: { in: activePurchases } } },
      _sum: { quantity: true, received: true } }),
    db.warehouseTransfer.groupBy({ by: ["variantId"], where: { variantId: { in: ids }, toId: siteId, status: "IN_TRANSIT" }, _sum: { quantity: true } }),
  ]) : [[], []];
  const incoming = new Map(purchaseLines.map(line => [line.variantId, (line._sum.quantity ?? 0) - (line._sum.received ?? 0)]));
  for (const line of transferLines) incoming.set(line.variantId, (incoming.get(line.variantId) ?? 0) + (line._sum.quantity ?? 0));

  return { stock: variants.map(({ inventory, warehouseStock, ...variant }) => {
    const onHand = primary ? (inventory?.onHand ?? 0) : (warehouseStock[0]?.onHand ?? 0);
    const reserved = primary ? (inventory?.reserved ?? 0) : 0;
    const outstanding = committed.get(variant.id) ?? 0;
    // Orders leave sellable inventory at payment/COD confirmation, before dispatch.
    // Add back only those committed units still physically waiting to leave the primary site.
    return { variant, onHand: onHand + outstanding, reserved, available: Math.max(0, onHand - reserved), committed: outstanding, incoming: incoming.get(variant.id) ?? 0 };
  }), total, pages: Math.max(1, Math.ceil(total / take)) };
}

export async function warehouseWorkspace(db: PrismaClient, actor: Principal, query: WarehouseQuery) {
  return db.$transaction(async tx => {
    const sites = await tx.warehouseSite.findMany({ where: openSites(actor), orderBy: [{ kind: "asc" }, { code: "asc" }], select: siteSelect, take: 100 });
    const site = query.siteId ? sites.find(item => item.id === query.siteId) : sites[0];
    if (query.siteId && !site) throw warehouseDenied();
    const manager = canManage(actor);
    if (!site) return { site: null, sites, canManage: manager, stock: [], total: 0, pages: 1, suppliers: [], assignments: [], purchases: [], transfers: [], movements: [] };
    const siteId = site.id;
    const [stock, suppliers, assignments, rawPurchases, transfers, movements] = await Promise.all([
      stockAtSite(tx, actor, siteId, site.kind === "PRIMARY", query),
      manager ? tx.warehouseSupplier.findMany({ orderBy: [{ name: "asc" }, { id: "asc" }], take: 250 }) : [],
      manager ? tx.warehouseAssignment.findMany({ where: { siteId }, select: { user: { select: { name: true, email: true } } }, take: 100 }) : [],
      tx.warehousePurchase.findMany({ where: { siteId }, orderBy: [{ closedAt: "asc" }, { createdAt: "desc" }, { id: "asc" }], take: 100,
        select: { id: true, reference: true, expectedAt: true, status: true, createdAt: true, supplier: { select: { name: true } },
          lines: { select: { variantId: true, variant: { select: variantSelect }, quantity: true, received: true, unitCostMinor: true } } } }),
      tx.warehouseTransfer.findMany({ where: { OR: [{ fromId: siteId }, { toId: siteId }] }, orderBy: [{ closedAt: "asc" }, { createdAt: "desc" }, { id: "asc" }],
        take: 100, select: { id: true, fromId: true, toId: true, quantity: true, status: true, createdAt: true, reason: true,
          variant: { select: variantSelect }, from: { select: { label: true } }, to: { select: { label: true } } } }),
      tx.warehouseMovement.findMany({ where: { siteId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 100,
        select: { id: true, createdAt: true, quantity: true, reason: true, note: true, variant: { select: variantSelect } } }),
    ]);
    const purchases = rawPurchases.map(purchase => ({ ...purchase, lines: purchase.lines.map(({ unitCostMinor, ...line }) => ({ ...line, ...(manager && { unitCostMinor }) })) }));
    return { site, sites, canManage: manager, ...stock, suppliers, assignments, purchases, transfers, movements };
  }, { isolationLevel: "RepeatableRead" });
}
