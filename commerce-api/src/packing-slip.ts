import PDFDocument from "pdfkit";
import type { StoredOrder } from "./store.js";

export function generatePackingSlipPdf(storeName: string, order: StoredOrder) {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margin: 48,
      info: { Title: `Packing slip ${order.number}`, Author: storeName },
    });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const left = doc.page.margins.left;
    const right = doc.page.width - doc.page.margins.right;
    const bottom = doc.page.height - doc.page.margins.bottom;
    const width = right - left;
    const grid = { sku: left + width * 0.58, quantity: right - 64 };
    const itemWidth = grid.sku - left - 16;
    const skuWidth = grid.quantity - grid.sku - 12;
    const sectionRule = (y: number) => {
      doc.strokeColor("#bbaa9f").moveTo(left, y).lineTo(right, y).stroke();
    };
    const heading = () => {
      doc.fillColor("#1c0710").font("Helvetica-Bold").fontSize(9);
      const y = doc.y;
      doc.text("Item", left, y, { width: itemWidth });
      doc.text("SKU", grid.sku, y, { width: skuWidth });
      doc.text("Qty", grid.quantity, y, { width: 64, align: "right" });
      sectionRule(y + 16);
      return y + 26;
    };
    const nextPage = () => {
      doc.addPage();
      doc.fillColor("#1c0710").font("Helvetica-Bold").fontSize(11)
        .text(`Packing slip · ${order.number}`, left, doc.y, { width });
      doc.moveDown();
      return heading();
    };

    doc.fillColor("#1c0710").font("Helvetica-Bold").fontSize(20).text(storeName);
    doc.fontSize(14).text("Packing slip");
    doc.font("Helvetica").fontSize(10).text(`Order ${order.number}`);
    doc.text(`Placed ${new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium", timeZone: "Asia/Kolkata",
    }).format(new Date(order.createdAt))}`);
    doc.text(`Status: ${order.status.replaceAll("_", " ")}`);
    doc.moveDown();

    const address = order.invoiceSnapshot?.shipping;
    const contact = order.invoiceSnapshot?.contact;
    const locality = [address?.city, address?.state, address?.postalCode].filter(Boolean).join(", ");
    const deliveryLines = [address?.line1, address?.line2, locality, address?.country].filter(Boolean);
    doc.font("Helvetica-Bold").text("Ship to");
    doc.font("Helvetica").text(contact?.name || "Customer");
    doc.text(deliveryLines.join("\n") || "Delivery address unavailable");
    doc.moveDown(1.5);

    let y = heading();
    for (const line of order.lines) {
      doc.font("Helvetica").fontSize(10);
      const rowHeight = Math.max(
        doc.heightOfString(line.name, { width: itemWidth }),
        doc.heightOfString(line.sku, { width: skuWidth }),
      ) + 12;
      if (y + rowHeight > bottom) y = nextPage();
      doc.font("Helvetica").fontSize(10).fillColor("#1c0710");
      doc.text(line.name, left, y, { width: itemWidth });
      doc.text(line.sku, grid.sku, y, { width: skuWidth });
      doc.text(String(line.quantity), grid.quantity, y, { width: 64, align: "right" });
      y += rowHeight;
    }
    if (y + 30 > bottom) y = nextPage();
    sectionRule(y);
    doc.font("Helvetica-Bold").text(`Total units: ${order.lines.reduce((sum, line) => sum + line.quantity, 0)}`, left, y + 10, { width, align: "right" });
    doc.end();
  });
}
