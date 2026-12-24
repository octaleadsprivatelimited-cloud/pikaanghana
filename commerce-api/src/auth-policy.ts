import { AsyncLocalStorage } from "node:async_hooks";
import type { Prisma, StoreOwnership } from "@prisma/client";

export const SINGLE_ADMIN_EMAIL = (process.env.STORE_ADMIN_EMAIL || "")
  .trim()
  .toLowerCase();
export const ownerContext = new AsyncLocalStorage<StoreOwnership>();
export function isStoreAdminEmail(
  email: string | null | undefined,
  state = ownerContext.getStore(),
) {
  const owner = state?.email ?? SINGLE_ADMIN_EMAIL;
  return (
    Boolean(owner) &&
    typeof email === "string" &&
    email.trim().toLowerCase() === owner
  );
}
export function googleAccountRole(
  email: string,
  id?: string,
  state = ownerContext.getStore(),
) {
  return isStoreAdminEmail(email, state) &&
    (!state?.ownerId || state.ownerId === id)
    ? ("ADMIN" as const)
    : ("CUSTOMER" as const);
}
export async function lockOwnership(tx: Prisma.TransactionClient) {
  await tx.$queryRaw`SELECT id FROM StoreOwnership WHERE id = 1 FOR UPDATE`;
  return tx.storeOwnership.findUniqueOrThrow({ where: { id: 1 } });
}
