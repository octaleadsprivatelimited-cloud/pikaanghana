import crypto from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { emailTemplateCatalog } from "./email-templates.js";

const topic = (template: string) => {
  if (template.startsWith("support.")) return "support";
  if (template.startsWith("return.") || template.startsWith("refund.")) return "returns";
  if (template.startsWith("order.") || template.startsWith("payment.")) return "orders";
  return null;
};
const productAlerts: Record<string, string> = { "product.price_drop": "Price dropped", "product.back_in_stock": "Back in stock" };

export const noticePreferencesRequest = z.object({ orders: z.boolean(), returns: z.boolean(), support: z.boolean() }).strict();
export const noticeParams = z.object({ id: z.string().uuid() });
const defaultPreferences = { orders: true, returns: true, support: true };
const preferenceKey = (userId: string) => `store-notice-preferences:${userId}`;

export async function readNoticePreferences(db: Prisma.TransactionClient, userId: string) {
  const stored = await db.setting.findUnique({ where: { key: preferenceKey(userId) } });
  const parsed = noticePreferencesRequest.safeParse(stored?.value);
  return parsed.success ? parsed.data : defaultPreferences;
}

export async function saveNoticePreferences(db: PrismaClient, userId: string, preferences: z.infer<typeof noticePreferencesRequest>) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${userId} FOR UPDATE`;
    const key = preferenceKey(userId);
    const user = await tx.user.findUnique({ where: { id: userId }, select: { role: true, disabledAt: true } });
    if (user?.role !== "CUSTOMER" || user.disabledAt) throw new AppError(404, "ACCOUNT_NOT_FOUND", "Account not found.");
    await tx.setting.upsert({ where: { key }, update: { value: preferences }, create: { key, value: preferences } });
    return preferences;
  });
}

export async function recordStoreNotice(tx: Prisma.TransactionClient, userId: string | null, template: string, eventId: string, payload: Prisma.InputJsonObject) {
  const group = topic(template);
  if (!userId || !group || !(await readNoticePreferences(tx, userId))[group]) return;
  const key = crypto.createHash("sha256").update(`${template}:${eventId}`).digest("hex");
  const id = `${key.slice(0, 8)}-${key.slice(8, 12)}-4${key.slice(13, 16)}-8${key.slice(17, 20)}-${key.slice(20, 32)}`;
  const ref = payload.orderNumber ?? payload.ticketNumber;
  const status = typeof payload.status === "string" && /^[A-Z_]{1,48}$/.test(payload.status) ? payload.status : null;
  await tx.storeNotice.upsert({ where: { id }, update: {}, create: {
    id, userId, template, status, reference: typeof ref === "string" ? ref.slice(0, 100) : null,
  } });
}

export async function readStoreNotices(db: PrismaClient, userId: string) {
  const rows = await db.storeNotice.findMany({ where: { userId }, take: 100, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
  return rows.map(row => ({
    id: row.id, title: productAlerts[row.template] ?? emailTemplateCatalog.find(entry => entry.id === row.template)?.label ?? "Store update",
    target: topic(row.template), reference: row.reference, status: row.status, readAt: row.readAt, createdAt: row.createdAt,
    ...(productAlerts[row.template] && row.reference && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(row.reference) && { href: `/product/${row.reference}` }),
  }));
}

export async function markStoreNoticeRead(db: PrismaClient, userId: string, id: string) {
  const changed = await db.storeNotice.updateMany({ where: { id, userId, readAt: null }, data: { readAt: new Date() } });
  if (!changed.count && !await db.storeNotice.findFirst({ where: { id, userId }, select: { id: true } }))
    throw new AppError(404, "NOTICE_NOT_FOUND", "Notification not found.");
}
