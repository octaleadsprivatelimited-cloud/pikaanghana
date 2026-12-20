import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { PrismaPersistence } from "../src/persistence.js";
import { approvalRefundKey, listOrderApprovals, requestOrderApproval, reviewOrderApproval } from "../src/order-approvals.js";
import { completePacking, readPacking, updatePacking } from "../src/order-packing.js";
import { inspectReturnStock, readReturnStock } from "../src/return-restocking.js";
import { commerceDocument, readReturnLabel, readReturnReceipt } from "../src/return-documents.js";
import { markStoreNoticeRead, readStoreNotices, recordStoreNotice, saveNoticePreferences } from "../src/store-notices.js";

describe.skipIf(process.env.RUN_DB_TESTS !== "1")("local order control workflows", () => {
  it("records an approved cancellation and restores committed stock once across competing staff actions", async () => {
    const local = new PrismaPersistence(), db = local.db, id = crypto.randomUUID();
    const actor = crypto.randomUUID(), productId = crypto.randomUUID(), variantId = crypto.randomUUID();
    try {
      await db.user.create({ data: { id: actor, name: "Fixture cancellation reviewer" } });
      const category = await db.category.findFirstOrThrow({ select: { id: true } });
      await db.product.create({ data: { id: productId, slug: `cancel-fixture-${id}`, name: "Fixture product", description: "Fixture product", categoryId: category.id,
        variants: { create: { id: variantId, sku: `CANCEL-${id}`, title: "Fixture option", price: 100, mrp: 100, weightGrams: 100, attributes: {}, inventory: { create: { onHand: 8 } } } },
      } });
      await db.order.create({ data: { id, number: `PG-${id}`, status: "CONFIRMED", subtotal: 200, tax: 0, shipping: 0, total: 200, idempotencyKey: id,
        addressSnapshot: { paymentMethod: "cod" }, items: { create: { variantId, name: "Fixture product", sku: `CANCEL-${id}`, unitPrice: 100, quantity: 2, tax: 0, attributes: {} } },
      } });
      const inventory = await db.inventory.findUniqueOrThrow({ where: { variantId } });
      await db.inventoryMovement.create({ data: { inventoryId: inventory.id, quantity: -2, reason: "ORDER_COMMITTED", referenceId: id } });
      const request = await requestOrderApproval(db, id, actor, crypto.randomUUID(), { type: "CANCEL", reason: "Customer requested local cancellation" });
      const cancel = () => local.transitionOrder(id, "CONFIRMED", "CANCELLED", actor, "ADMIN", undefined, request.id);
      await expect(cancel()).rejects.toMatchObject({ code: "CANCELLATION_APPROVAL_REQUIRED" });
      await reviewOrderApproval(db, id, request.id, actor, { revision: 0, decision: "APPROVE", comment: "Confirmed undispatched COD order" }, true);
      await Promise.all([cancel(), cancel()]);
      expect(await db.order.findUnique({ where: { id } })).toMatchObject({ status: "CANCELLED" });
      expect(await db.inventory.findUnique({ where: { variantId } })).toMatchObject({ onHand: 10 });
      expect(await listOrderApprovals(db, id, false)).toMatchObject([{ id: request.id, status: "EXECUTED" }]);
    } finally {
      await db.auditLog.deleteMany({ where: { userId: actor } });
      await db.orderApproval.deleteMany({ where: { orderId: id } });
      await db.inventoryMovement.deleteMany({ where: { referenceId: id } });
      await db.order.deleteMany({ where: { id } });
      await db.product.deleteMany({ where: { id: productId } });
      await db.user.deleteMany({ where: { id: actor } });
      await local.disconnect();
    }
  });

  it("binds approved amounts to the refund key and keeps review and execution evidence", async () => {
    const local = new PrismaPersistence(), db = local.db, id = crypto.randomUUID();
    const [owner, reviewer] = [crypto.randomUUID(), crypto.randomUUID()];
    try {
      await db.user.createMany({ data: [{ id: owner, name: "Fixture requester" }, { id: reviewer, name: "Fixture reviewer" }] });
      await db.order.create({ data: { id, number: `PG-${id}`, status: "PAID", subtotal: 240, tax: 0, shipping: 0, total: 240, idempotencyKey: id,
        addressSnapshot: {}, payments: { create: { provider: "development", status: "CAPTURED", amount: 240, currency: "INR", externalId: id, idempotencyKey: id } } } });
      const input = { type: "REFUND", amountMinor: 12000, reason: "Fixture approved adjustment" } as const;
      const key = crypto.randomUUID(), request = await requestOrderApproval(db, id, owner, key, input);
      expect((await requestOrderApproval(db, id, owner, key, input)).id).toBe(request.id);
      await expect(requestOrderApproval(db, id, owner, key, { ...input, amountMinor: 1 })).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
      await expect(reviewOrderApproval(db, id, request.id, reviewer, { revision: 0, decision: "APPROVE", comment: "Verified test capture" }, false)).rejects.toMatchObject({ code: "APPROVAL_REVIEW_FORBIDDEN" });
      await expect(local.beginRefund(id, 100, approvalRefundKey(id, request.id), input.reason, reviewer, undefined, request.id)).rejects.toMatchObject({ code: "REFUND_APPROVAL_REQUIRED" });
      const approved = await reviewOrderApproval(db, id, request.id, reviewer, { revision: 0, decision: "APPROVE", comment: "Verified test capture" }, true);
      expect(approved.status).toBe("APPROVED");
      await expect(reviewOrderApproval(db, id, request.id, reviewer, { revision: 0, decision: "REJECT", comment: "Outdated approval action" }, true)).rejects.toMatchObject({ code: "APPROVAL_CHANGED" });
      await expect(local.beginRefund(id, 119, approvalRefundKey(id, request.id), input.reason, reviewer, undefined, request.id)).rejects.toMatchObject({ code: "REFUND_APPROVAL_REQUIRED" });
      const refund = await local.beginRefund(id, 120, approvalRefundKey(id, request.id), input.reason, reviewer, undefined, request.id);
      expect(refund.refund.status).toBe("PENDING");
      expect(await listOrderApprovals(db, id, false)).toEqual([]);
      expect(await listOrderApprovals(db, id, true)).toMatchObject([{ id: request.id, refund: { status: "PENDING" } }]);
      await expect(reviewOrderApproval(db, id, request.id, owner, { revision: 1, decision: "WITHDRAW", comment: "Too late to withdraw now" }, false)).rejects.toMatchObject({ code: "APPROVAL_ALREADY_USED" });
      await local.completeRefund(refund.refund.id, `FIXTURE-REFUND-${id}`, reviewer);
      expect(await listOrderApprovals(db, id, true)).toMatchObject([{ id: request.id, status: "EXECUTED", refund: { status: "SUCCEEDED" } }]);
      const next = await requestOrderApproval(db, id, owner, crypto.randomUUID(), { ...input, amountMinor: 6000 });
      await db.orderApproval.update({ where: { id: next.id }, data: { minimumReviews: 2 } });
      expect((await reviewOrderApproval(db, id, next.id, reviewer, { revision: 0, decision: "APPROVE", comment: "First comparison confirmed" }, true)).status).toBe("REQUESTED");
      await expect(reviewOrderApproval(db, id, next.id, reviewer, { revision: 1, decision: "APPROVE", comment: "Repeated review forbidden" }, true)).rejects.toMatchObject({ code: "DISTINCT_REVIEWER_REQUIRED" });
    } finally {
      const approvalIds = (await db.orderApproval.findMany({ where: { orderId: id }, select: { id: true } })).map(row => row.id);
      await db.auditLog.deleteMany({ where: { OR: [{ resourceId: id }, { resourceId: { in: approvalIds } }] } });
      await db.orderApproval.deleteMany({ where: { orderId: id } });
      await db.refund.deleteMany({ where: { payment: { orderId: id } } });
      await db.payment.deleteMany({ where: { orderId: id } });
      await db.order.deleteMany({ where: { id } });
      await db.user.deleteMany({ where: { id: { in: [owner, reviewer] } } });
      await local.disconnect();
    }
  });

  it("checks warehouse quantities and restocks inspected saleable units exactly once after a verified refund", async () => {
    const local = new PrismaPersistence(), db = local.db, id = crypto.randomUUID(), productId = crypto.randomUUID();
    const [actor, owner, variantId, itemId, returnId, returnItemId] = Array.from({ length: 6 }, () => crypto.randomUUID()) as [string, string, string, string, string, string];
    try {
      await db.user.createMany({ data: [{ id: actor, name: "Warehouse fixture" }, { id: owner, name: "Buyer fixture" }] });
      const category = await db.category.findFirstOrThrow({ select: { id: true } });
      await db.product.create({ data: { id: productId, slug: `return-fixture-${id}`, name: "Synthetic product", description: "Synthetic product", categoryId: category.id,
        variants: { create: { id: variantId, sku: `RETURN-${id}`, barcode: id, title: "Fixture item", price: 100, mrp: 100, weightGrams: 200, attributes: {}, inventory: { create: { onHand: 7, reserved: 2 } } } },
      } });
      await db.order.create({ data: { id, userId: owner, number: `PG-${id}`, status: "PROCESSING", subtotal: 300, tax: 0, shipping: 0, total: 300, idempotencyKey: id, addressSnapshot: { paymentMethod: "cod" },
        items: { create: { id: itemId, variantId, name: "Synthetic product", sku: `RETURN-${id}`, unitPrice: 100, quantity: 3, tax: 0, attributes: {} } },
      } });
      expect(await readPacking(db, id)).toMatchObject({ revision: 0, items: [{ checked: 0 }] });
      await expect(completePacking(db, id, actor!, { revision: 0, confirmed: true })).rejects.toMatchObject({ code: "PACKING_INCOMPLETE" });
      await expect(updatePacking(db, id, actor!, { revision: 0, code: id, count: 4 })).rejects.toMatchObject({ code: "PACKING_QUANTITY_INVALID" });
      expect(await updatePacking(db, id, actor!, { revision: 0, code: id, count: 3 })).toMatchObject({ revision: 1, items: [{ checked: 3 }] });
      expect(await completePacking(db, id, actor!, { revision: 1, confirmed: true })).toMatchObject({ status: "PACKED", packedAt: expect.any(Date) });
      await db.order.update({ where: { id }, data: { status: "RETURNED" } });
      await db.returnRequest.create({ data: { id: returnId, orderId: id, userId: owner, status: "RECEIVED", reason: "Test return",
        items: { create: { id: returnItemId, orderItemId: itemId!, quantity: 3 } },
      } });
      const input = { items: [{ itemId: returnItemId!, sellable: 2, damaged: 1 }], note: "Fixture inspection under good light", confirmedInspection: true as const };
      const key = crypto.randomUUID();
      await expect(inspectReturnStock(db, returnId!, actor!, key, input)).rejects.toMatchObject({ code: "RETURN_REFUND_REQUIRED" });
      const payment = await db.payment.create({ data: { orderId: id, provider: "development", status: "REFUNDED", amount: 300, currency: "INR", idempotencyKey: id } });
      await db.refund.create({ data: { paymentId: payment.id, returnRequestId: returnId, amount: 300, status: "SUCCEEDED", idempotencyKey: id } });
      await db.returnRequest.update({ where: { id: returnId }, data: { status: "REFUNDED" } });
      await Promise.all([inspectReturnStock(db, returnId!, actor!, key, input), inspectReturnStock(db, returnId!, actor!, key, input)]);
      expect(await readReturnStock(db, returnId!)).toMatchObject({ inspectionCount: 1, items: [{ restocked: 2, damaged: 1, remaining: 0 }] });
      expect(await db.inventory.findUnique({ where: { variantId } })).toMatchObject({ onHand: 9, reserved: 2 });
      await expect(inspectReturnStock(db, returnId!, actor!, crypto.randomUUID(), input)).rejects.toMatchObject({ code: "RETURN_INSPECTION_QUANTITY" });
      await expect(readReturnLabel(db, returnId!, actor)).rejects.toMatchObject({ code: "RETURN_LABEL_NOT_FOUND" });
      const receipt = await readReturnReceipt(db, returnId!, owner);
      expect((await commerceDocument("Refund", "pikaanghana fixture", receipt.lines)).subarray(0, 4).toString()).toBe("%PDF");
    } finally {
      await db.auditLog.deleteMany({ where: { resourceId: { in: [id, returnId!] } } });
      await db.inventoryMovement.deleteMany({ where: { referenceId: returnId } });
      await db.refund.deleteMany({ where: { payment: { orderId: id } } });
      await db.returnRequest.deleteMany({ where: { orderId: id } });
      await db.payment.deleteMany({ where: { orderId: id } });
      await db.order.deleteMany({ where: { id } });
      await db.product.deleteMany({ where: { id: productId } });
      await db.user.deleteMany({ where: { id: { in: [actor!, owner!] } } });
      await local.disconnect();
    }
  });

  it("records one safe update per event, respects category preferences and isolates read access", async () => {
    const local = new PrismaPersistence(), db = local.db, owner = crypto.randomUUID(), other = crypto.randomUUID();
    try {
      await db.user.createMany({ data: [{ id: owner, name: "Fixture owner" }, { id: other, name: "Fixture other" }] });
      const record = (template: string) => db.$transaction(tx => recordStoreNotice(tx, owner, template, owner, { orderNumber: "PG-LOCAL", status: "SUCCEEDED", arbitrary: "private@example.test" }));
      await record("refund.succeeded"); await record("refund.succeeded");
      const notices = await readStoreNotices(db, owner);
      expect(notices).toEqual([expect.objectContaining({ target: "returns", reference: "PG-LOCAL", status: "SUCCEEDED" })]);
      expect(JSON.stringify(notices)).not.toContain("private@example.test");
      await expect(markStoreNoticeRead(db, other, notices[0]!.id)).rejects.toMatchObject({ code: "NOTICE_NOT_FOUND" });
      await markStoreNoticeRead(db, owner, notices[0]!.id); await markStoreNoticeRead(db, owner, notices[0]!.id);
      await saveNoticePreferences(db, owner, { orders: false, returns: true, support: true });
      await record("order.confirmed");
      expect(await readStoreNotices(db, owner)).toMatchObject([{ readAt: expect.any(Date) }]);
    } finally {
      await db.setting.deleteMany({ where: { key: `store-notice-preferences:${owner}` } });
      await db.user.deleteMany({ where: { id: { in: [owner, other] } } });
      await local.disconnect();
    }
  });
});
