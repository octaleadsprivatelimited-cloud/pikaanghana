import { crc32 } from "node:zlib";
import PDFDocument from "pdfkit";
import type { AnalysisFormat, AnalysisMetrics, AnalysisResult } from "./commerce-analysis-contract.js";
import { reportGroups } from "./commerce-analysis-contract.js";

const reportFields: Array<[keyof AnalysisMetrics, string]> = [
  ["orders", "Orders"], ["units", "Units"], ["grossMinor", "Gross merchandise INR"], ["discountMinor", "Discounts INR"],
  ["merchandiseRefundMinor", "Allocated merchandise refunds INR"], ["netSalesMinor", "Net merchandise INR"], ["revenueMinor", "Order receipts INR"],
  ["refundMinor", "Recorded refunds INR"], ["shippingMinor", "Shipping charged INR"], ["taxMinor", "Tax INR"],
  ["costMinor", "Historical COGS INR"], ["grossProfitMinor", "Merchandise gross profit INR"], ["missingCostUnits", "Missing cost units"],
  ["evidenceReview", "Orders with conflicting evidence"], ["notYetRecognized", "Other orders"],
  ["stockOnHand", "On hand units (current)"], ["stockReserved", "Reserved units (current)"], ["stockAvailable", "Available units (current)"],
  ["firstTimeBuyers", "First-time accounts"], ["repeatBuyers", "Repeat accounts"], ["purchaserCount", "Purchasing accounts"],
];
type Cell = { value: string; numeric?: boolean };

function rupee(amount: string) {
  const value = BigInt(amount);
  const positive = value < 0n ? -value : value;
  return `${value < 0n ? "-" : ""}${positive / 100n}.${String(positive % 100n).padStart(2, "0")}`;
}
const cells = (values: string[]) => values.map(value => ({ value }));
function toRows(report: AnalysisResult): Cell[][] {
  const row = (name: string, period: string, metrics: AnalysisMetrics): Cell[] => [
    ...cells([name, period]),
    ...reportFields.map(([field]) => {
      const amount = metrics[field];
      return amount === null ? { value: "Unavailable" } : { numeric: true, value: typeof amount === "string" ? rupee(amount) : String(amount) };
    }),
  ];
  const current = `${report.query.from} to ${report.query.to}`, previous = `${report.previous.from} to ${report.previous.to}`;
  return [
    cells([`pikaanghana report · ${reportGroups[report.query.group]}`]),
    cells(["India time · INR · Merchandise refunds are allocated in proportion to order components."]),
    cells(["Gross profit excludes overhead, merchant shipping cost and payment fees. Missing historical costs are marked unavailable."]),
    ...(report.currentMembership ? [cells(["Current collection membership can overlap. Collection rows do not add to store totals."])] : []),
    ...(report.inventoryLive ? [cells(["Inventory columns show current stock. Historical inventory is unavailable in this report."])] : []),
    cells(["Group", "Period", ...reportFields.map(([, label]) => label)]),
    row("Store total", current, report.current), row("Store total", previous, report.prior),
    ...report.rows.flatMap(group => [row(group.label, current, group.current), row(group.label, previous, group.previous)]),
  ];
}

const csvCell = ({ value, numeric }: Cell) => {
  const safe = !numeric && /^[\s\uFEFF]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
};
const xml = (value: string) => value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** A bounded, uncompressed ZIP container for a single OOXML worksheet. */
function zip(entries: Record<string, string>) {
  const local: Buffer[] = [], central: Buffer[] = [];
  let offset = 0, directorySize = 0;
  for (const [name, value] of Object.entries(entries)) {
    const path = Buffer.from(name), content = Buffer.from(value), crc = crc32(content);
    const entry = Buffer.alloc(30);
    entry.writeUInt32LE(0x04034b50); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(0x21, 12);
    entry.writeUInt32LE(crc, 14); entry.writeUInt32LE(content.length, 18); entry.writeUInt32LE(content.length, 22); entry.writeUInt16LE(path.length, 26);
    local.push(entry, path, content);
    const index = Buffer.alloc(46);
    index.writeUInt32LE(0x02014b50); index.writeUInt16LE(20, 4); index.writeUInt16LE(20, 6); index.writeUInt16LE(0x21, 14);
    index.writeUInt32LE(crc, 16); index.writeUInt32LE(content.length, 20); index.writeUInt32LE(content.length, 24); index.writeUInt16LE(path.length, 28); index.writeUInt32LE(offset, 42);
    central.push(index, path);
    directorySize += index.length + path.length;
    offset += entry.length + path.length + content.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(directorySize, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}

function workbook(rows: Cell[][]) {
  const sheet = rows.map((row, index) => `<row r="${index + 1}">${row.map(cell => cell.numeric ? `<c><v>${cell.value}</v></c>`
    : `<c t="inlineStr"><is><t xml:space="preserve">${xml(cell.value)}</t></is></c>`).join("")}</row>`).join("");
  const sheetRoot = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const relation = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const packageRels = "http://schemas.openxmlformats.org/package/2006/relationships";
  return zip({
    "[Content_Types].xml": '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    "_rels/.rels": `<Relationships xmlns="${packageRels}"><Relationship Id="rId1" Type="${relation}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook xmlns="${sheetRoot}" xmlns:r="${relation}"><sheets><sheet name="Commerce report" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships xmlns="${packageRels}"><Relationship Id="rId1" Type="${relation}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml": `<worksheet xmlns="${sheetRoot}"><sheetData>${sheet}</sheetData></worksheet>`,
  });
}

function printable(report: AnalysisResult) {
  return new Promise<Buffer>((resolve, reject) => {
    const pdf = new PDFDocument({ size: "A4", margin: 45, info: { Title: "pikaanghana commerce report" } });
    const parts: Uint8Array[] = [];
    pdf.on("data", (part: Uint8Array) => parts.push(part));
    pdf.on("end", () => resolve(Buffer.concat(parts)));
    pdf.on("error", reject);
    pdf.font("Helvetica-Bold").fontSize(18).text("pikaanghana commerce report");
    pdf.font("Helvetica").fontSize(11).text(`${reportGroups[report.query.group]}   |   ${report.query.from} to ${report.query.to}`);
    pdf.text(`Comparison   ${report.previous.from} to ${report.previous.to}   |   India time, INR`);
    pdf.moveDown().fontSize(9).text("Merchandise refunds are allocated proportionally. Gross profit excludes overhead and fees; missing costs are marked unavailable.");
    if (report.currentMembership) pdf.text("Current collection membership can overlap. Collection rows are not additive.");
    if (report.inventoryLive) pdf.text("Stock counts reflect current inventory.");
    pdf.moveDown();
    const metrics = (row: AnalysisMetrics) => `Orders ${row.orders}  |  Gross INR ${rupee(row.grossMinor)}  |  Net INR ${rupee(row.netSalesMinor)}  |  Gross profit ${row.grossProfitMinor === null ? "unavailable" : `INR ${rupee(row.grossProfitMinor)}`}`;
    const stock = (row: AnalysisMetrics) => `Stock on hand ${row.stockOnHand}  |  Available ${row.stockAvailable}  |  Reserved ${row.stockReserved}`;
    for (const row of [{label: "Store total", current: report.current, previous: report.prior}, ...report.rows]) {
      if (pdf.y > 720) pdf.addPage();
      pdf.font("Helvetica-Bold").fontSize(10).text(row.label);
      pdf.font("Helvetica").fontSize(9).text(`Selected period: ${report.inventoryLive ? stock(row.current) : metrics(row.current)}`);
      if (!report.inventoryLive) pdf.text(`Previous period: ${metrics(row.previous)}`);
      pdf.moveDown(.55);
    }
    pdf.end();
  });
}

export async function renderCommerceAnalysis(report: AnalysisResult, format: AnalysisFormat) {
  if (format === "pdf") return { type: "application/pdf", bytes: await printable(report) };
  const rows = toRows(report);
  if (format === "xlsx") return { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", bytes: workbook(rows) };
  return { type: "text/csv", bytes: Buffer.from(`\uFEFF${rows.map(row => row.map(csvCell).join(",")).join("\r\n")}\r\n`) };
}
