import crypto from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { CommerceStore } from "../src/store.js";
import { PrismaPersistence } from "../src/persistence.js";
import { refundSchema } from "../src/schemas.js";

it("treats a repeated order status as a no-op for history, audits and manual tracking", () => {
  const store = new CommerceStore();
  const order = store.createOrder({ status: "SHIPPED", lines: [], subtotal: 100, tax: 0, shipping: 0, discount: 0, total: 100,
    idempotencyKey: crypto.randomUUID(), shipment: { id: "manual-fixture", provider: "manual", status: "SHIPPED", createdAt: new Date().toISOString(), events: [] } });
  const history = structuredClone(order.history);
  const auditCount = store.auditLogs.length;
  store.transitionOrder(order.id, "SHIPPED", "fixture-staff");
  expect(order.history).toEqual(history);
  expect(order.shipment!.events).toHaveLength(0);
  expect(store.auditLogs).toHaveLength(auditCount);
});

function memoryCapture(total = 100) {
  const store = new CommerceStore();
  const order = store.createOrder({ status: "PAID", lines: [], subtotal: total, tax: 0, shipping: 0, discount: 0, total, idempotencyKey: crypto.randomUUID(),
    payment: { provider: "fixture", externalId: "captured-fixture", status: "CAPTURED", amount: total, currency: "INR", refunds: [] } });
  return { store, order };
}
it("rejects sub-paise and non-finite refunds before any mutation", async () => {
  const { store, order } = memoryCapture();
  const persistence = new PrismaPersistence();
  try {
    for (const amount of [Number.MIN_VALUE, 0, -1, 0.001, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(refundSchema.safeParse({ amount, reason: "Fixture adjustment" }).success).toBe(false);
      expect(() => store.beginRefund(order.id, amount, `invalid:${amount}`, "Fixture adjustment")).toThrow();
      await expect(persistence.beginRefund(order.id, amount, `invalid:${amount}`, "Fixture adjustment")).rejects.toMatchObject({ code: "REFUND_AMOUNT_INVALID" });
    }
    expect(order.payment!.refunds).toHaveLength(0); expect(store.auditLogs).toHaveLength(0);
  } finally { await persistence.disconnect(); }
});
it("accepts an exact final paise refund after a decimal split", () => {
  const { store, order } = memoryCapture(0.3);
  const first = store.beginRefund(order.id, 0.1, "first", "Fixture adjustment");
  store.completeRefund(order.id, first.refund.id, "confirmed-first");
  const last = store.beginRefund(order.id, 0.2, "last", "Fixture adjustment");
  store.completeRefund(order.id, last.refund.id, "confirmed-last");
  expect(order.payment).toMatchObject({ status: "REFUNDED", refundedAmount: 0.3 });
});
it.each(["SUCCEEDED", "FAILED"])("keeps returned flow pending until the last overlapping refund settles after %s", result => {
  const { store, order } = memoryCapture();
  order.status = "RETURNED";
  store.returns.set("returned-fixture", { id: "returned-fixture", orderId: order.id, reason: "Fixture", status: "RECEIVED", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
  // The adjustment was started before the physical return was received.
  order.payment!.refunds!.push({ id: "generic", amount: 60, status: "PENDING", reason: "Fixture adjustment", idempotencyKey: "generic", createdAt: new Date().toISOString() });
  const linked = store.beginRefund(order.id, 40, "linked", "Fixture return", undefined, "returned-fixture");
  if (result === "SUCCEEDED") store.completeRefund(order.id, linked.refund.id, "confirmed-linked");
  else store.failRefund(order.id, linked.refund.id);
  expect(order.status).toBe("REFUND_PENDING");
  store.completeRefund(order.id, "generic", "confirmed-generic");
  expect(order.status).toBe(result === "SUCCEEDED" ? "REFUNDED" : "RETURNED");
});

describe.skipIf(process.env.RUN_DB_TESTS !== "1")("refund completion concurrency", () => {
  it("keeps a fully refunded capture REFUNDED when distinct provider confirmations arrive together", async () => {
    const base = new PrismaClient();
    let aggregates = 0, releaseFirst: (() => void) | undefined;
    const secondReached = new Promise<void>(resolve => { releaseFirst = resolve; });
    const extended = base.$extends({ query: { refund: { aggregate: async ({ args, query }) => {
      const result = await query(args);
      aggregates += 1;
      if (aggregates === 1) await Promise.race([secondReached, new Promise(resolve => setTimeout(resolve, 200))]);
      else releaseFirst!();
      return result;
    } } } });
    const persistence = new PrismaPersistence(extended as unknown as PrismaClient);
    const id = crypto.randomUUID(), paymentId = crypto.randomUUID(), firstId = crypto.randomUUID(), secondId = crypto.randomUUID();
    try {
      await base.order.create({ data: { id, number: `AUDIT-${id}`, status: "PAID", subtotal: 100, tax: 0, shipping: 0, discount: 0, total: 100,
        addressSnapshot: {}, idempotencyKey: `audit-checkout:${id}`, payments: { create: { id: paymentId, provider: "fixture", externalId: `payment-${id}`, status: "CAPTURED", amount: 100, currency: "INR", idempotencyKey: `audit-payment:${id}`,
          refunds: { create: [{ id: firstId, amount: 40, status: "PENDING", reason: "Approved fixture adjustment", idempotencyKey: `audit-refund-a:${id}` }, { id: secondId, amount: 60, status: "PENDING", reason: "Approved fixture adjustment", idempotencyKey: `audit-refund-b:${id}` }] } } } } });
      await Promise.all([persistence.completeRefund(firstId, `confirmed-a-${id}`), persistence.completeRefund(secondId, `confirmed-b-${id}`)]);
      const payment = await base.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { refunds: true } });
      expect(payment.refunds.every(refund => refund.status === "SUCCEEDED")).toBe(true);
      expect(payment.status).toBe("REFUNDED");
    } finally {
      await base.auditLog.deleteMany({ where: { resource: "refund", resourceId: { in: [firstId, secondId] } } });
      await base.refund.deleteMany({ where: { paymentId } });
      await base.payment.deleteMany({ where: { id: paymentId } });
      await base.order.deleteMany({ where: { id } });
      await base.$disconnect();
    }
  });
  it.each(["SUCCEEDED", "FAILED"])("reconciles overlapping generic and linked refunds after the linked %s result", async result => {
    const p = new PrismaPersistence(), id = crypto.randomUUID(), paymentId = crypto.randomUUID(), returnId = crypto.randomUUID();
    let refundIds: string[] = [];
    try {
      await p.db.order.create({ data: { id, number: `AUDIT-FLOW-${id}`, status: "RETURNED", subtotal: 100, tax: 0, shipping: 0, discount: 0, total: 100, addressSnapshot: {}, idempotencyKey: `audit-flow:${id}`,
        payments: { create: { id: paymentId, provider: "fixture", externalId: `payment-${id}`, status: "CAPTURED", amount: 100, currency: "INR", idempotencyKey: `audit-flow-pay:${id}` } },
        returns: { create: { id: returnId, status: "RECEIVED", reason: "Fixture return" } } } });
      const generic = await p.db.refund.create({ data: { paymentId, amount: 60, status: "PENDING", reason: "Fixture adjustment", idempotencyKey: `audit-generic:${id}` } });
      const linked = await p.beginRefund(id, 40, `audit-linked:${id}`, "Fixture return", undefined, returnId);
      refundIds = [generic.id, linked.refund.id];
      if (result === "SUCCEEDED") await p.completeRefund(linked.refund.id, `linked-confirmed-${id}`);
      else await p.failRefund(linked.refund.id);
      expect((await p.db.order.findUniqueOrThrow({ where: { id } })).status).toBe("REFUND_PENDING");
      await p.completeRefund(generic.id, `generic-confirmed-${id}`);
      expect((await p.db.order.findUniqueOrThrow({ where: { id } })).status).toBe(result === "SUCCEEDED" ? "REFUNDED" : "RETURNED");
      if (result === "SUCCEEDED") {
        // Replaying an already completed result must not mutate a later workflow.
        await p.db.order.update({ where: { id }, data: { status: "RETURN_REQUESTED" } });
        const before = await p.db.auditLog.count({ where: { resource: "refund", resourceId: { in: refundIds } } });
        await p.completeRefund(linked.refund.id, `linked-confirmed-${id}`);
        expect((await p.db.order.findUniqueOrThrow({ where: { id } })).status).toBe("RETURN_REQUESTED");
        expect(await p.db.auditLog.count({ where: { resource: "refund", resourceId: { in: refundIds } } })).toBe(before);
      }
    } finally {
      await p.db.auditLog.deleteMany({ where: { resource: "refund", resourceId: { in: refundIds } } });
      await p.db.refund.deleteMany({ where: { paymentId } }); await p.db.returnRequest.deleteMany({ where: { id: returnId } });
      await p.db.payment.deleteMany({ where: { id: paymentId } }); await p.db.order.deleteMany({ where: { id } }); await p.disconnect();
    }
  });
  it("uses integer paise for durable split-refund reservation and failed-key retry caps", async () => {
    const p = new PrismaPersistence(), id = crypto.randomUUID(), paymentId = crypto.randomUUID();
    try {
      await p.db.order.create({ data: { id, number: `AUDIT-PAISE-${id}`, status: "PAID", subtotal: 0.3, tax: 0, shipping: 0, discount: 0, total: 0.3, addressSnapshot: {}, idempotencyKey: `audit-paise:${id}`,
        payments: { create: { id: paymentId, provider: "fixture", externalId: `payment-${id}`, status: "CAPTURED", amount: 0.3, currency: "INR", idempotencyKey: `audit-paise-pay:${id}` } } } });
      const first = await p.beginRefund(id, 0.1, `paise-first:${id}`, "Fixture adjustment"); await p.completeRefund(first.refund.id, `paise-first-confirmed:${id}`);
      const last = await p.beginRefund(id, 0.2, `paise-last:${id}`, "Fixture adjustment"); await p.failRefund(last.refund.id);
      const retry = await p.beginRefund(id, 0.2, `paise-last:${id}`, "Fixture adjustment");
      expect(retry.refund.id).toBe(last.refund.id); await p.completeRefund(last.refund.id, `paise-last-confirmed:${id}`);
      expect((await p.db.payment.findUniqueOrThrow({ where: { id: paymentId } })).status).toBe("REFUNDED");
    } finally {
      const refunds = await p.db.refund.findMany({ where: { paymentId }, select: { id: true } });
      await p.db.auditLog.deleteMany({ where: { resource: "refund", resourceId: { in: refunds.map(refund => refund.id) } } });
      await p.db.refund.deleteMany({ where: { paymentId } }); await p.db.payment.deleteMany({ where: { id: paymentId } }); await p.db.order.deleteMany({ where: { id } }); await p.disconnect();
    }
  });

});
