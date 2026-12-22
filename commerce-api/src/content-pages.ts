import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient, type StorePage } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { blogFields, blocks } from "./content-layout-schema.js";

export const pageSlugSchema = z.string().trim().toLowerCase().max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and hyphens");
export const pageContentSchema = z.object({
  title: z.string().trim().min(1).max(150),
  body: z.string().trim().min(1).max(20_000),
  seoTitle: z.string().trim().max(150).default(""),
  seoDescription: z.string().trim().max(300).default(""),
  blocks: blocks.optional(),
  blog: blogFields.optional(),
  landing: z.object({
    description: z.string().trim().min(1).max(300),
    productIds: z.array(z.uuid()).max(50).refine(ids => new Set(ids).size === ids.length, "Select each product once.").optional(),
    suggested: z.boolean().optional(),
    showSaleTag: z.boolean().optional(),
    saleOnly: z.boolean().optional(),
  }).strict().optional(),
}).strict();
const singlePageType = (page: z.infer<typeof pageContentSchema>) => !(page.landing && page.blog);
export const createPageSchema = pageContentSchema.extend({ slug: pageSlugSchema }).strict().refine(singlePageType, "Landing pages cannot be journal articles");
const revisionSchema = z.number().int().positive();
export const editPageSchema = pageContentSchema.extend({ revision: revisionSchema }).strict().refine(singlePageType, "Landing pages cannot be journal articles");
export const pagePublicationSchema = z.object({
  revision: revisionSchema,
  action: z.enum(["publish", "schedule", "unpublish", "cancel-schedule", "archive"]),
  scheduledAt: z.iso.datetime().optional(),
}).strict().refine(input => (input.action === "schedule") === Boolean(input.scheduledAt), "Choose a date for scheduled publication");
export const pageListQuerySchema = z.object({ kind: z.literal("landing").optional(), page: z.coerce.number().int().min(1).max(Math.floor(Number.MAX_SAFE_INTEGER / 25)).default(1) }).strict();

type PageCopy = z.infer<typeof pageContentSchema>;
type PagePublication = z.infer<typeof pagePublicationSchema>;
const missing = () => new AppError(404, "PAGE_NOT_FOUND", "Page not found");
const changed = () => new AppError(409, "PAGE_CHANGED", "Another edit was saved. Reload the page before making changes.");
const pageSize = 25;

export function liveVersion(record: Pick<StorePage, "published" | "publishedAt" | "scheduled" | "scheduledAt">, now = new Date()) {
  if (record.scheduledAt && record.scheduledAt <= now && record.scheduled) return { content: record.scheduled, at: record.scheduledAt };
  return { content: record.published, at: record.publishedAt };
}

function adminPage(record: StorePage, now = new Date()) {
  const live = liveVersion(record, now);
  const scheduledAt = record.scheduledAt && record.scheduledAt > now ? record.scheduledAt.toISOString() : null;
  return {
    slug: record.slug,
    content: pageContentSchema.parse(record.draft),
    revision: record.revision,
    publishedAt: live.at?.toISOString() ?? null,
    scheduledAt,
    updatedAt: record.updatedAt.toISOString(),
  };
}

type PageChanges = Pick<StorePage, "title" | "draft" | "published" | "publishedAt" | "scheduled" | "scheduledAt" | "deletedAt">;
type Audit = (entry: { action: string; resource: string; resourceId: string; actorId: string; createdAt: string }) => void;

export class ContentPages {
  private readonly memory = new Map<string, StorePage>();

  constructor(private readonly db?: PrismaClient, private readonly audit?: Audit) {}

  async getPublic(slug: string) {
    const record = this.db
      ? await this.db.storePage.findFirst({ where: { slug, deletedAt: null }, select: { slug: true, published: true, publishedAt: true, scheduled: true, scheduledAt: true } })
      : this.memory.get(slug);
    if (!record || ("deletedAt" in record && record.deletedAt)) return null;
    const live = liveVersion(record);
    if (!live.at || !live.content) return null;
    return { slug: record.slug, ...pageContentSchema.parse(live.content), publishedAt: live.at.toISOString() };
  }

  async sitemapEntries() {
    const now = new Date();
    if (this.db) {
      // Project only the live page type, never full page bodies or private drafts.
      const rows = await this.db.$queryRaw<Array<{slug: string; at: Date; landing: number | bigint}>>`
        SELECT slug, IF(scheduledAt <= ${now} AND scheduled IS NOT NULL, scheduledAt, publishedAt) AS at,
          JSON_CONTAINS_PATH(IF(scheduledAt <= ${now} AND scheduled IS NOT NULL, scheduled, published), 'one', '$.landing') AS landing
        FROM StorePage WHERE deletedAt IS NULL AND (publishedAt IS NOT NULL OR scheduledAt <= ${now})
        ORDER BY slug`;
      return rows.filter(row => row.at).map(row => ({
        path: `/${Number(row.landing) ? "lp" : "pages"}/${row.slug}`, updated: row.at.toISOString(),
      }));
    }
    return [...this.memory.values()].filter(page => !page.deletedAt).sort((a,b) => a.slug.localeCompare(b.slug)).flatMap(page => {
      const live = liveVersion(page, now);
      if (!live.at || !live.content) return [];
      const prefix = pageContentSchema.parse(live.content).landing ? "lp" : "pages";
      return [{ path: `/${prefix}/${page.slug}`, updated: live.at.toISOString() }];
    });
  }

  async list(page: number, landingOnly = false) {
    const skip = (page - 1) * pageSize;
    const now = new Date();
    const select = { slug: true, draft: true, title: true, updatedAt: true, publishedAt: true, scheduledAt: true } as const;
    const where: Prisma.StorePageWhereInput = {
      deletedAt: null,
      ...(landingOnly && { draft: { path: "$.landing.description", not: Prisma.AnyNull } }),
    };
    const [records, total] = this.db ? await this.db.$transaction([
      this.db.storePage.findMany({ where, select, orderBy: [{ updatedAt: "desc" }, { id: "asc" }], skip, take: pageSize }),
      this.db.storePage.count({ where }),
    ]) : (() => {
      const rows = [...this.memory.values()].filter(item => !item.deletedAt && (!landingOnly || pageContentSchema.parse(item.draft).landing)).sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || a.id.localeCompare(b.id));
      return [rows.slice(skip, skip + pageSize), rows.length] as const;
    })();
    return { items: records.map(({ slug, draft, title, updatedAt, publishedAt, scheduledAt }) => ({
      slug, title, ...(draft && typeof draft === "object" && "landing" in draft && { landing: true }), updatedAt: updatedAt.toISOString(),
      publishedAt: (scheduledAt && scheduledAt <= now ? scheduledAt : publishedAt)?.toISOString() ?? null,
      scheduledAt: scheduledAt && scheduledAt > now ? scheduledAt.toISOString() : null,
    })), page, pageCount: Math.max(1, Math.ceil(total / pageSize)) };
  }

  async readAdmin(slug: string) {
    const page = this.db ? await this.db.storePage.findFirst({ where: { slug, deletedAt: null } }) : this.memory.get(slug);
    if (!page || page.deletedAt) throw missing();
    return adminPage(page);
  }

  async create({ slug, ...draft }: z.infer<typeof createPageSchema>, actorId: string) {
    const now = new Date();
    const newPage = { slug, title: draft.title, draft };
    try {
      if (this.db) return adminPage(await this.db.$transaction(async tx => {
        const page = await tx.storePage.create({ data: newPage });
        await savePageVersion(tx, page, "content.create");
        await tx.auditLog.create({ data: { userId: actorId, action: "content.create", resource: "store_page", resourceId: page.id, after: { slug, revision: page.revision } } });
        return page;
      }));
      if (this.memory.has(slug)) throw new AppError(409, "PAGE_SLUG_IN_USE", "This page address is already in use");
      const page = { ...newPage, id: randomUUID(), published: null, publishedAt: null, scheduled: null, scheduledAt: null, deletedAt: null, createdAt: now, updatedAt: now, revision: 1 };
      this.memory.set(slug, page);
      this.audit?.({ action: "content.create", resource: "store_page", resourceId: page.id, actorId, createdAt: now.toISOString() });
      return adminPage(page);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new AppError(409, "PAGE_SLUG_IN_USE", "This page address is already in use");
      throw error;
    }
  }

  edit(slug: string, { revision, ...draft }: PageCopy & { revision: number }, actorId: string) {
    return this.mutate(slug, revision, actorId, "content.edit", () => ({ title: draft.title, draft }));
  }

  async versions(slug: string, page: number) {
    if (!this.db) return { versions: [], page, totalPages: 1 };
    const record = await this.db.storePage.findFirst({ where: { slug, deletedAt: null }, select: { id: true } });
    if (!record) throw missing();
    const where = { pageId: record.id };
    const [rows, total] = await this.db.$transaction([
      this.db.storePageVersion.findMany({ where, orderBy: { revision: "desc" }, skip: (page - 1) * pageSize, take: pageSize }),
      this.db.storePageVersion.count({ where }),
    ]);
    return { versions: rows.map(row => ({ revision: row.revision, action: row.action, createdAt: row.createdAt, wasPublished: row.published !== null })), page, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  async restore(slug: string, revision: number, sourceRevision: number, copy: "draft" | "published", actor: string) {
    if (!this.db) throw missing();
    const source = await this.db.storePageVersion.findFirst({ where: { revision: sourceRevision, page: { slug, deletedAt: null } }, select: { draft: true, published: true } });
    const draft = source && (copy === "draft" ? source.draft : source.published);
    if (!draft) throw missing();
    const content = pageContentSchema.parse(draft);
    return this.mutate(slug, revision, actor, "content.restore_draft", () => ({ title: content.title, draft: content }));
  }

  publish(slug: string, { revision, action, scheduledAt }: PagePublication, actorId: string) {
    return this.mutate(slug, revision, actorId, `content.${action}`, (record, now) => {
      if (action === "publish") return { published: record.draft, publishedAt: now, scheduled: null, scheduledAt: null };
      if (action === "unpublish") return { published: null, publishedAt: null, scheduled: null, scheduledAt: null };
      if (action === "archive") return { published: null, publishedAt: null, scheduled: null, scheduledAt: null, deletedAt: now };
      const live = liveVersion(record, now);
      if (action === "cancel-schedule") return { published: live.content, publishedAt: live.at, scheduled: null, scheduledAt: null };
      const date = new Date(scheduledAt!);
      if (date <= now || date.getUTCFullYear() > 9999) throw new AppError(422, "PAGE_SCHEDULE_INVALID", "Choose a future publication date");
      return { published: live.content, publishedAt: live.at, scheduled: record.draft, scheduledAt: date };
    });
  }

  private async mutate(slug: string, revision: number, actorId: string, action: string, patch: (record: StorePage, now: Date) => Partial<PageChanges>) {
    const now = new Date();
    if (!this.db) {
      const record = this.memory.get(slug);
      if (!record || record.deletedAt) throw missing();
      if (record.revision !== revision) throw changed();
      const next = { ...record, ...patch(record, now), revision: revision + 1, updatedAt: now };
      this.memory.set(slug, next);
      this.audit?.({ action, resource: "store_page", resourceId: record.id, actorId, createdAt: now.toISOString() });
      return adminPage(next, now);
    }
    const page = await this.db.$transaction(async tx => {
      const record = await tx.storePage.findFirst({ where: { slug, deletedAt: null } });
      if (!record) throw missing();
      if (record.revision !== revision) throw changed();
      const { draft, published, scheduled, ...rest } = patch(record, now);
      const updated = await tx.storePage.updateMany({ where: { slug, revision, deletedAt: null }, data: {
        ...rest, revision: { increment: 1 },
        ...(draft === undefined ? {} : { draft: pageContentSchema.parse(draft) }),
        ...(published === undefined ? {} : { published: published === null ? Prisma.DbNull : pageContentSchema.parse(published) }),
        ...(scheduled === undefined ? {} : { scheduled: scheduled === null ? Prisma.DbNull : pageContentSchema.parse(scheduled) }),
      } });
      if (updated.count !== 1) throw changed();
      const next = await tx.storePage.findUniqueOrThrow({ where: { slug } });
      await savePageVersion(tx, record, "content.checkpoint");
      await savePageVersion(tx, next, action);
      await tx.auditLog.create({ data: { userId: actorId, action, resource: "store_page", resourceId: record.id, after: { slug, revision: revision + 1 } } });
      return next;
    });
    return adminPage(page, now);
  }
}

async function savePageVersion(tx: Prisma.TransactionClient, page: StorePage, action: string) {
  const { id: pageId, revision, draft } = page;
  const published = liveVersion(page, page.updatedAt).content;
  await tx.storePageVersion.upsert({ where: { pageId_revision: { pageId, revision } }, update: {},
    create: { pageId, revision, action, draft: pageContentSchema.parse(draft), published: published ? pageContentSchema.parse(published) : Prisma.DbNull },
  });
}
