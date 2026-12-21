import type express from "express";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { authorize } from "./security.js";
import { validate } from "./validate.js";
import { ContentPages, liveVersion, pageContentSchema, pageSlugSchema } from "./content-pages.js";
import { blogListingQuery, contentHistoryQuery, restoreContentVersion } from "./content-layout-schema.js";
import { localCampaignsAllowed } from "./local-campaigns.js";

type ResponseWriter = (res: express.Response, data: unknown, message?: string, status?: number) => express.Response;
type Options = {
  db?: PrismaClient; environment: string; databaseUrl: string; pages: ContentPages;
  auth: express.RequestHandler; limit: (limit: number, duration: number) => express.RequestHandler; ok: ResponseWriter;
};
const unavailable = () => new AppError(404, "LOCAL_CONTENT_UNAVAILABLE", "Content is unavailable.");
const unpublished = () => new AppError(404, "ARTICLE_NOT_FOUND", "This journal article is unavailable.");
const omittedOwnership = { id: true, body: true, createdAt: true } as const;
const slugParams = z.object({ slug: pageSlugSchema });
const blogComment = z.object({ body: z.string().trim().min(3).max(1000).refine(value => !/[\x00-\x08\x0b-\x1f\x7f]/.test(value), "Remove control characters.") }).strict();
const blogModeration = z.object({ revision: z.number().int().nonnegative(), action: z.enum(["APPROVED", "REJECTED"]) }).strict();
const moderationList = contentHistoryQuery.extend({ status: z.enum(["PENDING", "APPROVED", "REJECTED"]).default("PENDING") });

export async function listBlogPosts(db: PrismaClient, query: z.infer<typeof blogListingQuery>, now = new Date()) {
  const { page, category, tag } = query;
  // The active snapshot drives the projection, including category and tag
  // filters. A draft categorization cannot affect the public journal.
  const filter = (source: string) => {
    const column = source === "scheduled" ? Prisma.sql`scheduled` : Prisma.sql`published`;
    return Prisma.sql`JSON_CONTAINS_PATH(${column}, 'one', '$.blog') = 1
      ${category ? Prisma.sql`AND JSON_UNQUOTE(JSON_EXTRACT(${column}, '$.blog.category')) = ${category}` : Prisma.empty}
      ${tag ? Prisma.sql`AND JSON_CONTAINS(JSON_EXTRACT(${column}, '$.blog.tags'), JSON_QUOTE(${tag})) = 1` : Prisma.empty}`;
  };
  const take = 15;
  // Use the same projection type on MySQL and MariaDB. The latter represents
  // JSON columns as text and a raw computed column may lose its JSON metadata.
  const rows = await db.$queryRaw<{ slug: string; content: string; at: Date }[]>`
    SELECT slug, CAST(IF(scheduledAt <= ${now} AND scheduled IS NOT NULL, scheduled, published) AS CHAR CHARACTER SET utf8mb4) AS content,
       IF(scheduledAt <= ${now} AND scheduled IS NOT NULL, scheduledAt, publishedAt) AS at
    FROM StorePage WHERE deletedAt IS NULL AND
      ((scheduledAt <= ${now} AND scheduled IS NOT NULL AND ${filter("scheduled")})
        OR ((scheduledAt IS NULL OR scheduledAt > ${now} OR scheduled IS NULL) AND publishedAt IS NOT NULL AND ${filter("published")}))
    ORDER BY at DESC, slug ASC LIMIT ${take + 1} OFFSET ${(page - 1) * take}`;
  return { items: rows.slice(0, take).flatMap(row => {
    const content: unknown = JSON.parse(row.content);
    const data = pageContentSchema.safeParse(content);
    return data.success && data.data.blog ? [{ slug: row.slug, title: data.data.title, blog: data.data.blog, publishedAt: row.at.toISOString() }] : [];
  }), page, next: rows.length > take };
}

async function livePost(db: Prisma.TransactionClient, slug: string) {
  const row = await db.storePage.findFirst({ where: { slug, deletedAt: null },
    select: { id: true, published: true, publishedAt: true, scheduled: true, scheduledAt: true },
  });
  if (!row) throw unpublished();
  const publicPage = pageContentSchema.safeParse(liveVersion(row).content);
  if (!publicPage.success || !publicPage.data.blog) throw unpublished();
  return { id: row.id, blog: publicPage.data.blog };
}

export function registerLocalContentWorkspace(app: express.Express, opts: Options) {
  const { auth, limit, ok, pages } = opts;
  const dbFor = (req: express.Request) => {
    if (!opts.db || !localCampaignsAllowed(opts.environment, opts.databaseUrl, req.hostname)) throw unavailable();
    return opts.db;
  };
  app.get("/api/v1/storefront/journal", limit(45, 60_000), validate(blogListingQuery, "query"), async (req, res) =>
    ok(res, await listBlogPosts(dbFor(req), blogListingQuery.parse(req.query))));
  const commentsPath = "/api/v1/storefront/journal/:slug/comments";
  app.get(commentsPath, limit(40, 60_000), validate(slugParams, "params"), validate(contentHistoryQuery, "query"), async (req, res) => {
    const db = dbFor(req), post = await livePost(db, String(req.params.slug)), { page } = contentHistoryQuery.parse(req.query), take = 12;
    const rows = await db.storeBlogComment.findMany({ where: { pageId: post.id, status: "APPROVED" },
      select: omittedOwnership, orderBy: [{ createdAt: "asc" }, { id: "asc" }], skip: (page - 1) * take, take: take + 1,
    });
    return ok(res, { comments: rows.slice(0, take), page, next: rows.length > take, open: post.blog.allowComments });
  });
  app.post(commentsPath, auth, limit(8, 60_000), validate(slugParams, "params"), validate(blogComment), async (req, res) => {
    if (req.principal!.role !== "CUSTOMER") throw new AppError(403, "CUSTOMER_ACCOUNT_REQUIRED", "Sign in as a customer to comment.");
    const db = dbFor(req), userId = req.principal!.sub, body = String(req.body.body);
    const saved = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM User WHERE id = ${userId} FOR UPDATE`;
      const post = await livePost(tx, String(req.params.slug));
      if (!post.blog.allowComments) throw new AppError(409, "COMMENTS_CLOSED", "Comments are closed for this article.");
      const existing = await tx.storeBlogComment.findFirst({ where: { pageId: post.id, userId, status: "PENDING", body }, select: { id: true } });
      if (existing) return existing;
      if (await tx.storeBlogComment.count({ where: { userId, status: "PENDING" } }) >= 10) throw new AppError(429, "COMMENT_LIMIT", "Wait for moderation before leaving more comments.");
      return tx.storeBlogComment.create({ data: { pageId: post.id, userId, body }, select: { id: true } });
    }, { isolationLevel: "ReadCommitted" });
    return ok(res, saved, "Comment submitted for moderation.", 201);
  });
  const edit = authorize("content:read", "content:update");
  app.get("/api/v1/admin/content/pages/:slug/versions", auth, authorize("content:read"), limit(30, 60_000), validate(slugParams, "params"), validate(contentHistoryQuery, "query"), async (req, res) => {
    dbFor(req);
    return ok(res, await pages.versions(String(req.params.slug), Number(req.query.page)));
  });
  app.post("/api/v1/admin/content/pages/:slug/restore", auth, edit, limit(15, 60_000), validate(slugParams, "params"), validate(restoreContentVersion), async (req, res) => {
    dbFor(req);
    const { revision, sourceRevision, copy } = restoreContentVersion.parse(req.body);
    return ok(res, await pages.restore(String(req.params.slug), revision, sourceRevision, copy, req.principal!.sub), "Version copied to the draft.");
  });
  app.get("/api/v1/admin/content/comments", auth, authorize("content:read"), limit(25, 60_000), validate(moderationList, "query"), async (req, res) => {
    const { status, page } = moderationList.parse(req.query), take = 25;
    const rows = await dbFor(req).storeBlogComment.findMany({ where: { status, page: { deletedAt: null } }, orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      select: { ...omittedOwnership, status: true, revision: true, page: { select: { title: true, slug: true } } }, skip: (page - 1) * take, take: take + 1,
    });
    return ok(res, { items: rows.slice(0, take), page, next: rows.length > take });
  });
  app.patch("/api/v1/admin/content/comments/:id", auth, authorize("content:read", "content:publish"), limit(30, 60_000), validate(z.object({ id: z.uuid() }), "params"), validate(blogModeration), async (req, res) => {
    const db = dbFor(req), id = String(req.params.id), { revision, action } = blogModeration.parse(req.body);
    await db.$transaction(async tx => {
      const changed = await tx.storeBlogComment.updateMany({ where: { id, revision, page: { deletedAt: null } }, data: { status: action, revision: { increment: 1 } } });
      if (!changed.count) throw new AppError(409, "COMMENT_CHANGED", "Reload this comment before changing its status.");
      await tx.auditLog.create({ data: { userId: req.principal!.sub, action: "content.comment_moderated", resource: "store_blog_comment", resourceId: id, after: { status: action } } });
    });
    return ok(res, { saved: true });
  });
}
