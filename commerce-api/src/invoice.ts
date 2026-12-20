import PDFDocument from "pdfkit";
import { AppError } from "./errors.js";
import { gstStates, type FiscalIdentity, type GstComponent, type GstSnapshot } from "./gst-contract.js";

type InvoiceAddress = { line1?: string; line2?: string; city?: string; state?: string; postalCode?: string; country?: string };
type Seller = { name: string; legalName?: string; gstin?: string; address?: string; email?: string; phone?: string };
export type InvoiceSnapshot = {
  contact?: { name?: string; email?: string; phone?: string };
  shipping?: InvoiceAddress; billing?: InvoiceAddress; gstin?: string; codFee?: number;
  gst?: GstSnapshot; invoiceIdentity?: FiscalIdentity; redacted?: boolean;
};

export type InvoiceInput = { store: Seller; order: {
  number: string; createdAt: string; status: string; subtotal: number; tax: number; shipping: number; discount: number; total: number;
  paymentStatus?: string; snapshot?: InvoiceSnapshot;
  lines: Array<{ variantId?: string; name: string; sku: string; quantity: number; unitPrice: number; tax: number }>;
} };

function documentFilename(kind: string, number: string) {
  return `${kind}-${number.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 100) || "order"}.pdf`;
}
export const invoiceFilename = (number: string) => documentFilename("invoice", number);
export const creditFilename = (number: string) => documentFilename("credit-note", number);
const amount = (value: number) => `INR ${value.toFixed(2)}`;
const indiaDate = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const left = 48, right = 547, ink = "#17221e", muted = "#69716d", accent = "#a85132", border = "#dfe3df";
const componentLabels = { cgst: "CGST", sgst: "SGST", utgst: "UTGST", igst: "IGST" } as const;
const formatAddress = (address?: InvoiceAddress) => [address?.line1, address?.line2, [address?.city, address?.state, address?.postalCode].filter(Boolean).join(", "), address?.country].filter(Boolean).join("\n");

function renderPdf(title: string, seller: Seller, render: (doc: PDFKit.PDFDocument) => void) {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: left, info: { Title: title, Author: seller.name } });
    const chunks: Buffer[] = [];
    doc.on("data", chunk => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.fillColor(ink).font("Helvetica-Bold").fontSize(22).text(seller.name);
    doc.fillColor(muted).font("Helvetica").fontSize(9);
    for (const detail of [seller.legalName, seller.gstin && `GSTIN: ${seller.gstin}`, seller.address, [seller.email, seller.phone].filter(Boolean).join("  |  ")]) {
      if (detail) doc.text(detail);
    }
    doc.moveDown();
    render(doc);
    doc.end();
  });
}

function drawRule(doc: PDFKit.PDFDocument) {
  doc.strokeColor(border).moveTo(left, doc.y).lineTo(right, doc.y).stroke();
  doc.moveDown();
}

function recipient(doc: PDFKit.PDFDocument, snapshot: InvoiceSnapshot) {
  const shipping = formatAddress(snapshot.shipping);
  const billing = formatAddress(snapshot.billing ?? snapshot.shipping);
  doc.moveDown();
  drawRule(doc);
  doc.fillColor(ink).font("Helvetica-Bold").fontSize(10).text(billing && billing !== shipping ? "Bill to" : "Billed and shipped to");
  doc.font("Helvetica").fontSize(9).fillColor(muted).text(snapshot.contact?.name || "Customer");
  for (const detail of [snapshot.contact?.email, snapshot.contact?.phone, billing, snapshot.gstin && `Customer GSTIN: ${snapshot.gstin}`]) {
    if (detail) doc.text(detail);
  }
  if (shipping && shipping !== billing) {
    doc.moveDown(.5).fillColor(ink).font("Helvetica-Bold").text("Ship to");
    doc.font("Helvetica").fillColor(muted).text(shipping);
  }
  doc.moveDown();
}

function totalsRow(doc: PDFKit.PDFDocument, label: string, value: number, bold = false) {
  const y = doc.y;
  doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(9).fillColor(bold ? ink : muted);
  doc.text(label, 280, y, { width: 150 });
  doc.text(amount(value), 430, y, { width: 117, align: "right" });
  doc.moveDown(.38);
}

function taxRows(doc: PDFKit.PDFDocument, tax: GstComponent) {
  for (const key of Object.keys(componentLabels) as (keyof GstComponent)[]) {
    if (tax[key]) totalsRow(doc, componentLabels[key], tax[key] / 100);
  }
}

function fiscalHeader(doc: PDFKit.PDFDocument, title: string, identity: FiscalIdentity) {
  doc.fillColor(accent).font("Helvetica-Bold").fontSize(10).text(title);
  doc.fillColor(ink).fontSize(9).text(`Number: ${identity.number}`);
  doc.text(`Issued: ${indiaDate.format(new Date(identity.issuedAt))}`);
  doc.font("Helvetica");
}

export async function generateInvoicePdf({ order, store }: InvoiceInput) {
  const snapshot = order.snapshot ?? {};
  const gst = snapshot.gst;
  if (gst && !snapshot.invoiceIdentity) throw new AppError(409, "INVOICE_NOT_ISSUED", "The tax invoice is available after order confirmation.");
  const identity = snapshot.invoiceIdentity ?? { number: order.number, issuedAt: order.createdAt };
  return renderPdf(`Invoice ${identity.number}`, gst?.seller ?? store, doc => {
    fiscalHeader(doc, "TAX INVOICE", identity);
    if (gst) {
      doc.text(`Order: ${order.number}`);
      doc.text(`Place of supply: ${gstStates[gst.destination]} (${gst.destination})`);
      doc.text("Reverse charge: No");
    } else {
      doc.text(`Order status: ${order.status.replaceAll("_", " ")}`);
      doc.text(`Payment status: ${(order.paymentStatus || "Pending").replaceAll("_", " ")}`);
    }
    recipient(doc, snapshot);
    doc.fillColor(ink).font("Helvetica-Bold").fontSize(9);
    doc.text(gst ? "Items, HSN and tax details" : "Items");
    drawRule(doc);
    for (const [index, item] of order.lines.entries()) {
      const details = gst?.lines.find(line => line.variantId === item.variantId) ?? (item.variantId ? undefined : gst?.lines[index]);
      if (doc.y > 650) doc.addPage();
      doc.fillColor(ink).font("Helvetica-Bold").fontSize(9).text(item.name, left, doc.y, { width: 380 });
      doc.fillColor(muted).font("Helvetica").fontSize(8);
      const description = [item.sku, details?.hsn && `HSN ${details.hsn}`, `${item.quantity} × ${amount(item.unitPrice)}`].filter(Boolean);
      doc.text(description.join("  |  "));
      if (details) {
        const split = Object.entries(componentLabels).filter(([key]) => details[key as keyof GstComponent])
          .map(([key, label]) => `${label} ${amount(details[key as keyof GstComponent] / 100)}`);
        doc.text([`Taxable ${amount(details.taxableMinor / 100)}`, `GST ${details.rate}%`, ...split].join("  |  "));
      }
      doc.moveDown(.75);
    }
    if (doc.y > 555) doc.addPage();
    doc.moveDown();
    totalsRow(doc, "Subtotal", order.subtotal);
    if (order.discount) totalsRow(doc, "Discount", -order.discount);
    totalsRow(doc, "Shipping", order.shipping);
    if (snapshot.codFee) totalsRow(doc, "COD charge", snapshot.codFee);
    if (gst) {
      for (const fee of gst.fees) if (fee.taxMinor) totalsRow(doc, `${fee.name === "DELIVERY" ? "Shipping" : "COD"} GST at ${fee.rate}%`, fee.taxMinor / 100);
      totalsRow(doc, "Total taxable amount", gst.taxableMinor / 100);
      taxRows(doc, gst);
      if (gst.includedTaxMinor) totalsRow(doc, "GST included in listed prices", gst.includedTaxMinor / 100);
      if (gst.addedTaxMinor) totalsRow(doc, "GST added", gst.addedTaxMinor / 100);
    } else totalsRow(doc, "GST", order.tax);
    totalsRow(doc, "Total", order.total, true);
  });
}

export type CreditPdf = GstComponent & FiscalIdentity & {
  orderNumber: string; invoice: FiscalIdentity; refundId: string; reason: string;
  taxableMinor: number; amountMinor: number;
};

export function generateCreditNotePdf(note: CreditPdf, snapshot: InvoiceSnapshot) {
  const gst = snapshot.gst;
  if (!gst) throw new AppError(404, "CREDIT_NOTE_NOT_FOUND", "Credit note not found.");
  return renderPdf(`Credit note ${note.number}`, gst.seller, doc => {
    fiscalHeader(doc, "GST CREDIT NOTE", note);
    doc.text(`Original invoice: ${note.invoice.number} (${indiaDate.format(new Date(note.invoice.issuedAt))})`);
    doc.text(`Order: ${note.orderNumber}`);
    doc.text(`Refund reference: ${note.refundId}`);
    doc.text(`Place of supply: ${gstStates[gst.destination]} (${gst.destination})`);
    doc.text(`Reason: ${note.reason}`);
    recipient(doc, snapshot);
    totalsRow(doc, "Credited taxable amount", note.taxableMinor / 100);
    taxRows(doc, note);
    totalsRow(doc, "Total credit", note.amountMinor / 100, true);
  });
}
