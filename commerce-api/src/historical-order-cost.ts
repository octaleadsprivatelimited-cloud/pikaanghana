import type { Prisma } from "@prisma/client";

type Lot = { count: number; unitMinor: string | null };

export const decimalMinor = (value: Prisma.Decimal) => BigInt(value.mul(100).toFixed(0));
const snapshotMinor = (value?: Prisma.Decimal | null) => value == null ? null : String(decimalMinor(value));

export function orderCostLots(quantity: number, snapshot: Prisma.Decimal | null, attributes: unknown): Lot[] {
  const attributesObject = attributes as { historicalCostLots?: unknown } | null;
  const entries = attributesObject?.historicalCostLots;
  if (Array.isArray(entries) && entries.length && entries.every((entry: Lot) => entry && Number.isSafeInteger(entry.count) && entry.count > 0 && (entry.unitMinor === null || typeof entry.unitMinor === "string" && /^\d{1,12}$/.test(entry.unitMinor))) &&
      entries.reduce((total: number, entry: Lot) => total + entry.count, 0) === quantity) {
    return entries.map((entry: Lot) => ({ count: entry.count, unitMinor: entry.unitMinor }));
  }
  return [{ count: quantity, unitMinor: snapshotMinor(snapshot) }];
}

function keepEarliest(lots: Lot[], remaining: number) {
  return lots.flatMap(lot => {
    const count = Math.min(lot.count, remaining);
    remaining -= count;
    return count > 0 ? [{ count, unitMinor: lot.unitMinor }] : [];
  });
}

/** Preserve committed prices for existing units and capture new basis only for added units. */
export function reviseOrderCost(previous: { quantity: number; unitCostSnapshot: Prisma.Decimal | null; attributes: unknown }, quantity: number, currentCost: Prisma.Decimal | null) {
  const lots = orderCostLots(previous.quantity, previous.unitCostSnapshot, previous.attributes);
  if (quantity < previous.quantity) return keepEarliest(lots, quantity);
  if (quantity === previous.quantity) return lots;
  const unitMinor = snapshotMinor(currentCost), last = lots.at(-1);
  if (last && last.unitMinor === unitMinor) last.count += quantity - previous.quantity;
  else lots.push({ count: quantity - previous.quantity, unitMinor });
  return lots;
}

/** Restocked units recover cost from the latest sold units first. */
export function remainingOrderCost(quantity: number, snapshot: Prisma.Decimal | null, attributes: unknown, restocked: number) {
  const lots = keepEarliest(orderCostLots(quantity, snapshot, attributes), quantity - Math.min(quantity, Math.max(0, restocked)));
  let known = 0n, missingUnits = 0;
  for (const lot of lots) {
    if (lot.unitMinor === null) missingUnits += lot.count;
    else known += BigInt(lot.unitMinor) * BigInt(lot.count);
  }
  return { known, missingUnits };
}
