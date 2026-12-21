import { once } from "node:events";
import { randomUUID } from "node:crypto";
import express from "express";
import { Prisma, PrismaClient } from "@prisma/client";
import { expect, it } from "vitest";
import { registerLocalGiftPurchase, removeLocalGiftPurchaseReceipts } from "../src/local-gift-purchase.js";
import { claimGiftCard, debitGiftCard, quoteGiftCard } from "../src/store-gift.js";
import { authenticate, SecretVault, signAccessToken } from "../src/security.js";
import { errorHandler } from "../src/errors.js";

it.skipIf(process.env.RUN_DB_TESTS !== "1")("purchases a sample gift card once, shares it with another customer and settles one real local gift ledger entry", async () => {
  const db = new PrismaClient(), orderId = randomUUID(), purchaser = randomUUID(), recipient = randomUUID(), id = randomUUID();
  const authSecret = "synthetic-gift-purchase-payment-secret-000123", configKey = "fixture-checkout:settings";
  const before = await db.setting.findUnique({ where: { key: configKey } });
  const app = express();
  app.use(express.json());
  registerLocalGiftPurchase(app, { db, vault: new SecretVault(authSecret), environment: "test", databaseUrl: process.env.DATABASE_URL || "",
    auth: authenticate(authSecret), limiter: () => (_req, _res, next) => next() });
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1/account/gift-card-purchases`;
  const call = (user: string, body?: object) => fetch(url, { method: body ? "POST" : "GET", headers: { "content-type": "application/json",
    authorization: "Bearer " + signAccessToken({ sub: user, role: "CUSTOMER", permissions: [] }, authSecret) },
    ...(body && { body: JSON.stringify(body) }),
  });
  let cardId: string | undefined;
  try {
    await db.user.createMany({ data: [purchaser, recipient].map(id => ({ id, role: "CUSTOMER", name: "Synthetic gift customer", verifiedAt: new Date() })) });
    await db.setting.upsert({ where: { key: configKey }, create: { key: configKey, value: { enabled: true, mode: "AUTO", revision: 1 } },
      update: { value: { enabled: true, mode: "AUTO", revision: 1 } } });
    const body = { id, amountMinor: 50000, instrumentId: "upi_fixture" };
    const [first, concurrent] = await Promise.all([call(purchaser, body), call(purchaser, body)]);
    expect([first.status, concurrent.status].sort()).toEqual([200, 201]);
    const issued = (await first.json()).data;
    cardId = issued.cardId;
    expect((await concurrent.json()).data).toEqual(issued);
    expect((await call(purchaser, { ...body, amountMinor: 100000 })).status).toBe(409);
    expect((await (await call(recipient)).json()).data.purchases).toEqual([]);
    const saved = await db.setting.findFirstOrThrow({ where: { key: { endsWith: id } } });
    expect(saved.encrypted).toBe(true);
    expect(JSON.stringify(saved.value)).not.toContain(issued.code);
    expect(await claimGiftCard(db, recipient, issued.code)).toMatchObject({ id: cardId, balanceMinor: 50000 });
    await expect(claimGiftCard(db, purchaser, issued.code)).rejects.toMatchObject({ status: 404 });
    const quote = await quoteGiftCard(db, recipient, cardId, 230);
    expect(quote?.amountMinor).toBe(23000);
    await db.order.create({ data: { id: orderId, number: orderId, userId: recipient, idempotencyKey: orderId, addressSnapshot: {},
      subtotal: 230, tax: 0, shipping: 0, total: 230 } });
    await db.$transaction(tx => debitGiftCard(tx, orderId, recipient, cardId!, 23000));
    expect(await db.storeGiftCard.findUnique({ where: { id: cardId } })).toMatchObject({ balanceMinor: 27000 });
    await removeLocalGiftPurchaseReceipts(db, purchaser);
    expect((await (await call(purchaser)).json()).data.purchases).toEqual([]);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    if (before) await db.setting.upsert({ where: { key: configKey }, create: { ...before, value: before.value ?? Prisma.JsonNull },
      update: { value: before.value ?? Prisma.JsonNull, encrypted: before.encrypted } });
    else await db.setting.deleteMany({ where: { key: configKey } });
    await removeLocalGiftPurchaseReceipts(db, purchaser);
    await db.giftRedemption.deleteMany({ where: { orderId } });
    if (cardId) await db.storeGiftCard.deleteMany({ where: { id: cardId } });
    await db.auditLog.deleteMany({ where: { userId: { in: [purchaser, recipient] } } });
    await db.order.deleteMany({ where: { id: orderId } });
    await db.user.deleteMany({ where: { id: { in: [purchaser, recipient] } } });
    await db.$disconnect();
  }
});
