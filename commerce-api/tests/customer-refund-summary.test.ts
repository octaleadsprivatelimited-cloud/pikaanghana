import { Prisma, type PaymentStatus } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PrismaPersistence } from "../src/persistence.js";

const clients: PrismaPersistence[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(clients.splice(0).map(client => client.disconnect()));
});

function fixture(refunds: Array<{ id: string; amount: number; status: string }>) {
  const persistence = new PrismaPersistence();
  clients.push(persistence);
  const createdAt = new Date("2026-12-07T00:00:00Z");
  const payment = {
    id: "customer-payment", orderId: "customer-order", provider: "cashfree", externalId: "provider-payment",
    gatewayTransactionId: "provider-transaction", status: "CAPTURED" as PaymentStatus, amount: new Prisma.Decimal(100), currency: "INR",
    idempotencyKey: "private-payment-key", verifiedAt: createdAt, createdAt,
    order: { id: "customer-order", number: "PG-REFUND-SUMMARY", status: "RETURNED", createdAt },
    transactions: [],
    refunds: refunds.map(refund => ({ ...refund, amount: new Prisma.Decimal(refund.amount), externalId: `provider-${refund.id}`, createdAt })),
  };
  const findMany = vi.spyOn(persistence.db.payment, "findMany").mockResolvedValue([payment]);
  return { persistence, payment, findMany };
}

describe("customer payment refund summaries", () => {
  it("keeps pending and failed refund records visible without counting them as completed refunds", async () => {
    const { persistence, findMany } = fixture([
      { id: "completed", amount: 30, status: "SUCCEEDED" },
      { id: "awaiting-provider", amount: 40, status: "PENDING" },
      { id: "rejected", amount: 15, status: "FAILED" },
    ]);
    const [payment] = await persistence.listCustomerPayments("customer-owner");
    expect(payment).toMatchObject({ refundedAmount: 30, status: "CAPTURED", amount: 100 });
    expect(payment!.refunds).toEqual([
      expect.objectContaining({ id: "completed", amount: 30, status: "SUCCEEDED" }),
      expect.objectContaining({ id: "awaiting-provider", amount: 40, status: "PENDING" }),
      expect.objectContaining({ id: "rejected", amount: 15, status: "FAILED" }),
    ]);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { order: { userId: "customer-owner" } } }));
    expect(JSON.stringify(payment)).not.toContain("private-payment-key");
  });

  it("updates the completed total only after a subsequent read confirms provider success", async () => {
    const { persistence, payment, findMany } = fixture([{ id: "refund", amount: 40, status: "PENDING" }]);
    expect((await persistence.listCustomerPayments("customer-owner"))[0]!.refundedAmount).toBe(0);
    payment.refunds[0]!.status = "SUCCEEDED";
    payment.status = "PARTIALLY_REFUNDED";
    expect((await persistence.listCustomerPayments("customer-owner"))[0]).toMatchObject({ refundedAmount: 40, status: "PARTIALLY_REFUNDED" });
    expect(findMany).toHaveBeenCalledTimes(2);
  });
});
