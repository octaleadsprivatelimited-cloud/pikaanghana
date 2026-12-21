import type { Prisma } from "@prisma/client";
import { AppError } from "./errors.js";

export async function assertStandardOrder(db: Prisma.TransactionClient, orderId: string) {
  if (await db.localPosSale.findUnique({ where: { orderId }, select: { orderId: true } })) {
    throw new AppError(409, "POS_ORDER_WORKSPACE", "Use the point-of-sale workspace to fulfil or return this order.");
  }
}
