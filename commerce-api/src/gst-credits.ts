import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import type { CreditPdf, InvoiceSnapshot } from "./invoice.js";
import { reserveFiscalNumber } from "./gst.js";
import type { GstComponent } from "./gst-contract.js";
import { manualReimbursementSource, reimbursementRecords } from "./manual-reimbursements.js";

const minor = z.number().int().min(0).max(999_999_999_999);
const components = { cgst: minor, sgst: minor, utgst: minor, igst: minor };
export const gstCreditOrderParams = z.object({ id: z.uuid() });
export const gstCreditPdfParams = gstCreditOrderParams.extend({ refundId: z.uuid() });
export const gstCreditInput = z.object({
  refundId: z.uuid(), reason: z.string().trim().min(3).max(250).refine(value => !/[\x00-\x1F\x7F]/.test(value), "Use a single-line credit note reason."),
  taxableMinor: minor, ...components, acknowledged: z.literal(true),
}).strict();

const noteSchema = z.object({
  refundId: z.uuid(), reason: z.string(), number: z.string(), issuedAt: z.iso.datetime(),
  orderNumber: z.string(), invoice: z.object({ number: z.string(), issuedAt: z.iso.datetime() }),
  amountMinor: minor, taxableMinor: minor, ...components,
});
const componentKeys = Object.keys(components) as Array<keyof GstComponent>;
const prefix = (orderId: string) => `gst-credit:${orderId}:`;
const sumTax = (value: GstComponent) => componentKeys.reduce((sum, key) => sum + value[key], 0);
const savedNotes = async (db: Prisma.TransactionClient, orderId: string) => {
  const rows = await db.setting.findMany({ where: { key: { startsWith: prefix(orderId) } }, orderBy: [{ updatedAt: "desc" }, { key: "asc" }], select: { value: true } });
  return rows.map(row => noteSchema.parse(row.value));
};

async function getOrder(db: Prisma.TransactionClient, orderId: string, userId?: string) {
  const order = await db.order.findFirst({ where: { id: orderId, ...(userId && { userId }) }, select: { number: true, addressSnapshot: true } });
  const snapshot = (order?.addressSnapshot ?? {}) as InvoiceSnapshot;
  if (!order || snapshot.redacted) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found.");
  return { number: order.number, snapshot };
}

async function refundableRecords(db: Prisma.TransactionClient, orderId: string) {
  const [gateway, history] = await Promise.all([
    db.refund.findMany({ where: { payment: { orderId, currency: "INR" }, status: "SUCCEEDED" }, select: { id: true, amount: true, createdAt: true } }),
    db.orderHistory.findMany({ where: { orderId, source: manualReimbursementSource }, select: { source: true, metadata: true } }),
  ]);
  return [
    ...gateway.map(refund => ({ id: refund.id, amountMinor: Math.round(Number(refund.amount) * 100), date: refund.createdAt.toISOString(), source: "Verified gateway refund" })),
    ...reimbursementRecords(history).filter(record => record.currency === "INR").map(record => ({ id: record.id, amountMinor: Math.round(record.amount * 100), date: record.recordedAt, source: "Recorded COD reimbursement" })),
  ];
}

export async function getGstCredits(db: Prisma.TransactionClient, orderId: string, userId?: string, finance = false) {
  const { snapshot } = await getOrder(db, orderId, userId);
  if (!snapshot.gst || !snapshot.invoiceIdentity) return { invoiceNumber: null, notes: [], refunds: [] };
  const notes = await savedNotes(db, orderId);
  return { invoiceNumber: snapshot.invoiceIdentity.number, notes,
    refunds: finance ? (await refundableRecords(db, orderId)).filter(refund => !notes.some(note => note.refundId === refund.id)) : [] };
}

export async function issueGstCredit(db: PrismaClient, orderId: string, input: z.infer<typeof gstCreditInput>, actor: string) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${orderId} FOR UPDATE`;
    const { snapshot, number: orderNumber } = await getOrder(tx, orderId);
    const { gst, invoiceIdentity } = snapshot;
    if (!gst || !invoiceIdentity) throw new AppError(409, "TAX_INVOICE_REQUIRED", "This order has no issued GST invoice.");
    const notes = await savedNotes(tx, orderId);
    const prior = notes.find(note => note.refundId === input.refundId);
    if (prior) {
      if (prior.reason === input.reason && prior.taxableMinor === input.taxableMinor && componentKeys.every(key => prior[key] === input[key])) return prior;
      throw new AppError(409, "CREDIT_NOTE_EXISTS", "This refund already has a credit note.");
    }
    const refund = (await refundableRecords(tx, orderId)).find(record => record.id === input.refundId);
    if (!refund) throw new AppError(409, "REFUND_UNVERIFIED", "A completed refund or recorded COD reimbursement is required.");
    const amountMinor = input.taxableMinor + sumTax(input);
    if (!amountMinor || amountMinor > refund.amountMinor) throw new AppError(422, "CREDIT_AMOUNT_INVALID", "The credit must be positive and cannot exceed the documented refund.");
    const bounds = [...componentKeys, "taxableMinor"] as const;
    if (bounds.some(key => notes.reduce((sum, note) => sum + note[key], input[key]) > gst[key])) {
      throw new AppError(422, "INVOICE_BALANCE_EXCEEDED", "The credit exceeds the remaining taxable amount or GST component on the original invoice.");
    }
    if (Math.abs(input.cgst - input.sgst - input.utgst) > 1) throw new AppError(422, "CREDIT_GST_SPLIT_INVALID", "The central and local GST portions may differ by at most one paisa.");
    const identity = await reserveFiscalNumber(tx, gst.seller.gstin, gst.creditPrefix);
    const note: CreditPdf = { ...identity, orderNumber, invoice: invoiceIdentity, refundId: input.refundId, reason: input.reason,
      amountMinor, taxableMinor: input.taxableMinor, cgst: input.cgst, sgst: input.sgst, utgst: input.utgst, igst: input.igst };
    await tx.setting.create({ data: { key: `${prefix(orderId)}${input.refundId}`, value: note } });
    await tx.auditLog.create({ data: { userId: actor, action: "tax.credit_note_issued", resource: "Order", resourceId: orderId,
      after: { number: note.number, refundId: note.refundId, amountMinor: note.amountMinor } } });
    return note;
  }, { isolationLevel: "ReadCommitted", maxWait: 10_000, timeout: 20_000 });
}

export async function getGstCreditPdf(db: Prisma.TransactionClient, orderId: string, refundId: string, userId?: string) {
  const { snapshot } = await getOrder(db, orderId, userId);
  const row = await db.setting.findUnique({ where: { key: `${prefix(orderId)}${refundId}` }, select: { value: true } });
  if (!row || !snapshot.gst || !snapshot.invoiceIdentity) throw new AppError(404, "CREDIT_NOTE_NOT_FOUND", "Credit note not found.");
  return { note: noteSchema.parse(row.value), snapshot };
}
