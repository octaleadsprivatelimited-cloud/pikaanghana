import { Prisma, type PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import type express from "express";
import { z } from "zod";
import { AppError } from "./errors.js";
import { authorize } from "./security.js";
import { validate } from "./validate.js";
import { convertProductImage, productImageUpload } from "./image-upload.js";
import type { MediaStorage } from "./media-storage.js";
import { blankStoreTheme, parseThemeHtml, type StoreTheme, type StoreThemeWorkspace, type ThemeMedia, type ThemeReview } from "./store-theme-contract.js";

const themeKey = "store-theme:v1";
const mediaPrefix = "store-theme-media:";
const adminThemePath = "/api/v1/admin/content/theme";
const clean = (max: number) => z.string().trim().max(max);
const internalHref = clean(350).refine(href =>
  href.startsWith("/") && !href.startsWith("//") && !/[\\\s\p{Cc}]/u.test(href),
  "Use an internal path beginning with a single slash.");
const imageHref = clean(600).refine(href => {
  if (!href) return true;
  if (/^\/(?:images|uploads)\/[\w./-]+$/.test(href) && !href.split("/").includes("..")) return true;
  try {
    const url = new URL(href);
    return (url.protocol === "https:" || url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
      && !url.username && !url.password && !url.search && !url.hash;
  } catch { return false; }
}, "Use an approved media URL.");
const videoHref = imageHref.refine(href => /\.(mp4|webm)$/i.test(href), "A video section needs a direct MP4 or WebM URL.");
const link = z.object({ label: clean(60).min(1), href: internalHref }).strict();
const group = z.object({ title: clean(60).min(1), links: z.array(link).min(1).max(10) }).strict();
const color = clean(7).regex(/^(?:#[a-f\d]{6})?$/i);
const section = z.object({
  id: z.string().regex(/^[a-z\d-]{1,60}$/i),
  kind: z.enum(["featured", "arrivals", "best-sellers", "trending", "collections", "offers", "brands", "testimonials", "reviews", "video", "rich-text", "html", "newsletter"]),
  heading: clean(130).min(1), body: clean(4000), media: imageHref, caption: clean(150),
  link: link.nullable(), selections: z.array(clean(120).min(1)).max(12).refine(items => new Set(items).size === items.length, "Remove duplicate selections."),
}).strict().superRefine((block, ctx) => {
  if (block.kind === "html" && !parseThemeHtml(block.body)) ctx.addIssue({ code: "custom", path: ["body"], message: "Use balanced section HTML tags without attributes." });
  if (block.kind === "video") {
    if (!videoHref.safeParse(block.media).success) ctx.addIssue({ code: "custom", path: ["media"], message: "Use a direct MP4 or WebM URL." });
    if (!block.body) ctx.addIssue({ code: "custom", path: ["body"], message: "Include a transcript or summary for the video." });
  }
  if (block.kind === "featured" && !block.selections.length) ctx.addIssue({ code: "custom", path: ["selections"], message: "Choose at least one product." });
  if (["testimonials", "rich-text", "html", "offers"].includes(block.kind) && !block.body) ctx.addIssue({ code: "custom", path: ["body"], message: "This section needs content." });
});
export const storeThemeSchema = z.object({
  header: z.array(link.extend({ groups: z.array(group).max(4) })).max(6),
  footer: z.array(group).max(4),
  slides: z.array(z.object({
    image: imageHref.refine(Boolean, "Choose a slide image."), mobileImage: imageHref, alt: clean(150).min(1),
    eyebrow: clean(80), heading: clean(120).min(1), body: clean(400), link: link.nullable(),
  }).strict()).max(6),
  sections: z.array(section).max(20).refine(items => new Set(items.map(item => item.id)).size === items.length, "Section identifiers must be distinct."),
  replaceDefaultHome: z.boolean(),
  design: z.object({
    headings: z.enum(["default", "serif", "sans"]), body: z.enum(["default", "sans", "system"]),
    buttons: z.enum(["default", "square", "round"]), density: z.enum(["default", "compact", "spacious"]),
    product: z.enum(["default", "stacked"]), collections: z.enum(["default", "list"]),
    cart: z.enum(["default", "stacked"]), search: z.enum(["default", "compact"]),
    accent: color, background: color,
  }).strict(),
}).strict();
const revision = z.number().int().nonnegative();
const writeSchema = z.object({ revision, theme: storeThemeSchema }).strict();
const publicationSchema = z.object({ revision, action: z.enum(["publish", "reset"]) }).strict();
const blankWorkspace: StoreThemeWorkspace = { revision: 0, draft: blankStoreTheme, published: null, publishedAt: null };
const themeConflict = () => new AppError(409, "THEME_CHANGED", "This theme changed. Reload it before saving additional edits.");

export class StoreThemeRepository {
  private memory = blankWorkspace;
  private readonly media = new Map<string, ThemeMedia>();
  constructor(private readonly db?: PrismaClient, private readonly settingKey = themeKey) {}

  async read(): Promise<StoreThemeWorkspace> {
    if (!this.db) return this.memory;
    const row = await this.db.setting.findUnique({ where: { key: this.settingKey }, select: { value: true } });
    return row ? row.value as unknown as StoreThemeWorkspace : blankWorkspace;
  }

  async update(expected: number, actor: string, action: "draft" | "publish" | "reset", theme?: StoreTheme): Promise<StoreThemeWorkspace> {
    const change = (previous: StoreThemeWorkspace): StoreThemeWorkspace => {
      if (previous.revision !== expected) throw themeConflict();
      const next = { ...previous, revision: previous.revision + 1 };
      if (action === "draft" && theme) next.draft = theme;
      if (action === "publish") {
        next.published = previous.draft;
        next.publishedAt = new Date().toISOString();
      }
      if (action === "reset") { next.published = null; next.publishedAt = null; }
      return next;
    };
    if (!this.db) { this.memory = change(this.memory); return this.memory; }
    return this.db.$transaction(async tx => {
      await tx.$executeRaw`INSERT IGNORE INTO \`Setting\` (\`key\`, value, encrypted, updatedAt)
        VALUES (${this.settingKey}, ${JSON.stringify(blankWorkspace)}, false, NOW(3))`;
      await tx.$queryRaw`SELECT \`key\` FROM \`Setting\` WHERE \`key\` = ${this.settingKey} FOR UPDATE`;
      const previous = await tx.setting.findUniqueOrThrow({ where: { key: this.settingKey }, select: { value: true } });
      const next = change(previous.value as unknown as StoreThemeWorkspace);
      await tx.setting.update({ where: { key: this.settingKey }, data: { value: next as unknown as Prisma.InputJsonValue } });
      await tx.auditLog.create({ data: {
        action: `store_theme.${action}`, resource: "store_theme", resourceId: this.settingKey, userId: actor,
        before: { revision: expected }, after: { revision: next.revision },
      } });
      return next;
    });
  }

  async listMedia(page: number) {
    const take = 30;
    if (!this.db) {
      const all = [...this.media.values()].reverse();
      return { items: all.slice((page - 1) * take, page * take), page, pages: Math.max(1, Math.ceil(all.length / take)) };
    }
    const where = { key: { startsWith: mediaPrefix } };
    const [rows, count] = await this.db.$transaction([
      this.db.setting.findMany({ where, orderBy: [{ updatedAt: "desc" }, { key: "asc" }], select: { value: true }, take, skip: (page - 1) * take }),
      this.db.setting.count({ where }),
    ]);
    return { items: rows.map(row => row.value as unknown as ThemeMedia), page, pages: Math.max(1, Math.ceil(count / take)) };
  }

  async addMedia(item: Omit<ThemeMedia, "id">, actor: string) {
    const asset = { ...item, id: randomUUID() };
    if (!this.db) this.media.set(asset.id, asset);
    else await this.db.$transaction([
      this.db.setting.create({ data: { key: mediaPrefix + asset.id, value: asset } }),
      this.db.auditLog.create({ data: { action: "store_theme.media.uploaded", resource: "store_theme_media", resourceId: asset.id, userId: actor } }),
    ]);
    return asset;
  }
}

export async function readThemeReviews(db: PrismaClient, publicProductIds: string[]): Promise<ThemeReview[]> {
  if (!publicProductIds.length) return [];
  const rows = await db.review.findMany({
    where: { productId: { in: publicProductIds }, status: "APPROVED", rating: { gte: 1, lte: 5 } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 8,
    select: { id: true, rating: true, title: true, body: true, product: { select: { id: true, slug: true, name: true } } },
  });
  return rows.map(({ id, rating, title, body, product }) => ({
    id, rating, title: title?.slice(0, 130) || null, body: body.slice(0, 600), productId: product.id, productSlug: product.slug, productName: product.name,
  }));
}

export function registerStoreTheme(app: express.Express, { auth, ok, db, mediaStorage, readVisibleProducts, approvePublication }: {
  auth: express.RequestHandler;
  ok: (res: express.Response, value: unknown, message?: string, status?: number) => express.Response;
  db?: PrismaClient;
  mediaStorage: MediaStorage;
  readVisibleProducts?: () => Promise<Array<{ id: string; slug: string }>>;
  approvePublication?: express.RequestHandler;
}) {
  const repository = new StoreThemeRepository(db);
  const readStoreTheme = async () => (await repository.read()).published;
  app.get("/api/v1/storefront/theme", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    return ok(res, await readStoreTheme());
  });
  app.get("/api/v1/storefront/theme/reviews", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    if (!db || !readVisibleProducts || !(await readStoreTheme())?.sections.some(block => block.kind === "reviews")) return ok(res, []);
    const ids = (await readVisibleProducts()).map(product => product.id);
    return ok(res, await readThemeReviews(db, ids));
  });
  const read = authorize("content:read");
  const edit = authorize("content:read", "content:update");
  app.get(adminThemePath, auth, read, async (_req, res) => ok(res, await repository.read()));
  app.put(adminThemePath, auth, edit, validate(writeSchema), async (req, res) => {
    const { revision: expected, theme } = req.body as z.infer<typeof writeSchema>;
    return ok(res, await repository.update(expected, req.principal!.sub, "draft", theme), "Theme draft saved");
  });
  app.patch(`${adminThemePath}/publication`, auth, authorize("content:read", "content:publish"), validate(publicationSchema), ...(approvePublication ? [approvePublication] : []), async (req, res) => {
    const { revision: expected, action } = req.body as z.infer<typeof publicationSchema>;
    return ok(res, await repository.update(expected, req.principal!.sub, action), action === "publish" ? "Theme published" : "Base theme restored");
  });
  app.get(`${adminThemePath}/media`, auth, read, validate(z.object({ page: z.coerce.number().int().min(1).max(1000).default(1) }), "query"), async (req, res) =>
    ok(res, await repository.listMedia(Number(req.query.page))));
  app.post(`${adminThemePath}/media`, auth, edit, productImageUpload, async (req, res) => {
    if (!req.file) throw new AppError(400, "IMAGE_REQUIRED", "Choose an image to upload");
    const alt = clean(150).min(1).safeParse(req.body.alt);
    if (!alt.success) throw new AppError(400, "IMAGE_ALT_REQUIRED", "Enter alternative text of up to 150 characters");
    const { url, thumbnailUrl, width, height, bytes } = await convertProductImage(req.file.buffer, mediaStorage);
    return ok(res, await repository.addMedia({ url, thumbnailUrl, width, height, bytes, alt: alt.data }, req.principal!.sub), "Image saved", 201);
  });
  return { readStoreTheme };
}
