import { checkCartLimit } from "./product-limits.js";
import crypto from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { storefrontProductWhere } from "./catalog-publication.js";

const variantId = z.string().uuid();
export const cartPreferencesRequest = z.object({ note: z.string().trim().max(500) }).strict();
export const cartLineAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("replace"), variantId, nextVariantId: variantId, quantity: z.number().int().min(1).max(100_000) }).strict(),
  z.object({ action: z.literal("save"), variantId, quantity: z.number().int().min(1).max(100_000) }).strict(),
  z.object({ action: z.literal("restore"), variantId }).strict(),
  z.object({ action: z.literal("discard"), variantId }).strict(),
]);

const cartOwner = (key: string) => key.startsWith("user:") ? { userId: key.slice(5) } : { guestToken: key.slice(6) };
const firstCart: Prisma.CartOrderByWithRelationInput[] = [{ createdAt: "asc" }, { id: "asc" }];
const staleLine = () => new AppError(409, "CART_LINE_CHANGED", "Your bag changed. Refresh it and try again.");

export async function readCartWorkspace(db: PrismaClient, key: string) {
  const cart = await db.cart.findFirst({
    where: cartOwner(key),
    orderBy: firstCart,
    select: {
      deliveryNote: true,
      savedItems: { take: 100, orderBy: [{ createdAt: "desc" }, { variantId: "asc" }], select: {
        variantId: true, quantity: true,
        variant: { select: { title: true, product: { select: { name: true } } } },
      } },
    },
  });
  return { note: cart?.deliveryNote ?? "", savedItems: (cart?.savedItems ?? []).map(({ variant, ...item }) => ({ ...item, name: variant.product.name, title: variant.title })) };
}

async function withCart<T>(db: PrismaClient, key: string, create: boolean, action: (tx: Prisma.TransactionClient, cartId: string) => Promise<T>) {
  const owner = cartOwner(key);
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(async tx => {
        if (owner.userId) await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${owner.userId} FOR UPDATE`;
        let cart = await tx.cart.findFirst({ where: owner, orderBy: firstCart, select: { id: true } });
        if (!cart && create) cart = await tx.cart.create({ data: { ...owner, expiresAt: owner.guestToken ? new Date(Date.now() + 30 * 86_400_000) : undefined }, select: { id: true } });
        if (!cart) throw staleLine();
        await tx.$queryRaw`SELECT id FROM \`Cart\` WHERE id = ${cart.id} FOR UPDATE`;
        const result = await action(tx, cart.id);
        await tx.cart.update({ where: { id: cart.id }, data: { updatedAt: new Date() } });
        return result;
      });
    } catch (error) {
      if (attempt >= 2 || !(error instanceof Prisma.PrismaClientKnownRequestError) || !["P2002", "P2034"].includes(error.code)) throw error;
    }
  }
}

export const wishlistMoveRequest = z.object({ variantId }).strict();
export async function moveWishlistToCart(db: PrismaClient, userId: string, productId: string, id: string) {
  return withCart(db, `user:${userId}`, true, async (tx, cartId) => {
    const wanted = await tx.wishlistItem.deleteMany({ where: { userId, productId } });
    if (!wanted.count) throw new AppError(409, "WISHLIST_ITEM_CHANGED", "This product is no longer on your wishlist.");
    const variant = await tx.productVariant.findFirst({ where: { id, active: true, productId, product: storefrontProductWhere() },
      select: { inventory: { select: { onHand: true, reserved: true, tracked: true } } },
    });
    const key = { cartId_variantId: { cartId, variantId: id } };
    const previous = await tx.cartItem.findUnique({ where: key, select: { quantity: true } });
    const quantity = (previous?.quantity ?? 0) + 1;
    if (!variant?.inventory || quantity > 100_000 || variant.inventory.tracked && quantity > variant.inventory.onHand - variant.inventory.reserved)
      throw new AppError(409, "CART_OPTION_UNAVAILABLE", "That option is unavailable in the requested quantity.");
    await tx.cartItem.upsert({ where: key, create: { cartId, variantId: id, quantity }, update: { quantity } });
    await checkCartLimit(tx, cartId, id, userId);
    return { productId, variantId: id, quantity };
  });
}

export async function saveCartNote(db: PrismaClient, key: string, note: string) {
  await withCart(db, key, true, (tx, id) => tx.cart.update({ where: { id }, data: { deliveryNote: note || null } }));
  return { note };
}

export async function changeCartLine(db: PrismaClient, key: string, input: z.infer<typeof cartLineAction>) {
  return withCart(db, key, false, async (tx, cartId) => {
    const savedKey = { cartId_variantId: { cartId, variantId: input.variantId } };
    if (input.action === "discard") {
      await tx.savedCartItem.deleteMany({ where: savedKey.cartId_variantId });
      return;
    }
    if (input.action === "save") {
      const removed = await tx.cartItem.deleteMany({ where: { ...savedKey.cartId_variantId, quantity: input.quantity } });
      if (!removed.count) throw staleLine();
      const prior = await tx.savedCartItem.findUnique({ where: savedKey });
      if (!prior && await tx.savedCartItem.count({ where: { cartId } }) >= 100)
        throw new AppError(422, "SAVED_BAG_LIMIT", "Your saved bag is full.");
      await tx.savedCartItem.upsert({ where: savedKey, create: { cartId, variantId: input.variantId, quantity: input.quantity },
        update: { quantity: Math.max(input.quantity, prior?.quantity ?? 0) } });
      return;
    }
    const destination = input.action === "replace" ? input.nextVariantId : input.variantId;
    if (input.action === "replace" && destination === input.variantId) return;
    const source = await tx.productVariant.findUnique({ where: { id: input.variantId }, select: { productId: true } });
    const target = source && await tx.productVariant.findFirst({ where: { id: destination, active: true, productId: source.productId, product: storefrontProductWhere() },
      select: { inventory: { select: { onHand: true, reserved: true, tracked: true } } } });
    const saved = input.action === "restore" ? await tx.savedCartItem.findUnique({ where: savedKey }) : null;
    const quantity = input.action === "replace" ? input.quantity : saved?.quantity;
    if (!quantity) throw staleLine();
    const targetKey = { cartId_variantId: { cartId, variantId: destination } };
    const existing = await tx.cartItem.findUnique({ where: targetKey, select: { quantity: true } });
    const combined = quantity + (existing?.quantity ?? 0);
    if (!target?.inventory || combined > 100_000 || target.inventory.tracked && combined > target.inventory.onHand - target.inventory.reserved)
      throw new AppError(409, "CART_OPTION_UNAVAILABLE", "That option is unavailable in the requested quantity.");
    if (input.action === "replace") {
      const removed = await tx.cartItem.deleteMany({ where: { ...savedKey.cartId_variantId, quantity } });
      if (!removed.count) throw staleLine();
    } else await tx.savedCartItem.delete({ where: savedKey });
    await tx.cartItem.upsert({ where: targetKey, create: { cartId, variantId: destination, quantity: combined }, update: { quantity: combined } });
    await checkCartLimit(tx, cartId, destination, key.startsWith("user:") ? key.slice(5) : undefined);
  });
}

const shareHash = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

export async function publishWishlistShare(db: PrismaClient, userId: string) {
  const token = crypto.randomBytes(24).toString("base64url");
  const expiresAt = new Date(Date.now() + 30 * 86_400_000);
  await db.wishlistShare.upsert({ where: { userId }, create: { userId, tokenHash: shareHash(token), expiresAt }, update: { tokenHash: shareHash(token), expiresAt } });
  return { token, expiresAt };
}
export async function readSharedWishlist(db: PrismaClient, token: string) {
  if (!/^[A-Za-z0-9_-]{32}$/.test(token)) throw new AppError(404, "WISHLIST_NOT_FOUND", "Shared wishlist not found.");
  const owner = await db.wishlistShare.findFirst({ where: { tokenHash: shareHash(token), expiresAt: { gt: new Date() }, user: { disabledAt: null } }, select: { userId: true } });
  if (!owner) throw new AppError(404, "WISHLIST_NOT_FOUND", "Shared wishlist not found.");
  return (await db.wishlistItem.findMany({ where: { userId: owner.userId }, select: { productId: true }, orderBy: { createdAt: "desc" }, take: 100 })).map(row => row.productId);
}
