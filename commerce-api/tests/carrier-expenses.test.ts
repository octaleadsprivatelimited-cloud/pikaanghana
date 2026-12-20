import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { carrierExpenseInput, lookupShipmentExpense, merchantExpenseCsv, readMerchantExpenseReport, saveShipmentExpense } from "../src/carrier-expenses.js";
import { PrismaPersistence } from "../src/persistence.js";

it.skipIf(process.env.RUN_DB_TESTS !== "1")("reports invoice-backed freight, reconciled gateway/COD fees and gaps without using customer shipping charges", async () => {
  const persistence = new PrismaPersistence(), { db } = persistence;
  const actor = randomUUID(), orderId = randomUUID(), shipmentId = randomUUID(), unknownId = randomUUID();
  const gatewayId = randomUUID(), pendingId = randomUUID(), codId = randomUUID();
  const awb = `INVOICE-${shipmentId}`, date = "2004-08-28", expenseDate = new Date(date);
  try {
    await db.user.create({ data: { id: actor, name: "Carrier cost fixture" } });
    await db.order.create({ data: { id: orderId, idempotencyKey: orderId, number: `cost-${orderId}`, createdAt: expenseDate,
      addressSnapshot: { contact: { email: "private-cost-fixture@example.test" } }, subtotal: 400, shipping: 99, tax: 0, total: 499, status: "DELIVERED",
    } });
    await db.shipment.createMany({ data: [
      { id: shipmentId, orderId, provider: "manual", courier: "Fixture courier", idempotencyKey: shipmentId, awb, status: "DELIVERED", createdAt: expenseDate },
      { id: unknownId, orderId, provider: "manual", courier: "Other courier", idempotencyKey: unknownId, awb: `NO-COST-${unknownId}`, status: "SHIPPED", createdAt: expenseDate },
    ] });
    await db.paymentSettlement.createMany({ data: [
      { id: gatewayId, provider: "cashfree", reference: "PAID-FIXTURE", requestKey: gatewayId, requestHash: gatewayId, payoutDate: expenseDate, reconciledAt: expenseDate, bankMinor: 5350n, feeMinor: 450n },
      { id: pendingId, provider: "razorpay", reference: "=REVIEW()", requestKey: pendingId, requestHash: pendingId, payoutDate: expenseDate, bankMinor: 2000n, feeMinor: 9200n },
    ] });
    await db.codRemittance.create({ data: { id: codId, courierKey: "fixture courier", courier: "Fixture courier", reference: codId, remittedDate: expenseDate,
      receivedMinor: 2400n, sourceHash: codId, reconciledAt: expenseDate, entries: { create: { awb, position: 1, collectedMinor: 2800n, feeMinor: 400n } },
    } });
    expect((await lookupShipmentExpense(db, awb)).expense).toBeNull();
    expect(carrierExpenseInput.safeParse({ date, amountMinor: -1, reference: "Invoice 130", expectedUpdatedAt: null }).success).toBe(false);
    const looked = await readMerchantExpenseReport(db, { from: date, to: date }, 1);
    expect(looked).toMatchObject({ totals: { CARRIER: null, GATEWAY: "450", COD: "400" }, needsReview: 1, shipmentsWithoutCost: 2 });
    const data = { date, amountMinor: 3840, reference: "Invoice 130", expectedUpdatedAt: null };
    const saved = await saveShipmentExpense(db, actor, shipmentId, data);
    expect(saved.expense).toMatchObject({ amountMinor: "3840", date, reference: "Invoice 130" });
    expect(await saveShipmentExpense(db, actor, shipmentId, data)).toEqual(saved);
    await expect(saveShipmentExpense(db, actor, shipmentId, { ...data, amountMinor: 1900 })).rejects.toMatchObject({ status: 409 });
    const corrected = await saveShipmentExpense(db, actor, shipmentId, { ...data, amountMinor: 3810, expectedUpdatedAt: saved.expense!.updatedAt });
    expect(corrected.expense?.amountMinor).toBe("3810");
    const report = await readMerchantExpenseReport(db, { from: date, to: date }, 1, actor);
    expect(report).toMatchObject({ totals: { CARRIER: "3810", GATEWAY: "450", COD: "400" }, needsReview: 1, shipmentsWithoutCost: 1, total: 4 });
    expect(report.rows.find(row => row.id === pendingId)).toMatchObject({ amountMinor: "9200", verified: false });
    const csv = merchantExpenseCsv(report);
    expect(csv).toContain("38.10"); expect(csv).toContain("'=REVIEW()");
    expect(csv).not.toContain("private-cost-fixture@example.test");
    expect(await db.auditLog.count({ where: { userId: actor } })).toBe(3);
  } finally {
    await db.auditLog.deleteMany({ where: { userId: actor } });
    await db.codRemittance.deleteMany({ where: { id: codId } });
    await db.paymentSettlement.deleteMany({ where: { id: { in: [gatewayId, pendingId] } } });
    await db.shipment.deleteMany({ where: { orderId } });
    await db.order.deleteMany({ where: { id: orderId } });
    await db.user.deleteMany({ where: { id: actor } });
    await persistence.disconnect();
  }
});
