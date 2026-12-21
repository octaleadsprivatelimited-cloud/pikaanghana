import { Prisma, type PrismaClient } from "@prisma/client";
import type express from "express";
import { z } from "zod";
import { storefrontProductWhere } from "./catalog-publication.js";
import { liveVersion } from "./content-pages.js";
import { AppError } from "./errors.js";
import { localCampaignsAllowed } from "./local-campaigns.js";
import { translationAdminPath, translationKinds, translationPublicPath, type TranslationEntry, type TranslationKind } from "./local-translation-contract.js";
import { authorize } from "./security.js";
import { validate } from "./validate.js";

const term = z.string().trim().max(60);
const kindSchema = z.enum(translationKinds);
const lang = z.enum(["hi", "te"]);
const version = z.number().int().nonnegative();
const copy = z.object({ title: z.string().trim().min(1).max(150), description: z.string().trim().min(1).max(20_000) }).strict();
const targetKey = z.string().max(100).regex(/^[a-zA-Z0-9_-]+$/);
const target = z.object({ kind: kindSchema, key: targetKey, language: lang });
const listing = z.object({ kind: kindSchema, q: term.default(""), page: z.coerce.number().int().min(1).max(500).default(1) }).strict();
const edit = z.object({ revision: version, copy }).strict();
const publication = z.object({ revision: version, action: z.enum(["publish", "unpublish"]) }).strict();
const restore = z.object({ revision: version, sourceRevision: version }).strict();
const keyFor = (input: z.infer<typeof target>) => `local-translation:${input.kind}:${input.language}:${input.key}`;
const blank: TranslationEntry = { revision: 0, draft: null, published: null, versions: [] };
const savedSchema = z.object({
  revision: version, draft: copy.nullable(), published: copy.nullable(),
  versions: z.array(z.object({ revision: version, kind: z.enum(["DRAFT", "PUBLISHED", "UNPUBLISHED", "RESTORED"]), copy: copy.nullable(), at: z.iso.datetime() })).max(30),
});
const unavailable = () => new AppError(404, "TRANSLATION_UNAVAILABLE", "This translation is unavailable.");
const stale = () => new AppError(409, "TRANSLATION_CHANGED", "Reload the translation before saving.");
const envelope = (res: express.Response, data: unknown) => res.json({ success: true, data });

type Reader = Pick<PrismaClient, "product" | "managedCollection" | "storePage">;
async function exists(db: Reader, kind: TranslationKind, key: string, published: boolean) {
  if (kind === "PRODUCT") return Boolean(await db.product.findFirst({
    where: { id: key, deletedAt: null, ...(published && storefrontProductWhere()) }, select: { id: true },
  }));
  if (kind === "COLLECTION") return Boolean(await db.managedCollection.findFirst({
    where: { slug: key, ...(published && { status: "ACTIVE", OR: [{ publishAt: null }, { publishAt: { lte: new Date() } }] }) }, select: { id: true },
  }));
  const page = await db.storePage.findFirst({ where: { slug: key, deletedAt: null }, select: { published: true, publishedAt: true, scheduled: true, scheduledAt: true } });
  return Boolean(page && (!published || liveVersion(page).content));
}
async function choices(db: Reader, { kind, q, page }: z.infer<typeof listing>) {
  const take = 25, skip = (page - 1) * take;
  let rows;
  if (kind === "PRODUCT") rows = (await db.product.findMany({ where: { deletedAt: null, name: { contains: q } }, select: { id: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }], take: take + 1, skip }))
    .map(row => ({ key: row.id, title: row.name }));
  else if (kind === "COLLECTION") rows = (await db.managedCollection.findMany({ where: { title: { contains: q } }, select: { slug: true, title: true }, orderBy: [{ title: "asc" }, { slug: "asc" }], take: take + 1, skip }))
    .map(row => ({ key: row.slug, title: row.title }));
  else rows = (await db.storePage.findMany({ where: { deletedAt: null, title: { contains: q } }, select: { slug: true, title: true }, orderBy: [{ title: "asc" }, { slug: "asc" }], take: take + 1, skip }))
    .map(row => ({ key: row.slug, title: row.title }));
  return { items: rows.slice(0, take), page, next: rows.length > take };
}

type Options = {
  db?: PrismaClient; environment: string; databaseUrl: string; auth: express.RequestHandler;
  limit: (count: number, windowMs: number) => express.RequestHandler; approvePublication?: express.RequestHandler;
};
export function registerLocalTranslations(app: express.Express, { db, environment, databaseUrl, auth, limit, approvePublication }: Options) {
  if (!db || !localCampaignsAllowed(environment, databaseUrl)) return;
  const local: express.RequestHandler = (req, _res, next) => localCampaignsAllowed(environment, databaseUrl, req.hostname) ? next() : next(unavailable());
  const read = authorize("content:read"), update = authorize("content:read", "content:update"), publish = authorize("content:read", "content:publish");
  const params = "/:kind/:key/:language";
  const admin = translationAdminPath + params;
  const readEntry = async (tx: Pick<PrismaClient, "setting">, key: string) => {
    const row = await tx.setting.findUnique({ where: { key }, select: { value: true } });
    return row ? savedSchema.parse(row.value) : blank;
  };
  type Mutation = (previous: TranslationEntry) => { kind: TranslationEntry["versions"][number]["kind"]; draft?: TranslationEntry["draft"]; published?: TranslationEntry["published"] };
  async function mutate(req: express.Request, project: Mutation) {
    const scope = target.parse(req.params), key = keyFor(scope), expected: number = req.body.revision, actor = req.principal!.sub;
    return db!.$transaction(async tx => {
      if (!await exists(tx, scope.kind, scope.key, false)) throw unavailable();
      await tx.$executeRaw`INSERT IGNORE INTO \`Setting\` (\`key\`, value, encrypted, updatedAt) VALUES (${key}, ${JSON.stringify(blank)}, false, NOW(3))`;
      await tx.$queryRaw`SELECT \`key\` FROM \`Setting\` WHERE \`key\` = ${key} FOR UPDATE`;
      const previous = await readEntry(tx, key);
      if (previous.revision !== expected) throw stale();
      const { kind, ...patch } = project(previous), revision = previous.revision + 1;
      const next = { ...previous, ...patch, revision, versions: [{ kind, revision, at: new Date().toISOString(), copy: kind === "PUBLISHED" ? patch.published ?? null : kind === "UNPUBLISHED" ? null : patch.draft ?? null }, ...previous.versions].slice(0, 30) };
      await tx.setting.update({ where: { key }, data: { value: next satisfies Prisma.InputJsonValue } });
      await tx.auditLog.create({ data: { userId: actor, action: `content.translation_${kind.toLowerCase()}`, resource: "store_translation",
        after: { ...scope, revision } } });
      return next;
    }, { isolationLevel: "ReadCommitted" });
  }
  app.get(translationAdminPath, local, auth, read, limit(30, 60_000), validate(listing, "query"), async (req, res) => envelope(res, await choices(db, listing.parse(req.query))));
  app.get(admin, local, auth, read, limit(45, 60_000), validate(target, "params"), async (req, res) => {
    const scope = target.parse(req.params);
    if (!await exists(db, scope.kind, scope.key, false)) throw unavailable();
    return envelope(res, await readEntry(db, keyFor(scope)));
  });
  app.put(admin, local, auth, update, limit(25, 60_000), validate(target, "params"), validate(edit), async (req, res) =>
    envelope(res, await mutate(req, () => ({ kind: "DRAFT", draft: edit.parse(req.body).copy }))));
  app.post(admin + "/restore", local, auth, update, limit(20, 60_000), validate(target, "params"), validate(restore), async (req, res) =>
    envelope(res, await mutate(req, previous => {
      const found = previous.versions.find(row => row.revision === restore.parse(req.body).sourceRevision);
      if (!found?.copy) throw unavailable();
      return { kind: "RESTORED", draft: found.copy };
    })));
  app.patch(admin + "/publication", local, auth, publish, limit(20, 60_000), validate(target, "params"), validate(publication), ...(approvePublication ? [approvePublication] : []), async (req, res) =>
    envelope(res, await mutate(req, previous => {
      if (publication.parse(req.body).action === "unpublish") return { kind: "UNPUBLISHED", published: null };
      if (!previous.draft) throw new AppError(422, "TRANSLATION_DRAFT_REQUIRED", "Save a draft translation before publishing.");
      return { kind: "PUBLISHED", published: previous.draft };
    })));
  app.get(translationPublicPath + params, local, limit(120, 60_000), validate(target, "params"), async (req, res) => {
    const scope = target.parse(req.params);
    if (!await exists(db, scope.kind, scope.key, true)) return envelope(res, null);
    return envelope(res, (await readEntry(db, keyFor(scope))).published);
  });
}
