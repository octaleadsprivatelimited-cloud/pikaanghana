import { createHash, randomBytes } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import type express from "express";
import { z } from "zod";
import { AppError } from "./errors.js";
import { localCheckoutRequest, readLocalCheckoutConfig } from "./local-checkout-payments.js";
import { fixtureInstruments } from "./local-checkout-payment-contract.js";
import type { SecretVault } from "./security.js";
import { validate } from "./validate.js";

const amounts = [50000, 100000, 150000, 250000] as const;
const input = z.object({ id: z.uuid(), amountMinor: z.number().int().refine(amount => amounts.some(choice => choice === amount)),
  instrumentId: z.string().regex(/^[a-z_]{3,32}$/) }).strict();
const purchaseRow = z.object({ cardId: z.uuid(), instrumentId: z.string(), amountMinor: z.number().int(), encryptedCode: z.string(), createdAt: z.string() });
const base = "/api/v1/account/gift-card-purchases";
const unavailable = () => new AppError(404, "LOCAL_GIFT_PURCHASE_UNAVAILABLE", "Local gift card purchases are unavailable.");
const prefix = (userId: string) => `fixture-gift-purchase:${userId}:`;
const buyer = { role: "CUSTOMER", verifiedAt: { not: null }, disabledAt: null } as const;

export function registerLocalGiftPurchase(app: express.Express, options: { db?: PrismaClient; vault: SecretVault;
  environment: string; databaseUrl: string; auth: express.RequestHandler; limiter: (max: number, milliseconds: number) => express.RequestHandler }) {
  const { auth, limiter, vault } = options;
  function local(req: express.Request) {
    if (!options.db || !localCheckoutRequest(options.environment, options.databaseUrl, req)) throw unavailable();
    if (req.principal?.role !== "CUSTOMER") throw new AppError(403, "CUSTOMER_ACCOUNT_REQUIRED", "Sign in as a customer to purchase a sample gift card.");
    return { db: options.db, userId: req.principal.sub };
  }
  function result(row: z.infer<typeof purchaseRow>) {
    const { encryptedCode, ...summary } = row;
    return { ...summary, code: vault.decrypt<string>(encryptedCode) };
  }
  app.get(base, auth, limiter(24, 60_000), async (req, res) => {
    const { db, userId } = local(req);
    const config = await readLocalCheckoutConfig(db);
    const purchases = (await db.setting.findMany({ where: { key: { startsWith: prefix(userId) }, encrypted: true },
      select: { value: true }, orderBy: { updatedAt: "desc" }, take: 30 })).flatMap(({ value }) => {
      const row = purchaseRow.safeParse(value);
      return row.success ? [result(row.data)] : [];
    });
    return res.json({ success: true, data: { enabled: config.enabled && config.mode === "AUTO", amounts, instruments: fixtureInstruments, purchases } });
  });
  app.post(base, auth, limiter(6, 60_000), validate(input), async (req, res) => {
    const { db, userId } = local(req), request = input.parse(req.body);
    const instrument = fixtureInstruments.find(row => row.id === request.instrumentId);
    if (!instrument) throw new AppError(422, "FIXTURE_INSTRUMENT_UNKNOWN", "Choose a supplied test instrument.");
    const purchase = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM User WHERE id = ${userId} FOR UPDATE`;
      if (!await tx.user.findFirst({ where: { id: userId, ...buyer }, select: { id: true } })) throw unavailable();
      const key = prefix(userId) + request.id;
      const existing = await tx.setting.findUnique({ where: { key } });
      if (existing) {
        const previous = purchaseRow.parse(existing.value);
        if (previous.amountMinor !== request.amountMinor || previous.instrumentId !== request.instrumentId)
          throw new AppError(409, "GIFT_PURCHASE_CHANGED", "Use a new reference to change this sample purchase.");
        return { row: previous, replayed: true };
      }
      const config = await readLocalCheckoutConfig(tx);
      if (!config.enabled || config.mode !== "AUTO") throw unavailable();
      if (await tx.setting.count({ where: { key: { startsWith: prefix(userId) } } }) >= 30)
        throw new AppError(422, "GIFT_PURCHASE_LIMIT", "The local sample gift card purchase limit has been reached.");
      const code = `PG-${randomBytes(16).toString("hex").toUpperCase()}`;
      const now = new Date();
      const card = await tx.storeGiftCard.create({ data: { tokenHash: createHash("sha256").update(code).digest("hex"), suffix: code.slice(-4),
        amountMinor: request.amountMinor, balanceMinor: request.amountMinor, expiresAt: new Date(now.getTime() + 365 * 86_400_000) }, select: { id: true } });
      const row = { cardId: card.id, instrumentId: instrument.id, amountMinor: request.amountMinor, encryptedCode: vault.encrypt(code), createdAt: now.toISOString() };
      await tx.setting.create({ data: { key, value: row, encrypted: true } });
      await tx.auditLog.create({ data: { userId, action: "fixture_gift_purchase.captured", resource: "gift_card", resourceId: card.id,
        after: { amountMinor: request.amountMinor, method: instrument.method, test: true } } });
      return { row, replayed: false };
    }, { isolationLevel: "ReadCommitted" });
    return res.status(purchase.replayed ? 200 : 201).json({ success: true, data: result(purchase.row) });
  });
}

export async function removeLocalGiftPurchaseReceipts(tx: Pick<PrismaClient, "setting">, userId: string) {
  await tx.setting.deleteMany({ where: { key: { startsWith: prefix(userId) } } });
}
