import type { GstSnapshot } from "./gst-contract.js";
import type { Prisma } from "@prisma/client";

type Allocation = { orderItemId: string; quantity: number };
type Item = { id: string; variantId?: string; quantity: number; unitPrice: Prisma.Decimal; tax: Prisma.Decimal };
type Shipment = { id: string; createdAt: Date; idempotencyKey: string; codExpectedMinor: bigint | null; allocations: Allocation[] };

export const isSplitParcel = (shipment: { idempotencyKey: string }) => shipment.idempotencyKey.startsWith("parcel:");
const minor = (amount: Prisma.Decimal) => BigInt(amount.mul(100).toFixed(0));

export function codParcelAllocator(total: Prisma.Decimal, items: Item[], gst?: GstSnapshot) {
  const totalMinor = minor(total);
  if (totalMinor < 0n || !items.length || items.some(item => !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.unitPrice.isNegative() || item.tax.isNegative())) return null;

  const lines = [...items].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).map(item => {
    const taxed = gst?.lines.find(line => line.variantId === item.variantId && line.quantity === item.quantity);
    const weight = taxed ? BigInt(taxed.taxableMinor + taxed.taxMinor) : minor(item.unitPrice) * BigInt(item.quantity) + minor(item.tax);
    return { id: item.id, quantity: BigInt(item.quantity), weight };
  });
  const useQuantity = lines.every(line => line.weight === 0n);
  let totalWeight = 0n;
  const byItem = new Map(lines.map(line => {
    const weight = useQuantity ? line.quantity : line.weight;
    const start = totalWeight;
    totalWeight += weight;
    return [line.id, { ...line, weight, start, used: 0n }];
  }));

  return {
    totalMinor,
    fullyAllocated: () => [...byItem.values()].every(line => line.used === line.quantity),
    allocate(allocations: Allocation[]) {
      const lines = new Map<string, bigint>();
      for (const { orderItemId, quantity } of allocations) {
        if (!Number.isSafeInteger(quantity) || quantity < 1) return null;
        lines.set(orderItemId, (lines.get(orderItemId) ?? 0n) + BigInt(quantity));
      }
      let allocated = 0n;
      for (const [id, quantity] of lines) {
        const line = byItem.get(id);
        if (!line || line.used + quantity > line.quantity) return null;
        // Whole-paise boundaries telescope across units and keep the exact invoice total.
        const boundary = (units: bigint) => totalMinor * (line.start * line.quantity + line.weight * units) / (totalWeight * line.quantity);
        allocated += boundary(line.used + quantity) - boundary(line.used);
      }
      for (const [id, quantity] of lines) byItem.get(id)!.used += quantity;
      return allocated;
    },
  };
}

export function legacyCodParcelAmounts(order: { total: Prisma.Decimal; items: Item[]; shipments: Shipment[] }) {
  const allocator = codParcelAllocator(order.total, order.items);
  const matches = new Map<string, bigint>();
  if (!allocator || order.shipments.some(shipment => !isSplitParcel(shipment) || !shipment.allocations.length)) return matches;
  const legacy = order.shipments.filter(shipment => shipment.codExpectedMinor === null)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  for (const shipment of legacy) {
    const amount = allocator.allocate(shipment.allocations);
    if (amount === null) return new Map<string, bigint>();
    matches.set(shipment.id, amount);
  }
  let snapshotted = 0n;
  for (const shipment of order.shipments) {
    const amount = shipment.codExpectedMinor;
    if (amount === null) continue;
    if (amount < 0n || allocator.allocate(shipment.allocations) === null) return new Map<string, bigint>();
    snapshotted += amount;
  }
  const recovered = [...matches.values()].reduce((sum, amount) => sum + amount, 0n);
  return allocator.fullyAllocated() && recovered + snapshotted === allocator.totalMinor ? matches : new Map<string, bigint>();
}
