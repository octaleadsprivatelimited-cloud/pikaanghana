import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { storefrontProductWhere } from "./catalog-publication.js";
import { AppError } from "./errors.js";
import { tradeKitInput, type TradeKitInput, type TradeQuoteInput } from "./trade-contract.js";

const prefix = "trade-kit:";
const record = z.object({ id: z.uuid(), revision: z.number().int().positive(), kit: tradeKitInput }).strict();
type TradeKit = z.infer<typeof record>;
type Db = Prisma.TransactionClient;
const notFound = () => new AppError(404, "TRADE_KIT_NOT_FOUND", "The wholesale kit was not found.");
const kitUnavailable = () => new AppError(409, "TRADE_KIT_UNAVAILABLE", "A wholesale kit is no longer available to this buyer and location.");

export async function adminTradeKits(db: Db) {
  const rows = await db.setting.findMany({ where: { key: { startsWith: prefix } }, orderBy: { updatedAt: "desc" }, select: { value: true }, take: 100 });
  return rows.flatMap(row => {
    const result = record.safeParse(row.value);
    return result.success ? [result.data] : [];
  });
}

export function saveTradeKit(db: PrismaClient, actor: string, input: TradeKitInput, edit?: { id: string; revision: number }) {
  return db.$transaction(async tx => {
    const id = edit?.id ?? randomUUID();
    const key = `${prefix}${id}`;
    if (edit) {
      await tx.$queryRaw`SELECT \`key\` FROM \`Setting\` WHERE \`key\` = ${key} FOR UPDATE`;
      const row = await tx.setting.findUnique({ where: { key }, select: { value: true } });
      if (!row) throw notFound();
      if (record.parse(row.value).revision !== edit.revision) throw new AppError(409, "TRADE_KIT_CHANGED", "This kit changed. Refresh and try again.");
    }
    if (input.active) {
      const activeVariants = await tx.productVariant.count({ where: { id: { in: input.components.map(component => component.variantId) }, active: true, product: storefrontProductWhere() } });
      if (activeVariants !== input.components.length) throw new AppError(422, "TRADE_KIT_VARIANT_UNAVAILABLE", "Choose active, published product options for every kit component.");
    }
    // Serialize the maximum against new or re-enabled kits without involving catalog/price locks.
    const lock = "trade-kit-capacity";
    await tx.$executeRaw`INSERT INTO \`Setting\` (\`key\`, \`value\`, \`encrypted\`, \`updatedAt\`) VALUES (${lock}, '{}', false, NOW(3)) ON DUPLICATE KEY UPDATE \`key\` = \`key\``;
    if (!edit && await tx.setting.count({ where: { key: { startsWith: prefix } } }) >= 100)
      throw new AppError(422, "TRADE_KIT_LIMIT", "Store up to 100 kits. Reuse an existing kit to make a replacement.");
    const value = { id, revision: (edit?.revision ?? 0) + 1, kit: input };
    if (edit) await tx.setting.update({ where: { key }, data: { value } });
    else await tx.setting.create({ data: { key, value, encrypted: false } });
    await tx.auditLog.create({ data: { action: edit ? "trade.kit_updated" : "trade.kit_created", userId: actor, resource: "trade", resourceId: id, after: { revision: value.revision, active: input.active } } });
    return value;
  }, { isolationLevel: "ReadCommitted" });
}

export async function expandTradeKits(db: Db, input: TradeQuoteInput, lock: boolean) {
  const quantities = new Map(input.lines.map(line => [line.variantId, line.quantity]));
  if (lock && input.kits.length) {
    const keys = input.kits.map(kit => `${prefix}${kit.kitId}`).sort();
    await db.$queryRaw`SELECT \`key\` FROM \`Setting\` WHERE \`key\` IN (${Prisma.join(keys)}) ORDER BY \`key\` LOCK IN SHARE MODE`;
  }
  const rows = input.kits.length ? await db.setting.findMany({ where: { key: { in: input.kits.map(line => `${prefix}${line.kitId}`) } }, select: { key: true, value: true } }) : [];
  const byId = new Map(rows.map(row => [row.key.slice(prefix.length), record.parse(row.value)]));
  const kits = [...input.kits].sort((a, b) => a.kitId.localeCompare(b.kitId)).map(selection => {
    const definition = byId.get(selection.kitId);
    if (!definition?.kit.active) throw kitUnavailable();
    for (const component of definition.kit.components)
      quantities.set(component.variantId, (quantities.get(component.variantId) ?? 0) + component.quantity * selection.quantity);
    return { ...selection, name: definition.kit.name, revision: definition.revision, components: definition.kit.components };
  });
  const lines = [...quantities.entries()].map(([variantId, quantity]) => ({ variantId, quantity })).sort((a, b) => a.variantId.localeCompare(b.variantId));
  if (lines.length > 30 || lines.some(line => line.quantity > 1000) || lines.reduce((total, line) => total + line.quantity, 0) > 2500)
    throw new AppError(422, "TRADE_ORDER_QUANTITY_LIMIT", "Use up to 30 product options and 2,500 units in total, with at most 1,000 units of each option including kit components.");
  return { lines, kits };
}

export function availableTradeKits(kits: TradeKit[], options: { id: string; name: string; sku: string; minimum: number; stock: number }[]) {
  const byId = new Map(options.map(option => [option.id, option]));
  return kits.flatMap(({ id, kit }) => {
    const components = kit.components.flatMap(component => {
      const variant = byId.get(component.variantId);
      return variant ? [{ ...variant, units: component.quantity }] : [];
    });
    if (!kit.active || components.length !== kit.components.length) return [];
    const minimum = Math.max(...components.map(component => Math.ceil(component.minimum / component.units)));
    const quantity = Math.min(1000, ...components.map(component => Math.floor(Math.min(component.stock, 1000) / component.units)),
      Math.floor(2500 / components.reduce((total, component) => total + component.units, 0)));
    return [{ id, name: kit.name, description: kit.description, minimum, quantity, components: components.map(({ id, name, sku, units }) => ({ id, name, sku, units })) }];
  });
}
