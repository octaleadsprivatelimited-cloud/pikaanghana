import type { Prisma } from "@prisma/client";

export function storefrontProductWhere(now = new Date()): Prisma.ProductWhereInput {
  return {
    status: "ACTIVE",
    deletedAt: null,
    storefrontEnabled: true,
    AND: [{ OR: [{ publishAt: null }, { publishAt: { lte: now } }] }],
  };
}

export function isStorefrontProduct(product: { status: string; deletedAt?: Date | string | null; storefrontEnabled?: boolean; publishAt?: Date | string | null }, now = Date.now()) {
  return product.status === "ACTIVE" && !product.deletedAt && product.storefrontEnabled !== false && (!product.publishAt || new Date(product.publishAt).getTime() <= now);
}
