import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { expect, it } from "vitest";
import { readLocalRecordHistory } from "../src/local-record-history.js";

it.skipIf(process.env.RUN_DB_TESTS !== "1")("pages product audit changes without exposing private fields and presents order and payment state histories", async () => {
  const db = new PrismaClient(), record = randomUUID(), payment = randomUUID();
  const at = new Date("2020-04-07T10:00:00Z");
  try {
    await db.auditLog.createMany({ data: Array.from({ length: 38 }, () => ({ resource: "product", resourceId: record,
      action: "product.saved", before: { status: "DRAFT", credential: "private-test-data" }, after: { status: "ACTIVE", fieldNames: ["status"] }, createdAt: at })) });
    const first = await readLocalRecordHistory(db, { kind: "product", id: record });
    expect(first.items).toHaveLength(30);
    expect(first.next).not.toBeNull();
    const second = await readLocalRecordHistory(db, { kind: "product", id: record }, first.next!);
    expect(second.items).toHaveLength(8);
    expect(new Set([...first.items, ...second.items].map(row => row.id)).size).toBe(38);
    expect(first.items[0]?.before).toEqual({ status: "DRAFT" });
    expect(JSON.stringify(first)).not.toContain("private-test-data");

    await db.order.create({ data: { id: record, number: record, status: "PAID", addressSnapshot: { private: "order data" },
      subtotal: 20, tax: 0, shipping: 0, total: 20, idempotencyKey: record, history: { create: { source: "TEST_PAYMENT", fromStatus: "PENDING", toStatus: "PAID" } },
      payments: { create: { id: payment, provider: "test_fixture", status: "CAPTURED", currency: "INR", amount: 20, idempotencyKey: payment,
        transactions: { create: { providerEventId: payment, kind: "CAPTURED", amount: 20, safePayload: { secret: "order data" } } },
      } },
    } });
    expect((await readLocalRecordHistory(db, { kind: "order", id: record })).items[0]).toMatchObject({ before: { status: "PENDING" }, after: { status: "PAID" } });
    const result = await readLocalRecordHistory(db, { kind: "payment", id: payment });
    expect(result.items[0]).toMatchObject({ action: "payment.captured", after: { amountMinor: 2000 } });
    expect(JSON.stringify(result)).not.toContain("order data");
  } finally {
    await db.auditLog.deleteMany({ where: { resourceId: record } });
    await db.paymentTransaction.deleteMany({ where: { paymentId: payment } });
    await db.payment.deleteMany({ where: { id: payment } });
    await db.order.deleteMany({ where: { id: record } });
    await db.$disconnect();
  }
});
