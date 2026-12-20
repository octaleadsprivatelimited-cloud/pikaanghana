import PDFDocument from "pdfkit";
import { AppError } from "./errors.js";
import type { StoredOrder, StoredShipment } from "./store.js";

export function generateShippingLabel(storeName: string, order: Pick<StoredOrder, "number" | "parcels" | "invoiceSnapshot">, shipment: StoredShipment) {
  const { shipping, contact, redacted } = order.invoiceSnapshot || {};
  if (redacted || !shipping?.line1 || !shipping.postalCode || !contact?.name) {
    throw new AppError(409, "SHIPMENT_LABEL_UNAVAILABLE", "A complete current delivery address is required to print the label.");
  }
  if (shipment.provider === "pickup") throw new AppError(409, "NOT_COURIER_SHIPMENT", "Store pickup orders do not use shipping labels.");
  if (shipment.status === "AWAITING_AWB") throw new AppError(409, "SHIPMENT_LABEL_UNAVAILABLE", "Wait for the courier assignment before printing the shipping label.");
  const recipientName = contact.name;
  const parcelIndex = order.parcels?.findIndex(parcel => parcel.id === shipment.id) ?? -1;
  const lines = [
    shipping.line1, shipping.line2, [shipping.city, shipping.state].filter(Boolean).join(", "),
    [shipping.postalCode, shipping.country === "IN" ? "India" : shipping.country].filter(Boolean).join(" "),
  ].filter(Boolean).join("\n");
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: [288, 432], margin: 21, compress: false, info: { Title: `Shipping label ${order.number}` } });
    const chunks: Uint8Array[] = [];
    doc.on("data", (data: Uint8Array) => chunks.push(data));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.font("Helvetica-Bold").fontSize(18).fillColor("#1c0710").text("SHIPPING LABEL");
    doc.font("Helvetica").fontSize(9).text("Store-printed address label").moveDown(0.8);
    doc.font("Helvetica-Bold").fontSize(10).text(storeName);
    doc.font("Helvetica").text(`Order: ${order.number}`);
    if (parcelIndex >= 0) doc.text(`Parcel ${parcelIndex + 1}`);
    doc.text(`Courier: ${shipment.courier || shipment.provider}`);
    if (shipment.awb) doc.text(`Tracking: ${shipment.awb}`);
    doc.moveDown().font("Helvetica-Bold").fontSize(10).text("SHIP TO").moveDown(0.3);
    doc.fontSize(13).text(recipientName, { ellipsis: true, height: 22 });
    doc.font("Helvetica").fontSize(11).text(lines, { ellipsis: true, height: 150 });
    if (contact.phone) doc.text(`Phone: ${contact.phone}`, { ellipsis: true, height: 25 });
    doc.end();
  });
}
