import { randomBytes } from "node:crypto";
import type express from "express";
import PDFDocument from "pdfkit";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { localCampaignsAllowed } from "./local-campaigns.js";
import { auditDocument } from "./return-documents.js";
import { returnLogisticsParams } from "./return-logistics.js";
import { authorize } from "./security.js";
import { validate } from "./validate.js";

const milestones = ["LABEL_CREATED", "COLLECTED", "IN_TRANSIT", "DELIVERED", "CANCELLED"] as const;
const scansAllowed = z.enum(milestones).exclude(["LABEL_CREATED"]);
const scanRequest = z.object({ status: scansAllowed, note: z.string().trim().min(3).max(200) }).strict();
const issueRequest = z.object({}).strict();
type CarrierScan = z.infer<typeof scanRequest>;
const notFound = () => new AppError(404, "RETURN_CARRIER_NOT_FOUND", "The local return shipment is unavailable.");
const stateChanged = (message: string) => new AppError(409, "RETURN_CARRIER_STATE", message);
const activeReturnStates = ["APPROVED", "RECEIVED", "REFUNDED", "COMPLETED"];
const statusNext: Record<string, string[]> = {
  LABEL_CREATED: ["COLLECTED", "CANCELLED"], COLLECTED: ["IN_TRANSIT"], IN_TRANSIT: ["DELIVERED"],
};

function redacted(snapshot: unknown) {
  return snapshot != null && typeof snapshot === "object" && "redacted" in snapshot && snapshot.redacted === true;
}
async function readRequest(db: Prisma.TransactionClient, id: string, userId?: string) {
  const orderScope = userId ? { userId } : undefined;
  const request = await db.returnRequest.findFirst({ where: { id, ...orderScope, ...(orderScope && { order: orderScope }) },
    select: { status: true, pickup: true, order: { select: { number: true, addressSnapshot: true } },
      items: { select: { quantity: true } }, localParcel: { select: { trackingCode: true, status: true, createdAt: true,
        scans: { select: { status: true, occurredAt: true }, orderBy: [{ occurredAt: "asc" }, { id: "asc" }] } } } } });
  if (!request || redacted(request.order.addressSnapshot) || !activeReturnStates.includes(request.status)) throw notFound();
  return request;
}

function carrierDto(parcel: NonNullable<Awaited<ReturnType<typeof readRequest>>["localParcel"]>) {
  return { ...parcel, carrier: "Pikaanghana Test Courier", testOnly: true as const, canDownload: parcel.status !== "CANCELLED" };
}
async function readParcel(db: PrismaClient, id: string, userId?: string) {
  const request = await readRequest(db, id, userId);
  if (!request.localParcel) return null;
  return carrierDto(request.localParcel);
}

async function lockRequest(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM \`ReturnRequest\` WHERE id = ${id} FOR UPDATE`;
  return readRequest(tx, id);
}

async function issueParcel(db: PrismaClient, id: string, actorId: string) {
  return db.$transaction(async tx => {
    const request = await lockRequest(tx, id);
    if (request.localParcel) return { parcel: carrierDto(request.localParcel), replayed: true };
    if (request.status !== "APPROVED") throw stateChanged("Approve the return before issuing a label.");
    const pickup = request.pickup as { status?: string } | null;
    if (pickup?.status && pickup.status !== "CANCELLED")
      throw stateChanged("Cancel the manual pickup before issuing a test carrier label.");
    if (!request.items.length) throw stateChanged("The return needs at least one approved item.");
    const trackingCode = `PKR-${randomBytes(6).toString("hex").toUpperCase()}`;
    const parcel = await tx.localReturnParcel.create({ data: { returnId: id, trackingCode, status: "LABEL_CREATED",
      scans: { create: { status: "LABEL_CREATED", note: "Synthetic carrier generated a test label" } } },
      select: { trackingCode: true, status: true, createdAt: true, scans: { select: { status: true, occurredAt: true } } } });
    await tx.auditLog.create({ data: { userId: actorId, resource: "return_request", resourceId: id, action: "return.test_label_issued",
      after: { trackingCode, status: parcel.status } } });
    return { parcel: carrierDto(parcel), replayed: false };
  }, { isolationLevel: "ReadCommitted" });
}

async function recordScan(db: PrismaClient, id: string, actorId: string, input: CarrierScan) {
  return db.$transaction(async tx => {
    const request = await lockRequest(tx, id);
    const current = request.localParcel;
    if (!current) throw notFound();
    const previous = await tx.localReturnParcelScan.findUnique({ where: { returnId_status: { returnId: id, status: input.status } }, select: { note: true } });
    if (previous) {
      if (previous.note !== input.note) throw stateChanged("This milestone already has a different recorded scan.");
      return carrierDto(current);
    }
    if (request.status !== "APPROVED" || !statusNext[current.status]?.includes(input.status))
      throw stateChanged("This milestone is out of order for the return shipment.");
    // Carrier scans only change carrier tracking. Receiving, inventory inspection and refunds remain independent.
    const parcel = await tx.localReturnParcel.update({ where: { returnId: id }, data: { status: input.status,
      scans: { create: { status: input.status, note: input.note, occurredAt: new Date(Math.max(Date.now(), (current.scans.at(-1)?.occurredAt?.getTime() ?? 0) + 1)) } } },
      select: { trackingCode: true, status: true, createdAt: true, scans: { select: { status: true, occurredAt: true }, orderBy: [{ occurredAt: "asc" }, { id: "asc" }] } } });
    await tx.auditLog.create({ data: { userId: actorId, resource: "return_request", resourceId: id, action: "return.test_carrier_scan",
      before: { status: current.status }, after: { status: parcel.status } } });
    return carrierDto(parcel);
  }, { isolationLevel: "ReadCommitted" });
}

const code39: Record<string, string> = {
  "0":"nnnwwnwnn", "1":"wnnwnnnnw", "2":"nnwwnnnnw", "3":"wnwwnnnnn", "4":"nnnwwnnnw",
  "5":"wnnwwnnnn", "6":"nnwwwnnnn", "7":"nnnwnnwnw", "8":"wnnwnnwnn", "9":"nnwwnnwnn",
  A:"wnnnnwnnw", B:"nnwnnwnnw", C:"wnwnnwnnn", D:"nnnnwwnnw", E:"wnnnwwnnn", F:"nnwnwwnnn",
  K:"wnnnnnnww", P:"nnwnwnnwn", R:"wnnnnnwwn", "-":"nwnnnnwnw", "*":"nwnnwnwnn",
};

function renderLabel(trackingCode: string, orderNumber: string, returnUnits: number) {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: [440, 320], margin: 30, compress: false, info: { Title: "Pikaanghana test carrier return label" } });
    const buffers: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => buffers.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(buffers)));
    doc.on("error", reject);
    doc.font("Helvetica-Bold").fontSize(18).text("TEST ONLY - NO LIVE POSTAGE");
    doc.moveDown(0.4).fontSize(14).text("Pikaanghana Test Courier");
    doc.font("Helvetica").fontSize(10).moveDown().text(`Order: ${orderNumber}`).text(`Return units: ${returnUnits}`);
    doc.moveDown().font("Helvetica-Bold").fontSize(13).text(trackingCode);
    let x = 34;
    const y = doc.y + 12;
    for (const char of `*${trackingCode}*`) {
      for (const [i, width] of [...code39[char]!].entries()) {
        const pixels = width === "w" ? 3 : 1;
        if (i % 2 === 0) doc.rect(x, y, pixels, 44).fill("black");
        x += pixels;
      }
      x += 1;
    }
    doc.font("Helvetica").fontSize(9).text("Synthetic return hub. Use this label only for local workflow testing.", 34, y + 52);
    doc.end();
  });
}

type RouteOptions = { db?: PrismaClient; environment: string; databaseUrl: string; auth: express.RequestHandler; limiter: (n: number, ms: number) => express.RequestHandler };
export function registerLocalReturnCarrier(app: express.Express, options: RouteOptions) {
  const { auth, limiter } = options;
  const admin = "/api/v1/admin/returns/:id/test-carrier";
  const account = "/api/v1/account/returns/:id/test-carrier";
  const allow = authorize("returns:read");
  const write = authorize("returns:read", "returns:update", "shipping:create");
  const customer: express.RequestHandler = (req, _res, next) =>
    req.principal?.role === "CUSTOMER" ? next() : next(new AppError(403, "CUSTOMER_REQUIRED", "A customer account is required."));
  const dbFor = (req: express.Request) => {
    if (!options.db || !localCampaignsAllowed(options.environment, options.databaseUrl, req.hostname)) throw notFound();
    return options.db;
  };
  const label = (asCustomer: boolean): express.RequestHandler => async (req, res) => {
    const db = dbFor(req), id = String(req.params.id), request = await readRequest(db, id, asCustomer ? req.principal!.sub : undefined);
    if (!request.localParcel || request.localParcel.status === "CANCELLED") throw notFound();
    const pdf = await renderLabel(request.localParcel.trackingCode, request.order.number, request.items.reduce((sum, item) => sum + item.quantity, 0));
    await auditDocument(db, req.principal!.sub, "return_request", id, "local_test_carrier_label");
    return res.set("Cache-Control", "private, no-store").attachment("return-test-label.pdf").type("application/pdf").send(pdf);
  };
  app.get(admin, auth, allow, limiter(60, 60_000), validate(returnLogisticsParams, "params"), async (req, res) =>
    res.json({ success: true, data: await readParcel(dbFor(req), String(req.params.id)) }));
  app.post(admin, auth, write, limiter(15, 60_000), validate(returnLogisticsParams, "params"), validate(issueRequest), async (req, res) => {
    const result = await issueParcel(dbFor(req), String(req.params.id), req.principal!.sub);
    return res.status(result.replayed ? 200 : 201).json({ success: true, data: result.parcel });
  });
  app.patch(admin, auth, write, limiter(30, 60_000), validate(returnLogisticsParams, "params"), validate(scanRequest), async (req, res) =>
    res.json({ success: true, data: await recordScan(dbFor(req), String(req.params.id), req.principal!.sub, req.body) }));
  app.get(`${admin}/label`, auth, allow, limiter(30, 60_000), validate(returnLogisticsParams, "params"), label(false));
  app.get(account, auth, customer, limiter(60, 60_000), validate(returnLogisticsParams, "params"), async (req, res) =>
    res.set("Cache-Control", "private, no-store").json({ success: true, data: await readParcel(dbFor(req), String(req.params.id), req.principal!.sub) }));
  app.get(`${account}/label`, auth, customer, limiter(30, 60_000), validate(returnLogisticsParams, "params"), label(true));
}
