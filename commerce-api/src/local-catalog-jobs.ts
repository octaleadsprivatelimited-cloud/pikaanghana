import { createHash } from "node:crypto";
import type express from "express";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { catalogCsvQuery, catalogCsvRequest, exportCatalogCsv, parseCatalogCsv } from "./catalog-csv.js";
import { AppError } from "./errors.js";
import { localAppsAllowed } from "./local-apps.js";
import type { PrismaPersistence } from "./persistence.js";
import { authorize } from "./security.js";
import { validate } from "./validate.js";

const uuid = z.uuid();
const importInput = catalogCsvRequest.required({ previewToken: true });
const createJob = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("IMPORT"), id: uuid, input: importInput }).strict(),
  z.object({ kind: z.literal("EXPORT"), id: uuid, input: catalogCsvQuery }).strict(),
]);
const jobParams = z.object({ id: uuid });
const paging = z.object({ after: uuid.optional() });
const visible = { id: true, kind: true, status: true, result: true, errorCode: true, createdAt: true, completedAt: true, attempts: true } as const;
const absent = () => new AppError(404, "CATALOG_JOB_UNAVAILABLE", "This local catalog job is unavailable.");
type Options = { persistence?: PrismaPersistence | null; environment: string; databaseUrl: string; secret: string;
  auth: express.RequestHandler; limiter: (n: number, period: number) => express.RequestHandler; approval: express.RequestHandler;
  isOwner: (email: string | null | undefined) => boolean;
};

async function runJob(options: Options, jobId: string) {
  const persistence = options.persistence;
  if (!persistence) return;
  const db = persistence.db;
  const job = await db.localCatalogJob.findUnique({ where: { id: jobId } });
  if (!job || job.status !== "QUEUED") return;
  const user = await db.user.findUnique({ where: { id: job.ownerId }, select: { email: true, role: true, disabledAt: true, authVersion: true } });
  const envelope = z.object({ data: z.unknown(), authVersion: z.number().int(), digest: z.string() }).parse(job.payload);
  try {
    if (!user || user.disabledAt || user.role !== "ADMIN" || user.authVersion !== envelope.authVersion || !options.isOwner(user.email))
      throw new AppError(403, "CATALOG_JOB_OWNER_CHANGED", "The owner session or permissions changed.");
    if (job.kind === "IMPORT") {
      const input = importInput.parse(envelope.data);
      await persistence.applyCatalogCsv(parseCatalogCsv(input.csv), input.csv, input.previewToken, { id: job.ownerId, permissions: ["*"] }, options.secret, { id: job.id, digest: envelope.digest });
      return;
    }
    const query = catalogCsvQuery.parse(envelope.data);
    const products = query.template === "true" ? [] : await persistence.readAdminCatalogExport(query);
    const csv = exportCatalogCsv(products);
    await db.$transaction(async tx => {
      const saved = await tx.localCatalogJob.updateMany({ where: { id: job.id, status: "QUEUED" },
        data: { status: "DONE", attempts: { increment: 1 }, output: csv, payload: { digest: envelope.digest }, result: { count: products.length }, completedAt: new Date() } });
      if (saved.count) await tx.auditLog.create({ data: { userId: job.ownerId, action: "catalog.background_exported", resource: "catalog_job", resourceId: job.id,
        after: { count: products.length } } });
    });
  } catch (error) {
    const reason = error instanceof AppError ? error.code : "CATALOG_JOB_FAILED";
    await db.localCatalogJob.updateMany({ where: { id: job.id, status: "QUEUED" },
      data: { status: "FAILED", attempts: { increment: 1 }, errorCode: reason, payload: { digest: envelope.digest }, completedAt: new Date() } });
  }
}

export async function processLocalCatalogJobs(options: Options) {
  const db = options.persistence?.db;
  if (!db || !localAppsAllowed(options.environment, options.databaseUrl)) return 0;
  const jobs = await db.localCatalogJob.findMany({ where: { status: "QUEUED" }, orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true }, take: 5 });
  for (const job of jobs) await runJob(options, job.id);
  const expiry = new Date(Date.now() - 7 * 86_400_000);
  await db.localCatalogJob.deleteMany({ where: { OR: [{ completedAt: { lt: expiry } }, { status: "QUEUED", createdAt: { lt: expiry } }] } });
  return jobs.length;
}

export function registerLocalCatalogJobs(app: express.Express, options: Options) {
  const admin = "/api/v1/admin/catalog-jobs";
  const { auth, limiter } = options;
  const guarded = [auth, authorize("*")] as const;
  const approveImport: express.RequestHandler = (req, res, next) => {
    if (req.body.kind !== "IMPORT") return next();
    const body = req.body;
    req.body = body.input;
    return options.approval(req, res, error => { req.body = body; next(error); });
  };
  const dbFor = (req: express.Request) => {
    const db = options.persistence?.db;
    if (!db || !localAppsAllowed(options.environment, options.databaseUrl, req)) throw absent();
    return db;
  };
  function owner(req: express.Request) {
    if (req.principal?.role !== "ADMIN") throw absent();
    return req.principal;
  }
  const send = (res: express.Response, data: unknown, status = 200) => res.status(status).json({ success: true, data });
  app.get(admin, ...guarded, limiter(40, 60_000), validate(paging, "query"), async (req, res) => {
    const { after } = paging.parse(req.query);
    const rows = await dbFor(req).localCatalogJob.findMany({ where: { ownerId: owner(req).sub }, select: visible,
      take: 21, orderBy: [{ createdAt: "desc" }, { id: "desc" }], ...(after && { cursor: { id: after }, skip: 1 }) });
    return send(res, { items: rows.slice(0, 20), next: rows.length > 20 ? rows[19]?.id : null });
  });
  app.post(admin, ...guarded, limiter(15, 60_000), validate(createJob), approveImport, async (req, res) => {
    const db = dbFor(req), principal = owner(req), input = createJob.parse(req.body);
    const digest = createHash("sha256").update(JSON.stringify([input.kind, input.input])).digest("hex");
    const row = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${principal.sub} FOR UPDATE`;
      const current = await tx.localCatalogJob.findUnique({ where: { id: input.id }, select: { ...visible, payload: true, ownerId: true } });
      if (current) {
        if (current.ownerId !== principal.sub || !(current.payload && typeof current.payload === "object" && "digest" in current.payload && current.payload.digest === digest))
          throw new AppError(409, "CATALOG_JOB_CONFLICT", "Use a new job identifier for this request.");
        const { payload: _payload, ownerId: _owner, ...safe } = current;
        return safe;
      }
      if (await tx.localCatalogJob.count({ where: { ownerId: principal.sub, status: "QUEUED" } }) >= 10)
        throw new AppError(422, "CATALOG_JOB_QUEUE_FULL", "Wait for existing catalog jobs to finish.");
      return tx.localCatalogJob.create({ data: { id: input.id, ownerId: principal.sub, kind: input.kind,
        payload: { data: input.input as Prisma.InputJsonObject, authVersion: principal.authVersion ?? 0, digest } }, select: visible });
    });
    return send(res, row, 202);
  });
  app.post(`${admin}/run`, ...guarded, limiter(12, 60_000), async (req, res) => {
    dbFor(req); owner(req);
    return send(res, { processed: await processLocalCatalogJobs(options) });
  });
  app.delete(`${admin}/:id`, ...guarded, limiter(15, 60_000), validate(jobParams, "params"), async (req, res) => {
    const changed = await dbFor(req).localCatalogJob.updateMany({ where: { id: String(req.params.id), ownerId: owner(req).sub, status: "QUEUED" },
      data: { status: "CANCELLED", payload: {}, completedAt: new Date() } });
    if (!changed.count) throw absent();
    return send(res, { cancelled: true });
  });
  app.get(`${admin}/:id/download`, ...guarded, limiter(15, 60_000), validate(jobParams, "params"), async (req, res) => {
    const job = await dbFor(req).localCatalogJob.findFirst({ where: { id: String(req.params.id), ownerId: owner(req).sub, status: "DONE", kind: "EXPORT" },
      select: { output: true } });
    if (!job?.output) throw absent();
    return res.attachment("pikaanghana-catalog.csv").type("text/csv").send(job.output);
  });
  return () => processLocalCatalogJobs(options);
}
