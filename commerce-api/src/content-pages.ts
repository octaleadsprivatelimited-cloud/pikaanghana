import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient, type StorePage } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";

export const pageSlugSchema = z.string().trim().toLowerCase().max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and hyphens");
const pageContentSchema = z.object({
  title: z.string().trim().min(1).max(150),
  body: z.string().trim().min(1).max(20_000),
  seoTitle: z.string().trim().max(150).default(""),
  seoDescription: z.string().trim().max(300).default(""),
}).strict();
export const createPageSchema = pageContentSchema.extend({ slug: pageSlugSchema }).strict();
const revisionSchema = z.number().int().positive();
export const editPageSchema = pageContentSchema.extend({ revision: revisionSchema }).strict();
export const pagePublicationSchema = z.object({
  revision: revisionSchema,
  action: z.enum(["publish", "schedule", "unpublish", "cancel-schedule", "archive"]),
  scheduledAt: z.iso.datetime().optional(),
}).strict().refine(input => (input.action === "schedule") === Boolean(input.scheduledAt), "Choose a date for scheduled publication");
export const pageListQuerySchema = z.object({ page: z.coerce.number().int().min(1).max(10_000).default(1) }).strict();

type PageCopy = z.infer<typeof pageContentSchema>;
type PagePublication = z.infer<typeof pagePublicationSchema>;
const missing = () => new AppError(404, "PAGE_NOT_FOUND", "Page not found");
const changed = () => new AppError(409, "PAGE_CHANGED", "Another edit was saved. Reload the page before making changes.");
const pageSize = 25;

function liveVersion(record: Pick<StorePage, "published" | "publishedAt" | "scheduled" | "scheduledAt">, now = new Date()) {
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
    const pages = this.db ? await this.db.storePage.findMany({
      where: { deletedAt: null, OR: [{ publishedAt: { not: null } }, { scheduledAt: { lte: now } }] },
      select: { slug: true, publishedAt: true, scheduledAt: true }, orderBy: { slug: "asc" },
    }) : [...this.memory.values()].filter(page => !page.deletedAt).sort((a, b) => a.slug.localeCompare(b.slug));
    return pages.flatMap(page => {
      const at = page.scheduledAt && page.scheduledAt <= now ? page.scheduledAt : page.publishedAt;
      return at ? [{ path: `/pages/${page.slug}`, updated: at.toISOString() }] : [];
    });
  }

  async list(page: number) {
    const skip = (page - 1) * pageSize;
    const now = new Date();
    const select = { slug: true, title: true, updatedAt: true, publishedAt: true, scheduledAt: true } as const;
    const where = { deletedAt: null };
    const [records, total] = this.db ? await this.db.$transaction([
      this.db.storePage.findMany({ where, select, orderBy: [{ updatedAt: "desc" }, { id: "asc" }], skip, take: pageSize }),
      this.db.storePage.count({ where }),
    ]) : (() => {
      const rows = [...this.memory.values()].filter(item => !item.deletedAt).sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || a.id.localeCompare(b.id));
      return [rows.slice(skip, skip + pageSize), rows.length] as const;
    })();
    return { items: records.map(({ slug, title, updatedAt, publishedAt, scheduledAt }) => ({
      slug, title, updatedAt: updatedAt.toISOString(),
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
      await tx.auditLog.create({ data: { userId: actorId, action, resource: "store_page", resourceId: record.id, after: { slug, revision: revision + 1 } } });
      return tx.storePage.findUniqueOrThrow({ where: { slug } });
    });
    return adminPage(page, now);
  }
}
