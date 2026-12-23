import { createHash, randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import type express from "express";
import { z } from "zod";
import { AppError } from "./errors.js";
import { publicHeroSlidesPath, publicStyleImagesPath, styleSlots, type StyleImage } from "./hero-slide-contract.js";
import { normalizeHeroImage, productImageUpload } from "./image-upload.js";
import { authorize } from "./security.js";
import { validate } from "./validate.js";

const adminPath = "/api/v1/admin/hero-slides";
const maxSlides = 6;
const slideParams = z.object({ id: z.uuid().transform(id => id.toLowerCase()) });
const editSlide = z.object({
  alt: z.string().trim().min(1).max(150).refine(value => !/\p{Cc}/u.test(value), "Enter an image description without line breaks."),
}).strict();
const reorderSlides = z.object({
  ids: z.array(slideParams.shape.id).max(maxSlides).refine(ids => new Set(ids).size === ids.length),
}).strict();

export type HeroSlideSummary = { id: string; imageUrl: string; alt: string };
export type StorefrontHeroSlides = { slides: HeroSlideSummary[] };
const notFound = () => new AppError(404, "HERO_SLIDE_NOT_FOUND", "Hero slide not found.");
const staleOrder = () => new AppError(409, "HERO_SLIDES_CHANGED", "Hero slides changed. Refresh the list before reordering.");
const metadata = { id: true, alt: true, position: true } satisfies Prisma.HeroSlideSelect;
export const heroSlidesLockKey = (hostname: string) => `hero-slides-lock:${createHash("sha256").update(hostname).digest("hex")}`;

async function readSlides(db: Pick<Prisma.TransactionClient, "heroSlide"> | undefined, hostname: string): Promise<StorefrontHeroSlides> {
  const rows = await db?.heroSlide.findMany({ where: { hostname }, orderBy: { position: "asc" }, select: metadata });
  return { slides: (rows ?? []).map(({ id, alt }) => ({ id, alt, imageUrl: `${publicHeroSlidesPath}/${id}/image` })) };
}

// Use a non-DNS gallery key so slider reordering never affects fixed collection slots.
export const styleGalleryKey = (hostname: string) => `styles:${createHash("sha256").update(hostname).digest("hex")}`;
const stylePath = "/api/v1/admin/style-images";
const styleParams = z.object({ slot: z.enum(styleSlots) });
const styleBody = editSlide.extend({ previousId: slideParams.shape.id.optional() });
const staleStyle = () => new AppError(409, "STYLE_IMAGE_CHANGED", "This image changed. Refresh before editing it again.");

async function readStyles(db: Pick<Prisma.TransactionClient, "heroSlide"> | undefined, hostname: string): Promise<{ images: StyleImage[] }> {
  const rows = await db?.heroSlide.findMany({ where: { hostname: styleGalleryKey(hostname) }, orderBy: { position: "asc" }, select: metadata });
  return { images: (rows ?? []).map(({ id, alt, position }) => ({
    id, alt, slot: styleSlots[position]!, imageUrl: `${publicStyleImagesPath}/${id}/image`,
  })) };
}

type Context = {
  db?: PrismaClient;
  auth: express.RequestHandler;
  requestHostname: (req: express.Request) => string;
  canonicalHostname: (requestHostname: string) => Promise<string>;
  uploadLimit: express.RequestHandler;
  editLimit: express.RequestHandler;
  imageLimit: express.RequestHandler;
  ok: (res: express.Response, value: unknown, message?: string, status?: number) => express.Response;
};

export function registerHeroSlides(app: express.Express, { db, auth, requestHostname, canonicalHostname, uploadLimit, editLimit, imageLimit, ok }: Context) {
  const readHeroSlides = async (hostname = "localhost") => readSlides(db, await canonicalHostname(hostname));
  const hostnameFor = (req: express.Request) => canonicalHostname(requestHostname(req));
  const noStore: express.RequestHandler = (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  };
  const needsDatabase: express.RequestHandler = (_req, _res, next) => next(db ? undefined :
    new AppError(503, "DATABASE_REQUIRED", "Hero slide editing requires the store database."));
  const writeGallery = async <T>(req: express.Request, resource: string, action: string, read: (tx: Prisma.TransactionClient, hostname: string) => Promise<T>, change: (tx: Prisma.TransactionClient, hostname: string) => Promise<boolean>) => {
    const hostname = await hostnameFor(req);
    return db!.$transaction(async tx => {
      // All writers lock the hostname's settings row, including the first slide in an empty gallery.
      const key = heroSlidesLockKey(hostname);
      await tx.$executeRaw`INSERT INTO \`Setting\` (\`key\`, \`value\`, \`encrypted\`, \`updatedAt\`)
        VALUES (${key}, '{}', false, NOW(3)) ON DUPLICATE KEY UPDATE \`key\` = \`key\``;
      if (await change(tx, hostname)) {
        // Keep an operational event without retaining a slide id, image, alt text or image URL.
        await tx.auditLog.create({ data: { userId: req.principal!.sub, action, resource } });
      }
      return read(tx, hostname);
    }, { isolationLevel: "ReadCommitted" });
  };

  const update = (req: express.Request, action: string, change: (tx: Prisma.TransactionClient, hostname: string) => Promise<boolean>) =>
    writeGallery(req, "hero_slider", action, readSlides, change);

  const readStyleImages = async (hostname = "localhost") => readStyles(db, await canonicalHostname(hostname));
  app.get(publicStyleImagesPath, noStore, async (req, res) => ok(res, await readStyleImages(requestHostname(req))));
  app.get(stylePath, noStore, auth, authorize("settings:read"), async (req, res) => ok(res, await readStyleImages(requestHostname(req))));
  app.post(`${stylePath}/:slot`, noStore, auth, authorize("settings:update"), uploadLimit, needsDatabase,
    validate(styleParams, "params"), productImageUpload, validate(styleBody), async (req, res) => {
      if (!req.file) throw new AppError(400, "IMAGE_REQUIRED", "Choose a collection image.");
      const position = styleSlots.indexOf(req.params.slot as StyleImage["slot"]);
      const { previousId, alt } = req.body as z.infer<typeof styleBody>;
      const image = await normalizeHeroImage(req.file.buffer);
      return ok(res, await writeGallery(req, "style_gallery", "style_gallery.updated", readStyles, async (tx, domain) => {
        const hostname = styleGalleryKey(domain);
        const current = await tx.heroSlide.findUnique({ where: { hostname_position: { hostname, position } }, select: { id: true } });
        if (current?.id !== previousId) throw staleStyle();
        // Memory-only uploads. Rotation replaces the only copy and invalidates the old URL at commit.
        const data = { id: randomUUID(), alt, image };
        if (current) await tx.heroSlide.update({ where: { id: current.id }, data, select: metadata });
        else await tx.heroSlide.create({ data: { ...data, hostname, position }, select: metadata });
        return true;
      }));
    });
  app.delete(`${stylePath}/:slot/:id`, noStore, auth, authorize("settings:update"), editLimit, needsDatabase,
    validate(styleParams.extend(slideParams.shape), "params"), async (req, res) => {
      const position = styleSlots.indexOf(req.params.slot as StyleImage["slot"]);
      return ok(res, await writeGallery(req, "style_gallery", "style_gallery.deleted", readStyles, async (tx, domain) => {
        const removed = await tx.heroSlide.deleteMany({ where: { hostname: styleGalleryKey(domain), position, id: String(req.params.id) } });
        if (!removed.count) throw staleStyle();
        return true;
      }));
    });

  app.get(publicHeroSlidesPath, noStore, async (req, res) => ok(res, await readHeroSlides(requestHostname(req))));
  for (const path of [publicHeroSlidesPath, publicStyleImagesPath]) app.get(`${path}/:id/image`, noStore, imageLimit, validate(slideParams, "params"), async (req, res) => {
    const domain = await hostnameFor(req);
    const image = await db?.heroSlide.findFirst({ where: { id: String(req.params.id), hostname: path === publicStyleImagesPath ? styleGalleryKey(domain) : domain }, select: { image: true } });
    if (!image) throw notFound();
    // Write directly to avoid an ETag or a 304 for a URL intended for permanent removal.
    res.type("image/webp").set({ "Content-Length": String(image.image.byteLength), "X-Content-Type-Options": "nosniff" }).end(image.image);
  });
  app.get(adminPath, noStore, auth, authorize("settings:read"), async (req, res) => ok(res, await readHeroSlides(requestHostname(req))));
  app.post(adminPath, noStore, auth, authorize("settings:update"), uploadLimit, needsDatabase, productImageUpload, validate(editSlide), async (req, res) => {
    if (!req.file) throw new AppError(400, "IMAGE_REQUIRED", "Choose an image to add to the hero slider.");
    const image = await normalizeHeroImage(req.file.buffer);
    const { alt } = req.body as z.infer<typeof editSlide>;
    return ok(res, await update(req, "hero_slider.added", async (tx, hostname) => {
      const position = await tx.heroSlide.count({ where: { hostname } });
      if (position >= maxSlides) throw new AppError(409, "HERO_SLIDE_LIMIT", "The hero slider can hold up to six slides.");
      await tx.heroSlide.create({ data: { id: randomUUID(), hostname, position, alt, image } });
      return true;
    }), "Hero slide added", 201);
  });
  app.post(`${adminPath}/:id/image`, noStore, auth, authorize("settings:update"), uploadLimit, needsDatabase, validate(slideParams, "params"), productImageUpload, validate(editSlide), async (req, res) => {
    if (!req.file) throw new AppError(400, "IMAGE_REQUIRED", "Choose a replacement image for the hero slide.");
    const id = String(req.params.id), { alt } = req.body as z.infer<typeof editSlide>;
    const image = await normalizeHeroImage(req.file.buffer);
    return ok(res, await update(req, "hero_slider.image_replaced", async (tx, hostname) => {
      // Give the replacement a new URL, so requests for the removed bytes immediately fail.
      const replaced = await tx.heroSlide.updateMany({ where: { id, hostname }, data: { id: randomUUID(), image, alt } });
      if (!replaced.count) throw notFound();
      return true;
    }), "Hero image replaced");
  });
  app.patch(adminPath, noStore, auth, authorize("settings:update"), editLimit, needsDatabase, validate(reorderSlides), async (req, res) => {
    const { ids } = req.body as z.infer<typeof reorderSlides>;
    return ok(res, await update(req, "hero_slider.reordered", async (tx, hostname) => {
      const rows = await tx.heroSlide.findMany({ where: { hostname }, orderBy: { position: "asc" }, select: { id: true } });
      if (rows.length !== ids.length || !rows.every(row => ids.includes(row.id))) throw staleOrder();
      if (rows.every(({ id }, index) => id === ids[index])) return false;
      // Temporarily move the positions out of the way to preserve the unique index.
      await tx.heroSlide.updateMany({ where: { hostname }, data: { position: { increment: maxSlides } } });
      for (const [position, id] of ids.entries())
        await tx.heroSlide.update({ where: { id }, data: { position }, select: { id: true } });
      return true;
    }));
  });
  app.patch(`${adminPath}/:id`, noStore, auth, authorize("settings:update"), editLimit, needsDatabase, validate(slideParams, "params"), validate(editSlide), async (req, res) => {
    const id = String(req.params.id), { alt } = req.body as z.infer<typeof editSlide>;
    return ok(res, await update(req, "hero_slider.edited", async (tx, hostname) => {
      const updated = await tx.heroSlide.updateMany({ where: { id, hostname }, data: { alt } });
      if (!updated.count) throw notFound();
      return true;
    }));
  });
  app.delete(`${adminPath}/:id`, noStore, auth, authorize("settings:update"), editLimit, needsDatabase, validate(slideParams, "params"), async (req, res) => {
    const id = String(req.params.id);
    return ok(res, await update(req, "hero_slider.deleted", async (tx, hostname) => {
      const slide = await tx.heroSlide.findFirst({ where: { id, hostname }, select: { position: true } });
      if (!slide) return false;
      await tx.heroSlide.delete({ where: { id }, select: { id: true } });
      const remaining = await tx.heroSlide.findMany({ where: { hostname, position: { gt: slide.position } }, orderBy: { position: "asc" }, select: metadata });
      for (const row of remaining)
        await tx.heroSlide.update({ where: { id: row.id }, data: { position: row.position - 1 }, select: { id: true } });
      return true;
    }));
  });
  return { readHeroSlides, readStyleImages };
}
