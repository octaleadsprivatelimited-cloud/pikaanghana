import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { isEmailMailbox, notificationObject } from "./email-template-safety.js";
import { renderEmailNotification } from "./notification-content.js";
import { AppError } from "./errors.js";
import { generateInvoicePdf, invoiceFilename, type InvoiceInput, type InvoiceLogoReader } from "./invoice.js";
import { orderConfirmationMessage } from "./order-confirmation.js";

export const orderMessageParams = z.object({ id: z.uuid() });
export const orderMessagePreviewParams = orderMessageParams.extend({ messageId: z.uuid() });
const messageId = z.uuid();
export const orderMessageRequest = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("INVOICE"), requestId: messageId }).strict(),
  z.object({ kind: z.literal("CONFIRMATION"), requestId: messageId }).strict(),
  z.object({ kind: z.literal("CONTACT"), requestId: messageId, message: z.string().trim().min(5).max(1_000) }).strict(),
]);

const confirmedStatuses = new Set(["PAID", "CONFIRMED", "PROCESSING", "PACKED", "SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED", "RETURN_REQUESTED", "RETURN_APPROVED", "RETURNED", "REFUND_PENDING", "REFUNDED"]);
export const isAcceptedEmailOrder = (status: string) => confirmedStatuses.has(status);
const invoiceLimit = 500_000;
const action = "order.email_recorded";
const orderMessageId = (orderId: string, requestId: string) => {
  const hash = createHash("sha256").update(`admin-order-message:${orderId}:${requestId}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
};

export function canUseOrderEmail(snapshot: unknown, destination: string) {
  const details = notificationObject(snapshot);
  const contact = notificationObject(details.contact);
  return !details.redacted && typeof contact.email === "string" && contact.email.trim() === destination && isEmailMailbox(destination);
}

export async function queueAdminOrderMessage(db: PrismaClient, orderId: string, input: z.infer<typeof orderMessageRequest>, actorId: string, localPreview: boolean, invoiceStore?: InvoiceInput["store"], readLogo?: InvoiceLogoReader) {
  const id = orderMessageId(orderId, input.requestId);
  const template = input.kind === "INVOICE" ? "order.invoice" : input.kind === "CONTACT" ? "order.contact" : "order.confirmed";
  const requestHash = input.kind === "CONTACT" ? createHash("sha256").update(input.message).digest("hex") : undefined;
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${orderId} FOR UPDATE`;
    const order = await tx.order.findUnique({ where: { id: orderId }, include: {
      items: { take: 101 }, payments: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1, select: { status: true } },
    } });
    if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found.");
    const message = orderConfirmationMessage(order);
    if (!message) throw new AppError(409, "ORDER_EMAIL_UNAVAILABLE", "This order has no retained email address.");
    if (!isAcceptedEmailOrder(order.status) || order.items.length < 1 || order.items.length > 100) {
      throw new AppError(409, "ORDER_EMAIL_STATE", "Order email requires an accepted order with saved item details.");
    }
    const existing = await tx.notification.findUnique({ where: { id }, select: { id: true, template: true, status: true, payload: true } });
    if (existing) {
      if (existing.template !== template || (requestHash && notificationObject(existing.payload).requestHash !== requestHash)) throw new AppError(409, "ORDER_EMAIL_REQUEST_CONFLICT", "This request was used for a different message.");
      return { id: existing.id, status: existing.status, replayed: true };
    }
    const recent = await tx.auditLog.findFirst({ where: { action, resource: "order", resourceId: orderId, createdAt: { gte: new Date(Date.now() - 60_000) }, after: { path: "$.kind", equals: input.kind } }, select: { id: true } });
    if (recent) throw new AppError(429, "ORDER_EMAIL_RECENT", "A message of this type was recorded in the last minute.");

    const snapshot = notificationObject(order.addressSnapshot);
    if (input.kind === "CONFIRMATION" && snapshot.paymentMethod !== "cod") {
      const payment = await tx.payment.findFirst({ where: { orderId, status: { in: ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"] }, gatewayTransactionId: { not: null } }, select: { id: true } });
      if (!payment) throw new AppError(409, "ORDER_EMAIL_PAYMENT_UNVERIFIED", "A confirmation requires COD or a recorded online capture.");
    }
    const payload: Prisma.InputJsonObject = { manualOrderMessage: true, localPreview,
      ...(input.kind === "CONFIRMATION" ? message.payload : { orderId, orderNumber: order.number, storeName: message.payload.storeName }),
      ...(input.kind === "CONTACT" && { message: input.message, requestHash }),
    };
    let invoiceAttachment: string | undefined, invoiceNumber: string | undefined;
    if (input.kind === "INVOICE") {
      const invoiceSnapshot = order.addressSnapshot as InvoiceInput["order"]["snapshot"];
      const business = message.payload.business;
      const store = invoiceStore ?? { name: message.payload.storeName, legalName: business.legalName, gstin: business.gstin, address: business.address, email: business.email, phone: business.phone };
      const pdf = await generateInvoicePdf({ store, readLogo, order: {
        number: order.number, createdAt: order.createdAt.toISOString(), status: order.status, snapshot: invoiceSnapshot,
        paymentStatus: order.payments[0]?.status ?? (snapshot.paymentMethod === "cod" ? "CASH_ON_DELIVERY" : "PENDING"),
        subtotal: Number(order.subtotal), tax: Number(order.tax), shipping: Number(order.shipping), discount: Number(order.discount), total: Number(order.total),
        lines: order.items.map(item => ({ variantId: item.variantId ?? undefined, name: item.name, sku: item.sku, quantity: item.quantity, unitPrice: Number(item.unitPrice), tax: Number(item.tax) })),
      } });
      if (pdf.length > invoiceLimit) throw new AppError(422, "INVOICE_EMAIL_TOO_LARGE", "This invoice is too large to attach. Download the invoice PDF from the order.");
      invoiceAttachment = pdf.toString("base64");
      invoiceNumber = invoiceSnapshot?.invoiceIdentity?.number ?? order.number;
    }
    renderEmailNotification(template, payload);
    const status = localPreview ? "LOCAL_PREVIEW" : "QUEUED";
    await tx.notification.create({ data: { ...message, id, template, payload: { ...payload, ...(invoiceAttachment && { invoiceAttachment, invoiceNumber }) }, status } });
    await tx.auditLog.create({ data: { userId: actorId, action, resource: "order", resourceId: orderId, after: { kind: input.kind, notificationId: id, localPreview } } });
    return { id, status, replayed: false };
  }, { isolationLevel: "ReadCommitted", maxWait: 15_000, timeout: 30_000 });
}

async function readPreview(db: PrismaClient, orderId: string, messageId: string) {
  const [order, message] = await Promise.all([
    db.order.findUnique({ where: { id: orderId }, select: { addressSnapshot: true } }),
    db.notification.findUnique({ where: { id: messageId }, select: { template: true, status: true, payload: true, destination: true } }),
  ]);
  const payload = notificationObject(message?.payload);
  if (!order || !message || message.status !== "LOCAL_PREVIEW" || payload.manualOrderMessage !== true || payload.orderId !== orderId || !canUseOrderEmail(order.addressSnapshot, message.destination)) {
    throw new AppError(404, "ORDER_MESSAGE_NOT_FOUND", "Local order message not found.");
  }
  return { template: message.template, payload };
}

export async function readLocalOrderMessage(db: PrismaClient, orderId: string, messageId: string) {
  const { template, payload } = await readPreview(db, orderId, messageId);
  const { subject, text } = renderEmailNotification(template, payload);
  return { subject, text, attachment: template === "order.invoice" ? invoiceFilename(String(payload.invoiceNumber ?? payload.orderNumber)) : null };
}

export async function readLocalOrderInvoice(db: PrismaClient, orderId: string, messageId: string) {
  const { template, payload } = await readPreview(db, orderId, messageId);
  if (template !== "order.invoice" || typeof payload.invoiceAttachment !== "string") throw new AppError(404, "ORDER_MESSAGE_NOT_FOUND", "Local invoice attachment not found.");
  return { filename: invoiceFilename(String(payload.invoiceNumber ?? payload.orderNumber)), pdf: Buffer.from(payload.invoiceAttachment, "base64") };
}
