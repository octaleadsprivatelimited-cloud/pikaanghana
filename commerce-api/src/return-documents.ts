import PDFDocument from "pdfkit";
import { Prisma, type PrismaClient } from "@prisma/client";
import { AppError } from "./errors.js";

type DocumentLine = [string, string];

export function commerceDocument(title: string, storeName: string, lines: DocumentLine[]) {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 48, info: { Title: title, Author: storeName } });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.fillColor("#1c0710").font("Helvetica-Bold").fontSize(22).text(storeName).moveDown(.35);
    doc.fontSize(16).text(title).moveDown(1.25);
    for (const [label, value] of lines) {
      doc.fontSize(10).fillColor("#622f2e").font("Helvetica-Bold").text(label);
      doc.fillColor("#1c0710").font("Helvetica").fontSize(11).text(value).moveDown(.65);
    }
    doc.end();
  });
}

export async function readReturnLabel(db: PrismaClient, id: string, userId?: string) {
  const record = await db.returnRequest.findFirst({ where: { id, ...(userId ? { userId, order: { userId } } : {}), status: { in: ["APPROVED", "RECEIVED", "REFUNDED", "COMPLETED"] } },
    select: { status: true, pickup: true, order: { select: { number: true, addressSnapshot: true } } } });
  if (!record || (record.order.addressSnapshot as { redacted?: boolean }).redacted) throw new AppError(404, "RETURN_LABEL_NOT_FOUND", "Return label unavailable.");
  const pickup = record.pickup as { status?: string; courier?: string; trackingNumber?: string } | null;
  const lines: DocumentLine[] = [["Order", record.order.number], ["Return reference", id]];
  if (pickup?.courier && pickup.trackingNumber && pickup.status !== "CANCELLED") lines.push(["Assigned courier and pickup reference", `${pickup.courier} · ${pickup.trackingNumber}`]);
  return { reference: record.order.number, lines };
}

export async function readReturnReceipt(db: PrismaClient, id: string, userId?: string) {
  const request = await db.returnRequest.findFirst({ where: { id, status: "REFUNDED", ...(userId ? { userId, order: { userId } } : {}) },
    select: { orderId: true, refund: { select: { amount: true, status: true, externalId: true, id: true, createdAt: true } },
      order: { select: { number: true, currency: true, addressSnapshot: true } } },
  });
  if (!request || (request.order.addressSnapshot as { redacted?: boolean }).redacted) throw new AppError(404, "REFUND_DOCUMENT_NOT_FOUND", "Refund confirmation unavailable.");
  const { reimbursementRecords, manualReimbursementSource } = await import("./manual-reimbursements.js");
  const recorded = reimbursementRecords(await db.orderHistory.findMany({ where: { orderId: request.orderId, source: manualReimbursementSource }, select: { metadata: true, source: true } })).filter(record => record.returnRequestId === id);
  const verified = request.refund?.status === "SUCCEEDED" ? [request.refund] : [];
  if (verified.length === 0 && recorded.length === 0) throw new AppError(404, "REFUND_DOCUMENT_NOT_FOUND", "Refund confirmation unavailable.");
  const money = (value: number) => `${request.order.currency} ${value.toFixed(2)}`;
  return {
    reference: request.order.number, lines: [
      ["Order", request.order.number], ["Return reference", id],
      ...verified.map(refund => ["Completed refund", `${money(Number(refund.amount))} · ${refund.externalId ?? refund.id}`] as DocumentLine),
      ...recorded.map(refund => ["Recorded COD reimbursement", `${money(refund.amount)} · ${refund.reference} · ${refund.recordedAt.slice(0, 10)}`] as DocumentLine),
    ] as DocumentLine[],
  };
}

export async function auditDocument(db: PrismaClient, userId: string, resource: string, resourceId: string, document: string) {
  await db.auditLog.create({ data: { userId, action: "commerce.document_downloaded", resource, resourceId, after: { document } satisfies Prisma.InputJsonObject } });
}
