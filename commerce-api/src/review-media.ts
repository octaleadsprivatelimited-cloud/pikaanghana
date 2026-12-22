import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import type express from "express";
import multer from "multer";
import sharp from "sharp";
import { z } from "zod";
import { storefrontProductWhere } from "./catalog-publication.js";
import { AppError } from "./errors.js";
import { localCampaignsAllowed } from "./local-campaigns.js";
import { authorize } from "./security.js";
import { validate } from "./validate.js";

export const maxReviewAttachments = 4;
export const reviewMediaFields = {
  select: { id: true, kind: true, caption: true },
  orderBy: [{ createdAt: "asc" }, { id: "asc" }],
} satisfies Prisma.Review$mediaArgs;

const maxMediaBytes = 8 * 1024 * 1024;
const photoTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const photoFormats = new Set(["jpeg", "png", "webp"]);
const videoBrand = new Set(["isom", "iso2", "iso4", "iso5", "iso6", "mp41", "mp42", "avc1", "M4V "]);
const supportedVideo = new Set(["avc1", "avc3", "hvc1", "hev1", "vp09", "av01"]);
const attachmentPath = "/api/v1/catalog/reviews/:reviewId/media";
const reviewParam = z.object({ reviewId: z.uuid() });
const mediaParam = reviewParam.extend({ mediaId: z.uuid() });
const captionBody = z.object({ caption: z.string().trim().min(3).max(160).refine(value => !/[\p{Cc}]/u.test(value), "Use a single line of text.") }).strict();

const unavailable = () => new AppError(404, "REVIEW_MEDIA_NOT_FOUND", "This review attachment is unavailable.");
const invalidMedia = () => new AppError(415, "REVIEW_MEDIA_INVALID", "Choose a JPEG, PNG, WebP photo or a playable MP4 video.");

type Box = { type: string; start: number; end: number };
function boxes(input: Buffer, start: number, end: number): Box[] {
  const result: Box[] = [];
  for (let at = start; at < end;) {
    if (at + 8 > end || result.length >= 2048) throw invalidMedia();
    const size32 = input.readUInt32BE(at);
    const type = input.toString("latin1", at + 4, at + 8);
    const header = size32 === 1 ? 16 : 8;
    if (at + header > end) throw invalidMedia();
    // Some camera exporters use a 64-bit length even for very short MP4 files.
    const size = size32 === 1 ? Number(input.readBigUInt64BE(at + 8)) : size32;
    if (size < header || size > end - at) throw invalidMedia();
    result.push({ type, start: at + header, end: at + size });
    at += size;
  }
  return result;
}

function videoTrack(input: Buffer, container: Box) {
  const child = (parent: Box | undefined, type: string) =>
    parent && boxes(input, parent.start, parent.end).find(box => box.type === type);
  const media = child(container, "mdia"), handler = child(media, "hdlr");
  if (!handler || handler.end - handler.start < 12 || input.toString("latin1", handler.start + 8, handler.start + 12) !== "vide") return false;
  const sampleTable = child(child(media, "minf"), "stbl"), descriptions = child(sampleTable, "stsd");
  if (!descriptions || descriptions.end - descriptions.start < 16) return false;
  const sampleEntries = boxes(input, descriptions.start + 8, descriptions.end);
  return input.readUInt32BE(descriptions.start + 4) === sampleEntries.length && sampleEntries.some(entry => supportedVideo.has(entry.type) && entry.end - entry.start >= 78);
}

export function isReviewVideo(input: Buffer) {
  const atoms = boxes(input, 0, input.length);
  const [file] = atoms, movie = atoms.find(box => box.type === "moov");
  if (!file || file.type !== "ftyp" || file.end - file.start < 8 || file.end - file.start > 256 || (file.end - file.start) % 4 !== 0 || !movie) return false;
  const brands: string[] = [input.toString("latin1", file.start, file.start + 4)];
  for (let at = file.start + 8; at < file.end; at += 4) brands.push(input.toString("latin1", at, at + 4));
  return brands.some(brand => videoBrand.has(brand)) && atoms.some(box => box.type === "mdat" && box.end > box.start) &&
    boxes(input, movie.start, movie.end).some(box => box.type === "trak" && videoTrack(input, box));
}

async function convert(file: Express.Multer.File) {
  if (file.mimetype === "video/mp4") {
    if (!isReviewVideo(file.buffer)) throw invalidMedia();
    return { kind: "VIDEO", mimeType: "video/mp4", content: file.buffer };
  }
  if (!photoTypes.has(file.mimetype)) throw invalidMedia();
  try {
    const image = sharp(file.buffer, { limitInputPixels: 20_000_000, failOn: "warning" });
    const metadata = await image.metadata();
    if (!metadata.format || !photoFormats.has(metadata.format) || (metadata.pages ?? 1) !== 1) throw invalidMedia();
    const content = await image.rotate().resize({ width: 1400, height: 1400, fit: "inside", withoutEnlargement: true }).webp({ quality: 79 }).toBuffer();
    return { kind: "PHOTO", mimeType: "image/webp", content };
  } catch { throw invalidMedia(); }
}

const parse = multer({ storage: multer.memoryStorage(), limits: { fileSize: maxMediaBytes, files: 1, fields: 1, fieldSize: 800, parts: 3 } }).single("file");
const parseAttachment: express.RequestHandler = (req, res, next) => {
  if (!req.is("multipart/form-data")) return next(invalidMedia());
  parse(req, res, error => {
    if (error instanceof multer.MulterError)
      return next(error.code === "LIMIT_FILE_SIZE" ? new AppError(413, "REVIEW_MEDIA_TOO_LARGE", "Attachments must be 8 MB or smaller.") : new AppError(400, "REVIEW_MEDIA_FORM_INVALID", "Choose one file and enter a short description."));
    if (error) return next(new AppError(400, "REVIEW_MEDIA_FORM_INVALID", "The attachment upload was incomplete."));
    return next();
  });
};

const ownership = (userId: string) => ({ userId, verified: true });
const productVisibility = () => ({ product: storefrontProductWhere() });
async function lockOwnReview(tx: Prisma.TransactionClient, id: string, userId: string) {
  await tx.$queryRaw`SELECT id FROM \`Review\` WHERE id = ${id} FOR UPDATE`;
  if (!await tx.review.findFirst({ where: { id, ...ownership(userId), ...productVisibility() }, select: { id: true } })) throw unavailable();
}

type Options = {
  db?: PrismaClient; environment: string; databaseUrl: string;
  auth: express.RequestHandler; customerAccess: express.RequestHandler;
  limit: (limit: number, duration: number, key?: (req: express.Request) => string | undefined) => express.RequestHandler;
  ok: (res: express.Response, data: unknown, message?: string, status?: number) => express.Response;
};

export function registerReviewMedia(app: express.Express, { db, environment, databaseUrl, auth, customerAccess, limit, ok }: Options) {
  const customerRate = (req: express.Request) => req.principal?.sub;
  const dbFor = (req: express.Request) => {
    if (!db || !localCampaignsAllowed(environment, databaseUrl, req.hostname)) throw unavailable();
    return db;
  };
  const available: express.RequestHandler = (req, _res, next) => { dbFor(req); next(); };
  const send = async (req: express.Request, res: express.Response, review: Prisma.ReviewWhereInput) => {
    const row = await dbFor(req).reviewMedia.findFirst({
      where: { id: String(req.params.mediaId), reviewId: String(req.params.reviewId), review },
      select: { mimeType: true, content: true },
    });
    if (!row) throw unavailable();
    res.set("Cache-Control", "private, no-store");
    res.set("Cross-Origin-Resource-Policy", "cross-origin");
    res.set("X-Content-Type-Options", "nosniff");
    res.set("Content-Security-Policy", "default-src 'none'; sandbox");
    const content = Buffer.from(row.content);
    res.type(row.mimeType);
    if (row.mimeType === "video/mp4") {
      res.set("Accept-Ranges", "bytes");
      const range = req.range(content.length);
      if (range === -1) return res.status(416).set("Content-Range", `bytes */${content.length}`).end();
      if (range && range !== -2 && range.type === "bytes" && range.length === 1) {
        const { start, end } = range[0]!;
        return res.status(206).set("Content-Range", `bytes ${start}-${end}/${content.length}`).send(content.subarray(start, end + 1));
      }
    }
    return res.send(content);
  };
  // Keep pending files private even if a visitor knows the review and attachment IDs.
  app.get(`${attachmentPath}/:mediaId`, available, limit(120, 60_000), validate(mediaParam, "params"), (req, res) =>
    send(req, res, { status: "APPROVED", ...productVisibility() }));
  app.get(`${attachmentPath}/:mediaId/mine`, available, auth, customerAccess, limit(60, 60_000, customerRate), validate(mediaParam, "params"), (req, res) =>
    send(req, res, { ...ownership(req.principal!.sub), ...productVisibility() }));
  app.get("/api/v1/admin/reviews/:reviewId/media/:mediaId", available, auth, authorize("products:read", "content:read"), limit(100, 60_000, customerRate), validate(mediaParam, "params"), (req, res) =>
    send(req, res, {}));
  app.post(attachmentPath, available, auth, customerAccess, limit(12, 60_000, customerRate), validate(reviewParam, "params"), parseAttachment, async (req, res) => {
    const id = String(req.params.reviewId), userId = req.principal!.sub;
    const caption = captionBody.safeParse(req.body);
    if (!caption.success) throw new AppError(400, "REVIEW_MEDIA_CAPTION_REQUIRED", "Enter a description from 3 to 160 characters.");
    if (!req.file) throw invalidMedia();
    const database = dbFor(req);
    if (!await database.review.findFirst({ where: { id, ...ownership(userId), ...productVisibility() }, select: { id: true } })) throw unavailable();
    const data = await convert(req.file);
    const digest = createHash("sha256").update(data.content).digest("hex");
    const saved = await database.$transaction(async tx => {
      await lockOwnReview(tx, id, userId);
      const select = reviewMediaFields.select;
      const existing = await tx.reviewMedia.findUnique({ where: { reviewId_digest: { reviewId: id, digest } }, select });
      if (existing) return existing;
      if (await tx.reviewMedia.count({ where: { reviewId: id } }) >= maxReviewAttachments)
        throw new AppError(409, "REVIEW_MEDIA_LIMIT", "A review can have up to four attachments.");
      const item = await tx.reviewMedia.create({ data: { reviewId: id, digest, caption: caption.data.caption, ...data, content: new Uint8Array(data.content) }, select });
      await tx.review.update({ where: { id }, data: { status: "PENDING", merchantReply: null } });
      return item;
    }, { isolationLevel: "ReadCommitted" });
    return ok(res, saved, "Attachment submitted for moderation.", 201);
  });
  app.delete(`${attachmentPath}/:mediaId`, available, auth, customerAccess, limit(12, 60_000, customerRate), validate(mediaParam, "params"), async (req, res) => {
    const id = String(req.params.reviewId), userId = req.principal!.sub;
    await dbFor(req).$transaction(async tx => {
      await lockOwnReview(tx, id, userId);
      await tx.reviewMedia.deleteMany({ where: { id: String(req.params.mediaId), reviewId: id } });
    });
    return ok(res, { deleted: true });
  });
}
