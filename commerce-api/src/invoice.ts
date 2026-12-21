import PDFDocument from "pdfkit";
import { AppError } from "./errors.js";
import { gstStates, type FiscalIdentity, type GstComponent, type GstSnapshot } from "./gst-contract.js";

type InvoiceAddress = { line1?: string; line2?: string; city?: string; state?: string; postalCode?: string; country?: string };
type Seller = { name: string; legalName?: string; gstin?: string; address?: string; email?: string; phone?: string; logoUrl?: string };
export type InvoiceLogoReader = (url: string) => Promise<Buffer | null>;
export type InvoiceSnapshot = {
  contact?: { name?: string; email?: string; phone?: string };
  shipping?: InvoiceAddress; billing?: InvoiceAddress; gstin?: string; codFee?: number;
  gst?: GstSnapshot; invoiceIdentity?: FiscalIdentity; redacted?: boolean;
};

export type InvoiceInput = { store: Seller; readLogo?: InvoiceLogoReader; sample?: boolean; order: {
  number: string; createdAt: string; status: string; subtotal: number; tax: number; shipping: number; discount: number; total: number;
  paymentStatus?: string; snapshot?: InvoiceSnapshot;
  lines: Array<{ variantId?: string; name: string; sku: string; quantity: number; unitPrice: number; tax: number }>;
} };

function documentFilename(kind: string, number: string) {
  return `${kind}-${number.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 100) || "order"}.pdf`;
}
export const invoiceFilename = (number: string) => documentFilename("invoice", number);
export const creditFilename = (number: string) => documentFilename("credit-note", number);

const currency = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const amount = (value: number) => `INR ${currency.format(value)}`;
const indiaDate = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const left = 46, right = 549, width = right - left, pageEnd = 765;
const ink = "#27191e", muted = "#62585c", accent = "#622f2e", border = "#ded5d0", tint = "#f6f0eb";
const componentLabels = { cgst: "CGST", sgst: "SGST", utgst: "UTGST", igst: "IGST" } as const;
const formatAddress = (address?: InvoiceAddress) => [address?.line1, address?.line2, [address?.city, address?.state, address?.postalCode].filter(Boolean).join(", "), address?.country].filter(Boolean).join("\n");
const singleLine = (value?: string) => value?.replace(/\s+/g, " ").trim() || "";

function rule(doc: PDFKit.PDFDocument, y: number) {
  doc.lineWidth(.6).strokeColor(border).moveTo(left, y).lineTo(right, y).stroke();
}

function textBlock(doc: PDFKit.PDFDocument, content: string[], x: number, y: number, area: number, align: "left" | "right" = "left") {
  doc.font("Helvetica").fontSize(9).fillColor(muted);
  for (const detail of content.filter(Boolean)) {
    doc.text(detail, x, y, { width: area, align, lineGap: 2 });
    y = doc.y + 3;
  }
  return y;
}

async function renderPdf(
  header: { title: string; identity: FiscalIdentity; seller: Seller; logoReader?: InvoiceLogoReader; sample?: boolean },
  render: (doc: PDFKit.PDFDocument) => void,
) {
  const { title, identity, seller, logoReader, sample } = header;
  const logo = seller.logoUrl && logoReader ? await logoReader(seller.logoUrl) : null;
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: left, bufferPages: true, info: { Title: `${title} ${identity.number}`, Author: seller.name } });
    const chunks: Buffer[] = [];
    doc.on("data", chunk => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.rect(left, 44, width, 4).fill(accent);
    doc.fillColor(accent).font("Helvetica-Bold").fontSize(19).text(title, 331, 65, { width: 218, align: "right" });
    const documentEnd = textBlock(doc, [identity.number, `Issued ${indiaDate.format(new Date(identity.issuedAt))}`, sample ? "Sample only - not a fiscal document" : ""], 315, doc.y + 8, 234, "right");
    let sellerY = 62;
    if (logo) {
      try {
        doc.image(logo, left, sellerY, { fit: [125, 41], valign: "center" });
        sellerY += 46;
      } catch { /* Keep the seller name visible if a retained image is damaged. */ }
    }
    const storeName = singleLine(seller.name);
    const legalName = singleLine(seller.legalName);
    doc.fillColor(ink).font("Helvetica-Bold").fontSize(20).text(storeName, left, sellerY, { width: 255 });
    const sellerEnd = textBlock(doc, [
      legalName !== storeName ? legalName : "",
      seller.gstin ? `GSTIN: ${seller.gstin}` : "",
      seller.address?.split(/\r?\n/).map(line => line.trim()).filter(Boolean).join("\n") || "", seller.email || "", singleLine(seller.phone),
    ], left, doc.y + 5, 255);
    const headerEnd = Math.max(documentEnd, sellerEnd) + 12;
    rule(doc, headerEnd);
    doc.x = left;
    doc.y = headerEnd + 15;
    render(doc);

    const pages = doc.bufferedPageRange();
    for (let page = pages.start; page < pages.start + pages.count; page++) {
      doc.switchToPage(page);
      const footer = 790;
      const originalBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      rule(doc, footer);
      const note = sample ? "SAMPLE DOCUMENT" : identity.number;
      doc.fontSize(8).font("Helvetica").fillColor(muted).text(note, left, footer + 10, { width: 310, lineBreak: false });
      doc.text(`${page - pages.start + 1} / ${pages.count}`, right - 70, footer + 10, { width: 70, align: "right", lineBreak: false });
      doc.page.margins.bottom = originalBottom;
    }
    doc.end();
  });
}

function recipient(doc: PDFKit.PDFDocument, snapshot: InvoiceSnapshot) {
  const shipping = formatAddress(snapshot.shipping);
  const billing = formatAddress(snapshot.billing ?? snapshot.shipping);
  const separate = Boolean(shipping && billing !== shipping);
  const y = doc.y;
  doc.font("Helvetica-Bold").fontSize(11).fillColor(ink).text(separate ? "Bill to" : "Billed and shipped to", left, y, { width: 225 });
  const billEnd = textBlock(doc, [snapshot.contact?.name || "Customer", snapshot.contact?.email || "", snapshot.contact?.phone || "", billing, snapshot.gstin ? `Customer GSTIN: ${snapshot.gstin}` : ""], left, doc.y + 5, 228);
  let shipEnd = y;
  if (separate) {
    doc.font("Helvetica-Bold").fontSize(11).fillColor(ink).text("Ship to", 304, y, { width: 245 });
    shipEnd = textBlock(doc, [shipping], 304, doc.y + 5, 245);
  }
  doc.y = Math.max(billEnd, shipEnd) + 17;
  doc.x = left;
}

type TotalRow = [label: string, value: number];
const taxRows = (tax: GstComponent): TotalRow[] => (Object.keys(componentLabels) as (keyof GstComponent)[])
  .filter(key => tax[key]).map(key => [componentLabels[key], tax[key] / 100]);
const taxDetails = (tax: GstComponent) => taxRows(tax).map(([label, value]) => `${label} ${amount(value)}`);

function totals(doc: PDFKit.PDFDocument, rows: TotalRow[], total: TotalRow) {
  if (doc.y + 40 + rows.length * 17 > pageEnd) doc.addPage();
  // Keep paired labels and values on the same y-coordinate irrespective of PDFKit's cursor.
  let y = doc.y + 8;
  for (const [label, value] of rows) {
    doc.fontSize(9).font("Helvetica").fillColor(muted).text(label, 266, y, { width: 168 });
    doc.text(amount(value), 434, y, { width: 101, align: "right" });
    y += 17;
  }
  doc.roundedRect(253, y + 1, 296, 34, 5).fill(accent);
  doc.font("Helvetica-Bold").fontSize(11).fillColor("#ffffff").text(total[0], 266, y + 12, { width: 168 });
  doc.text(amount(total[1]), 434, y + 12, { width: 101, align: "right" });
}

function itemsHeader(doc: PDFKit.PDFDocument) {
  const y = doc.y;
  doc.roundedRect(left, y, width, 25, 4).fill(tint);
  doc.font("Helvetica-Bold").fontSize(8.5).fillColor(accent);
  for (const [label, x, area, align] of [
    ["ITEM", 57, 262, "left"], ["QTY", 325, 42, "right"], ["UNIT PRICE", 379, 70, "right"], ["LISTED AMOUNT", 461, 76, "right"],
  ] as const) {
    doc.text(label, x, y + 9, { width: area, align });
  }
  doc.y = y + 34;
}

function items(doc: PDFKit.PDFDocument, order: InvoiceInput["order"], gst?: GstSnapshot) {
  if (doc.y > pageEnd - 100) doc.addPage();
  itemsHeader(doc);
  const lineTax = new Map(gst?.lines.map(line => [line.variantId, line]));
  for (const [index, item] of order.lines.entries()) {
    const details = item.variantId ? lineTax.get(item.variantId) : gst?.lines[index];
    const subtitle = [item.sku, details?.hsn && `HSN ${details.hsn}`].filter(Boolean).join("  |  ");
    const taxes = details ? [`Taxable ${amount(details.taxableMinor / 100)}`, `GST ${details.rate}%`, ...taxDetails(details)].join("  |  ") : "";
    const titleHeight = doc.font("Helvetica-Bold").fontSize(10).heightOfString(item.name, { width: 253 });
    const rowHeight = titleHeight + doc.font("Helvetica").fontSize(8.5).heightOfString([subtitle, taxes].filter(Boolean).join("\n"), { width: 253, lineGap: 2 }) + 18;
    if (doc.y + rowHeight > pageEnd) { doc.addPage(); itemsHeader(doc); }
    const y = doc.y;
    doc.font("Helvetica-Bold").fontSize(10).fillColor(ink).text(item.name, 57, y, { width: 253 });
    doc.font("Helvetica").fontSize(8.5).fillColor(muted);
    if (subtitle || taxes) doc.text([subtitle, taxes].filter(Boolean).join("\n"), 57, doc.y + 4, { width: 253, lineGap: 2 });
    doc.fontSize(9).fillColor(ink).text(String(item.quantity), 325, y, { width: 42, align: "right" });
    doc.text(amount(item.unitPrice), 379, y, { width: 70, align: "right" });
    doc.text(amount(item.unitPrice * item.quantity), 456, y, { width: 81, align: "right" });
    rule(doc, y + rowHeight - 7);
    doc.y = y + rowHeight;
  }
}

export async function generateInvoicePdf({ order, store, readLogo, sample }: InvoiceInput) {
  const snapshot = order.snapshot ?? {};
  const gst = snapshot.gst;
  if (gst && !snapshot.invoiceIdentity) throw new AppError(409, "INVOICE_NOT_ISSUED", "The tax invoice is available after order confirmation.");
  const identity = snapshot.invoiceIdentity ?? { number: order.number, issuedAt: order.createdAt };
  return renderPdf({ title: gst ? "Tax invoice" : "Invoice", seller: gst?.seller ?? store, identity, logoReader: readLogo, sample }, doc => {
    const metadata = gst
      ? [`Order: ${order.number}`, `Place of supply: ${gstStates[gst.destination]} (${gst.destination})`, "Reverse charge: No"]
      : [`Order status: ${order.status.replaceAll("_", " ")}`, `Payment status: ${(order.paymentStatus || "Pending").replaceAll("_", " ")}`];
    doc.y = textBlock(doc, metadata, left, doc.y, width) + 12;
    recipient(doc, snapshot);
    items(doc, order, gst);
    const rows: TotalRow[] = [["Subtotal", order.subtotal]];
    if (order.discount) rows.push(["Discount", -order.discount]);
    rows.push(["Shipping", order.shipping]);
    if (snapshot.codFee) rows.push(["COD charge", snapshot.codFee]);
    if (gst) {
      for (const fee of gst.fees) if (fee.taxMinor) rows.push([`${fee.name === "DELIVERY" ? "Shipping" : "COD"} GST at ${fee.rate}%`, fee.taxMinor / 100]);
      rows.push(["Total taxable amount", gst.taxableMinor / 100], ...taxRows(gst));
      if (gst.includedTaxMinor) rows.push(["GST included in listed prices", gst.includedTaxMinor / 100]);
      if (gst.addedTaxMinor) rows.push(["GST added", gst.addedTaxMinor / 100]);
    } else if (order.tax) rows.push(["GST", order.tax]);
    totals(doc, rows, ["Total", order.total]);
  });
}

export type CreditPdf = GstComponent & FiscalIdentity & {
  orderNumber: string; invoice: FiscalIdentity; refundId: string; reason: string;
  taxableMinor: number; amountMinor: number;
};

export function generateCreditNotePdf(note: CreditPdf, snapshot: InvoiceSnapshot, readLogo?: InvoiceLogoReader) {
  const gst = snapshot.gst;
  if (!gst) throw new AppError(404, "CREDIT_NOTE_NOT_FOUND", "Credit note not found.");
  return renderPdf({ title: "GST credit note", seller: gst.seller, identity: note, logoReader: readLogo }, doc => {
    doc.y = textBlock(doc, [
      `Original invoice: ${note.invoice.number} (${indiaDate.format(new Date(note.invoice.issuedAt))})`,
      `Order: ${note.orderNumber}`, `Refund reference: ${note.refundId}`, `Place of supply: ${gstStates[gst.destination]} (${gst.destination})`,
      `Reason: ${note.reason}`,
    ], left, doc.y, width) + 12;
    recipient(doc, snapshot);
    totals(doc, [["Credited taxable amount", note.taxableMinor / 100], ...taxRows(note)], ["Total credit", note.amountMinor / 100]);
  });
}
