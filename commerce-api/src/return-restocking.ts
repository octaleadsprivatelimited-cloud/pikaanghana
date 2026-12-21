import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { reimbursementRecords, manualReimbursementSource } from "./manual-reimbursements.js";

const uuid = z.string().uuid();
const selection = z.object({ itemId: uuid, sellable: z.number().int().min(0).max(1000), damaged: z.number().int().min(0).max(1000) }).strict()
  .refine(item => item.sellable + item.damaged > 0);
export const returnStockRequest = z.object({
  items: z.array(selection).min(1).max(100),
  note: z.string().trim().min(5).max(500),
  confirmedInspection: z.literal(true),
}).strict().refine(input => new Set(input.items.map(item => item.itemId)).size === input.items.length, "Choose each return line once.");

const restockAction = "return.inventory_inspected";

async function readEvidence(db: Prisma.TransactionClient, id: string) {
  const request = await db.returnRequest.findUnique({ where: { id }, select: {
    id: true, orderId: true, status: true,
    refund: { select: { status: true, amount: true } },
    items: { orderBy: { id: "asc" }, select: {
      id: true, quantity: true, condition: true, restocked: true,
      orderItem: { select: { name: true, sku: true, variantId: true, orderId: true, inventoryTracked: true } },
    } },
  } });
  if (!request) throw new AppError(404, "RETURN_NOT_FOUND", "Return request not found.");
  const inspections = await db.auditLog.findMany({ where: { resource: "return_request", resourceId: id, action: restockAction }, orderBy: { createdAt: "asc" }, select: { id: true, after: true, createdAt: true } });
  const damaged = new Map<string, number>();
  const notRestocked = new Map<string, number>();
  for (const record of inspections) {
    const after = record.after as { items?: Array<{ itemId: string; damaged: number; notRestocked?: number }> } | null;
    for (const item of after?.items ?? []) {
      damaged.set(item.itemId, (damaged.get(item.itemId) ?? 0) + item.damaged);
      notRestocked.set(item.itemId, (notRestocked.get(item.itemId) ?? 0) + (item.notRestocked ?? 0));
    }
  }
  const reimbursed = request.status === "REFUNDED" && (request.refund
    ? request.refund.status === "SUCCEEDED" && Number(request.refund.amount) > 0
    : reimbursementRecords(await db.orderHistory.findMany({ where: { orderId: request.orderId, source: manualReimbursementSource }, select: { source: true, metadata: true } })).some(record => record.returnRequestId === id));
  return {
    ...request, inspections, reimbursed,
    items: request.items.map(item => ({ ...item, damaged: damaged.get(item.id) ?? 0, notRestocked: notRestocked.get(item.id) ?? 0,
      remaining: Math.max(0, item.quantity - item.restocked - (damaged.get(item.id) ?? 0) - (notRestocked.get(item.id) ?? 0)) })),
  };
}

export async function readReturnStock(db: PrismaClient, id: string) {
  const evidence = await readEvidence(db, id);
  return {
    canInspect: evidence.reimbursed,
    items: evidence.items.map(({ id, quantity, condition, restocked, damaged, notRestocked, remaining, orderItem }) => ({
      id, quantity, condition, restocked, damaged, ...(orderItem.inventoryTracked ? {} : { inventoryTracked: false, notRestocked }), remaining, name: orderItem.name, sku: orderItem.sku,
    })),
    inspectionCount: evidence.inspections.length,
  };
}

export async function inspectReturnStock(db: PrismaClient, id: string, actor: string, operation: string, input: z.infer<typeof returnStockRequest>) {
  if (!/^[A-Za-z0-9_-]{8,96}$/.test(operation)) throw new AppError(400, "IDEMPOTENCY_KEY_REQUIRED", "The inspection needs a valid request ID.");
  const hash = (value: string) => createHash("sha256").update(value).digest("hex");
  const items = [...input.items].sort((a, b) => a.itemId.localeCompare(b.itemId));
  const operationKey = hash(`return-inspection:${id}:${actor}:${operation}`);
  const bodyHash = hash(JSON.stringify({ items, note: input.note }));
  const target = await db.returnRequest.findUnique({ where: { id }, select: { orderId: true } });
  if (!target) throw new AppError(404, "RETURN_NOT_FOUND", "Return request not found.");
  await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${target.orderId} FOR UPDATE`;
    const evidence = await readEvidence(tx, id);
    const replay = evidence.inspections.find(record => (record.after as { operationKey?: string } | null)?.operationKey === operationKey);
    if (replay) {
      if ((replay.after as { bodyHash?: string })?.bodyHash !== bodyHash) throw new AppError(409, "IDEMPOTENCY_CONFLICT", "This inspection request was used for different quantities.");
      return;
    }
    if (!evidence.reimbursed) throw new AppError(409, "RETURN_REFUND_REQUIRED", "A confirmed reimbursement is required before restocking this return.");
    for (const selection of items) {
      const line = evidence.items.find(item => item.id === selection.itemId);
      if (!line || line.orderItem.orderId !== target.orderId || selection.sellable + selection.damaged > line.remaining)
        throw new AppError(409, "RETURN_INSPECTION_QUANTITY", "The inspected quantity exceeds the remaining units on the return.");
    }
    const observed = items.map(item => {
      const { variantId, inventoryTracked } = evidence.items.find(line => line.id === item.itemId)!.orderItem;
      return { ...item, variantId, inventoryTracked };
    });
    const movements = observed.flatMap(item => {
      return item.inventoryTracked && item.sellable > 0 ? [item] : [];
    }).sort((a, b) => a.variantId.localeCompare(b.variantId));
    for (const movement of movements) {
      const inventory = await tx.inventory.findUnique({ where: { variantId: movement.variantId }, select: { id: true } });
      if (!inventory) throw new AppError(409, "RETURN_INVENTORY_MISSING", "Inventory for a returned option could not be found.");
      const changed = await tx.inventory.updateMany({ where: { id: inventory.id, tracked: true, onHand: { lte: 2_147_483_647 - movement.sellable } },
        data: { onHand: { increment: movement.sellable }, version: { increment: 1 } } });
      if (!changed.count) {
        const current = await tx.inventory.findUnique({ where: { id: inventory.id }, select: { tracked: true } });
        if (current?.tracked === false) throw new AppError(409, "INVENTORY_NOT_TRACKED", "Enable inventory tracking before restocking this previously tracked option.");
        throw new AppError(409, "RETURN_INVENTORY_LIMIT", "The adjusted stock would exceed the inventory limit.");
      }
      await tx.returnItem.update({ where: { id: movement.itemId }, data: { restocked: { increment: movement.sellable } } });
      await tx.inventoryMovement.create({ data: { inventoryId: inventory.id, quantity: movement.sellable, reason: "RETURN_SELLABLE_RESTOCK",
        referenceId: id, idempotencyKey: `return-restock:${operationKey}:${movement.itemId}` } });
    }
    await tx.auditLog.create({ data: {
      userId: actor, action: restockAction, resource: "return_request", resourceId: id,
      after: { operationKey, bodyHash, note: input.note, items: observed.map(({ variantId: _id, inventoryTracked, ...item }) => ({
        ...item, ...(!inventoryTracked && { notRestocked: item.sellable }),
      })) },
    } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
  return readReturnStock(db, id);
}
