import crypto from "node:crypto";
import sharp from "sharp";
import { z } from "zod";
import type { Prisma, PrismaClient } from "@prisma/client";
import { AppError } from "./errors.js";
import { queueOrderLifecycleEmail } from "./lifecycle-notifications.js";

const id = z.string().uuid();
export const returnPhotoParams = z.object({ id, photoId: id }).strict();
export const returnLogisticsParams = z.object({ id }).strict();
export const returnPickupRequest = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("SCHEDULED"),
    courier: z.string().trim().min(2).max(100),
    trackingNumber: z.string().trim().regex(/^[A-Za-z0-9_-]{3,80}$/),
    trackingUrl: z.url().max(500).refine(value => {
      const url = new URL(value);
      return url.protocol === "https:" && !url.username && !url.password;
    }).optional(),
  }).strict(),
  z.object({ status: z.literal("COLLECTED") }).strict(),
  z.object({ status: z.literal("CANCELLED") }).strict(),
]);

const photoLimit = 4;
const missing = () => new AppError(404, "RETURN_NOT_FOUND", "Return request not found.");

type Pickup = {
  status: "SCHEDULED" | "COLLECTED" | "CANCELLED";
  courier: string;
  trackingNumber: string;
  trackingUrl?: string;
  updatedAt: string;
};

function pickupDto(value: unknown): Pickup | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const pickup = value as Partial<Pickup>;
  if (!pickup.status || !pickup.courier || !pickup.trackingNumber || !pickup.updatedAt) return null;
  return { status: pickup.status, courier: pickup.courier, trackingNumber: pickup.trackingNumber, trackingUrl: pickup.trackingUrl, updatedAt: pickup.updatedAt };
}

export async function readReturnLogistics(db: PrismaClient, ids: string[]) {
  if (!ids.length) return new Map<string, { pickup: Pickup | null; photos: { id: string; createdAt: Date }[] }>();
  const rows = await db.returnRequest.findMany({ where: { id: { in: ids } }, select: {
    id: true, pickup: true, photos: { select: { id: true, createdAt: true }, orderBy: { createdAt: "asc" } },
  } });
  return new Map(rows.map(row => [row.id, { pickup: pickupDto(row.pickup), photos: row.photos }]));
}

async function requestForUpdate(tx: Prisma.TransactionClient, id: string, userId?: string) {
  await tx.$queryRaw`SELECT id FROM \`ReturnRequest\` WHERE id = ${id} FOR UPDATE`;
  const request = await tx.returnRequest.findFirst({ where: { id, ...(userId && { userId, order: { userId } }) }, select: { id: true, orderId: true, status: true, pickup: true } });
  if (!request) throw missing();
  return request;
}

export async function attachReturnPhoto(db: PrismaClient, id: string, userId: string, input: Buffer) {
  if (input.length > 6 * 1024 * 1024) throw new AppError(413, "RETURN_PHOTO_SIZE", "Use an image up to 6 MB.");
  const allowed = await db.returnRequest.findFirst({ where: { id, userId, order: { userId } }, select: { id: true } });
  if (!allowed) throw missing();
  let content: Buffer;
  try {
    const image = sharp(input, { failOn: "warning", limitInputPixels: 24_000_000 });
    const metadata = await image.metadata();
    if (!metadata.format || !["jpeg", "png", "webp", "avif", "heif"].includes(metadata.format)) throw Error("unsupported image");
    content = await image.rotate().resize({ width: 1440, height: 1440, fit: "inside", withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
  } catch {
    throw new AppError(415, "RETURN_PHOTO_INVALID", "Choose a readable JPEG, PNG, WebP, AVIF or HEIC photo.");
  }
  const digest = crypto.createHash("sha256").update(content).digest("hex");
  return db.$transaction(async tx => {
    const request = await requestForUpdate(tx, id, userId);
    const existing = await tx.returnPhoto.findUnique({ where: { returnId_digest: { returnId: id, digest } }, select: { id: true, createdAt: true } });
    if (existing) return existing;
    if (!["REQUESTED", "APPROVED"].includes(request.status)) throw new AppError(409, "RETURN_PHOTOS_CLOSED", "This return no longer accepts photos.");
    if (await tx.returnPhoto.count({ where: { returnId: id } }) >= photoLimit) throw new AppError(422, "RETURN_PHOTO_LIMIT", "A return can have up to four photos.");
    return tx.returnPhoto.create({ data: { returnId: id, mimeType: "image/webp", digest, content: Uint8Array.from(content) }, select: { id: true, createdAt: true } });
  });
}

export async function readReturnPhoto(db: PrismaClient, id: string, photoId: string, userId?: string) {
  const photo = await db.returnPhoto.findFirst({ where: { id: photoId, returnId: id, ...(userId && { request: { userId, order: { userId } } }) },
    select: { mimeType: true, content: true },
  });
  if (!photo) throw new AppError(404, "RETURN_PHOTO_NOT_FOUND", "Return photo not found.");
  return photo;
}

export async function updateReturnPickup(db: PrismaClient, id: string, actor: string, input: z.infer<typeof returnPickupRequest>) {
  return db.$transaction(async tx => {
    const request = await requestForUpdate(tx, id);
    if (request.status !== "APPROVED") throw new AppError(409, "RETURN_NOT_APPROVED", "Approve the return before arranging pickup.");
    const localShipment = await tx.localReturnParcel.findUnique({ where: { returnId: id }, select: { status: true } });
    if (localShipment && localShipment.status !== "CANCELLED")
      throw new AppError(409, "RETURN_PICKUP_STATE", "The test carrier is handling this return.");
    const prior = pickupDto(request.pickup);
    if (input.status === "SCHEDULED" && prior?.status === "SCHEDULED" && prior.courier === input.courier && prior.trackingNumber === input.trackingNumber && prior.trackingUrl === input.trackingUrl) return prior;
    if (prior?.status === input.status && input.status !== "SCHEDULED") return prior;
    if ((input.status !== "SCHEDULED" && prior?.status !== "SCHEDULED") || prior?.status === "COLLECTED")
      throw new AppError(409, "RETURN_PICKUP_STATE", "The pickup cannot be changed in its current state.");
    const next: Pickup = input.status === "SCHEDULED" ? { ...input, updatedAt: new Date().toISOString() }
      : { ...prior!, status: input.status, updatedAt: new Date().toISOString() };
    await tx.returnRequest.update({ where: { id }, data: { pickup: JSON.parse(JSON.stringify(next)) } });
    const event = await tx.auditLog.create({ data: {
      userId: actor, action: "return.pickup_updated", resource: "return_request", resourceId: id,
      before: { status: prior?.status ?? null }, after: { status: next.status },
    }, select: { id: true } });
    await queueOrderLifecycleEmail(tx, request.orderId, "return.pickup_updated", event.id, { returnNumber: id, status: next.status });
    return next;
  });
}
