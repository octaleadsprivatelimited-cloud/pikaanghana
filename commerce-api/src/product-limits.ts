import type { Prisma } from "@prisma/client";
import { AppError } from "./errors.js";
import type { StoredProduct, StoredOrder } from "./store.js";

type Product = Pick<StoredProduct, "id" | "name" | "maxPerOrder" | "maxPerCustomer">;
type Line = { variantId: string; quantity: number };
type Buyer = { userId?: string; email?: string | null };

export function productLimits(metadata: unknown) {
  const read = (key: string) => {
    const value = (metadata as Record<string, unknown> | null)?.[key];
    return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
  };
  return { maxPerOrder: read("maxPerOrder"), maxPerCustomer: read("maxPerCustomer") };
}

function enforce(product: Product, quantity: number, prior = 0) {
  if (product.maxPerOrder && quantity > product.maxPerOrder)
    throw new AppError(409, "ORDER_QUANTITY_LIMIT", `${product.name} is limited to ${product.maxPerOrder} per order across all sizes and colours.`);
  if (product.maxPerCustomer && quantity + prior > product.maxPerCustomer)
    throw new AppError(409, "CUSTOMER_QUANTITY_LIMIT", `${product.name} is limited to ${product.maxPerCustomer} per customer across orders.`);
}

function requested(products: Product[], lines: Line[], productOf: (id: string) => string) {
  const limited = products.filter(p => p.maxPerOrder || p.maxPerCustomer);
  const counts = new Map<string, number>();
  if (!limited.length) return counts;
  for (const line of lines) {
    const id = productOf(line.variantId);
    counts.set(id, (counts.get(id) ?? 0) + line.quantity);
  }
  for (const product of limited) enforce(product, counts.get(product.id) ?? 0);
  return counts;
}

// Synchronous so a second in-memory checkout cannot interleave between checking and reserving.
export function checkMemoryLimits(products: Product[], lines: Line[], productOf: (id: string) => string,
  buyer: Buyer, orders: Iterable<StoredOrder>) {
  const counts = requested(products, lines, productOf);
  if (!counts.size || !(buyer.userId || buyer.email)) return;
  const email = buyer.email?.trim().toLowerCase();
  const prior = new Map<string, number>();
  for (const order of orders) {
    if (["CANCELLED", "FAILED"].includes(order.status)) continue;
    if (order.userId ? order.userId !== buyer.userId : !email || order.invoiceSnapshot?.contact?.email?.toLowerCase() !== email) continue;
    for (const line of order.lines) {
      const id = productOf(line.variantId);
      prior.set(id, (prior.get(id) ?? 0) + line.quantity);
    }
  }
  for (const product of products) {
    if (counts.has(product.id)) enforce(product, counts.get(product.id)!, prior.get(product.id));
  }
}

export async function checkLimits(db: Prisma.TransactionClient, products: Product[], lines: Line[],
  productOf: (id: string) => string, buyer: Buyer) {
  const counts = requested(products, lines, productOf);
  const capped = products.filter(product => product.maxPerCustomer && counts.has(product.id));
  if (!capped.length || !(buyer.userId || buyer.email)) return;
  const email = buyer.email?.trim().toLowerCase();
  const owner = await db.user.findUnique({ where: buyer.userId ? { id: buyer.userId } : { email }, select: { id: true, email: true } });
  const userId = buyer.userId ?? owner?.id;
  const contact = owner?.email ?? email;
  const matches: Prisma.OrderWhereInput[] = [];
  if (userId) matches.push({ userId }, { userId: null, addressSnapshot: { path: "$.guestAccountId", equals: userId } });
  if (contact) matches.push({ userId: null, addressSnapshot: { path: "$.contact.email", equals: contact } });
  // Include historic (even inactive) variants when summing a product's lifetime allowance.
  const variants = await db.productVariant.findMany({ where: { productId: { in: capped.map(p => p.id) } }, select: { id: true, productId: true } });
  const prior = await db.orderItem.groupBy({ by: ["variantId"], where: { variantId: { in: variants.map(v => v.id) },
    order: { status: { notIn: ["CANCELLED", "FAILED"] }, OR: matches } }, _sum: { quantity: true } });
  const units = new Map(prior.map(line => [line.variantId, line._sum.quantity ?? 0]));
  const totals = new Map<string, number>();
  for (const { id, productId } of variants) totals.set(productId, (totals.get(productId) ?? 0) + (units.get(id) ?? 0));
  for (const product of capped) enforce(product, counts.get(product.id)!, totals.get(product.id));
}

// Called inside the cart transaction after the proposed write. Throwing rolls it back.
export async function checkCartLimit(tx: Prisma.TransactionClient, cartId: string, variantId: string, userId?: string) {
  const variant = await tx.productVariant.findUniqueOrThrow({ where: { id: variantId },
    select: { product: { select: { id: true, name: true, metadata: true } } } });
  const product = { ...variant.product, ...productLimits(variant.product.metadata) };
  if (!product.maxPerCustomer && !product.maxPerOrder) return;
  const lines = await tx.cartItem.findMany({ where: { cartId, variant: { productId: product.id } }, select: { variantId: true, quantity: true } });
  await checkLimits(tx, [product], lines, () => product.id, { userId });
}
