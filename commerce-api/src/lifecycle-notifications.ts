import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import { isEmailMailbox, notificationObject } from "./email-template-safety.js";
import type { TransactionalEmailTemplate } from "./email-templates.js";
import { recordStoreNotice } from "./store-notices.js";

type OrderTemplate = Extract<TransactionalEmailTemplate, `order.${string}` | `return.${string}` | `refund.${string}` | `payment.${string}`>;
type EventFields = Record<string, string | number | boolean>;

async function queueEmail(tx: Prisma.TransactionClient, template: TransactionalEmailTemplate, eventId: string,
  recipient: { userId: string | null; email: unknown }, payload: Prisma.InputJsonObject, localPreview = false,
) {
  await recordStoreNotice(tx, recipient.userId, template, eventId, payload);
  const destination = typeof recipient.email === "string" ? recipient.email.trim() : "";
  if (!isEmailMailbox(destination)) return;
  const key = crypto.createHash("sha256").update(`${template}:${eventId}`).digest("hex");
  const id = [key.slice(0, 8), key.slice(8, 12), key.slice(12, 16), key.slice(16, 20), key.slice(20, 32)].join("-");
  await tx.notification.upsert({ where: { id }, update: {}, create: {
    id, userId: recipient.userId, channel: "EMAIL", template, destination, payload, ...(localPreview && { status: "LOCAL_PREVIEW" }),
  } });
}

/** Called inside the same transaction that commits the customer-visible event. */
export async function queueOrderLifecycleEmail(tx: Prisma.TransactionClient, orderId: string,
  template: Exclude<OrderTemplate, "order.confirmed">, eventId = orderId, fields: EventFields = {}, localPreview = false,
) {
  const order = await tx.order.findUnique({ where: { id: orderId }, select: { number: true, addressSnapshot: true, currency: true, userId: true } });
  if (!order) return;
  const snapshot = notificationObject(order.addressSnapshot);
  const contact = notificationObject(snapshot.contact);
  const business = notificationObject(snapshot.notificationBusiness);
  await queueEmail(tx, template, eventId, { userId: order.userId, email: contact.email }, {
    ...fields, orderId, orderNumber: order.number, currency: order.currency,
    storeName: typeof business.storeName === "string" ? business.storeName : "pikaanghana",
  }, localPreview);
}

export async function queueSupportLifecycleEmail(tx: Prisma.TransactionClient,
  ticket: { userId: string | null; number: string }, eventId: string, replied = false, localPreview = false,
) {
  if (!ticket.userId) return;
  const user = await tx.user.findUnique({ where: { id: ticket.userId }, select: { email: true, name: true, disabledAt: true } });
  if (!user || user.disabledAt) return;
  await queueEmail(tx, replied ? "support.reply" : "support.received", eventId, { userId: ticket.userId, email: user.email }, {
    name: user.name, ticketNumber: ticket.number,
    ...(replied ? { message: "Sign in to read and reply to the message in your support conversation." } : {}),
  }, localPreview);
}
