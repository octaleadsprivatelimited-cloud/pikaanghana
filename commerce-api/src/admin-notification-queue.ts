import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import type express from "express";
import { z } from "zod";
import { emailTemplateCatalog, isTransactionalEmailTemplate, renderEmailTemplatePreview, transactionalEmailTemplates } from "./email-templates.js";
import { AppError } from "./errors.js";
import { localCampaignsAllowed } from "./local-campaigns.js";
import { authorize } from "./security.js";
import { validate } from "./validate.js";

const queueStates = ["FAILED", "QUEUED", "PROCESSING", "SENT", "LOCAL_PREVIEW"] as const;
const statuses = ["ALL", ...queueStates] as const;
const queueQuery = z.object({ status: z.enum(statuses).optional() }).strict();
const queuePath = z.object({ id: z.uuid() }).strict();
const emailFilter = { channel: "EMAIL", template: { in: transactionalEmailTemplates } };
const retryAction = "notifications.preview_retried";
const retryLimit = 2;
const safeFields = { id: true, template: true, status: true, attempts: true, createdAt: true, nextAttemptAt: true, sentAt: true, firstAttemptAt: true } as const;

export async function listEmailJobs(db: PrismaClient, status?: typeof statuses[number]) {
  const filter = status && status !== "ALL" ? { status } : { status: { in: [...queueStates] } };
  const [jobs, stats] = await Promise.all([
    db.notification.findMany({ where: { ...emailFilter, ...filter }, select: safeFields, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50 }),
    db.notification.groupBy({ by: ["status"], where: { ...emailFilter, status: { in: [...queueStates] } }, _count: true }),
  ]);
  const history = jobs.length ? await db.auditLog.findMany({
    where: { action: retryAction, resource: "notification", resourceId: { in: jobs.map(job => job.id) } },
    select: { resourceId: true, createdAt: true }, orderBy: { createdAt: "asc" },
  }) : [];
  const byJob = new Map<string, string[]>();
  for (const row of history) {
    if (!row.resourceId) continue;
    const prior = byJob.get(row.resourceId) || [];
    prior.push(row.createdAt.toISOString());
    byJob.set(row.resourceId, prior);
  }
  return {
    jobs: jobs.map(job => ({ ...job, label: emailTemplateCatalog.find(template => template.id === job.template)?.label || job.template,
      retryDates: byJob.get(job.id) || [], retryLimit })),
    totals: Object.fromEntries(queueStates.map(state => [state, stats.find(row => row.status === state)?._count || 0])),
  };
}

function previewId(originalId: string, requestId: string) {
  const digest = createHash("sha256").update(`notification-preview-v1:${originalId}:${requestId}`).digest("hex");
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}
const missing = () => new AppError(404, "EMAIL_JOB_NOT_FOUND", "The selected transactional email job is unavailable.");

export async function retryEmailJobLocally(db: PrismaClient, id: string, actorId: string, requestId: string) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM Notification WHERE id = ${id} FOR UPDATE`;
    const original = await tx.notification.findFirst({ where: { ...emailFilter, id }, select: { template: true, status: true } });
    if (!original || !isTransactionalEmailTemplate(original.template)) throw missing();
    if (original.status !== "FAILED") throw new AppError(409, "EMAIL_JOB_NOT_FAILED", "Only a failed email job can be replayed for preview.");
    const replayId = previewId(id, requestId);
    const existing = await tx.auditLog.findFirst({ where: { action: retryAction, resource: "notification", resourceId: id, after: { path: "$.previewId", equals: replayId } }, select: { id: true } });
    const makeResponse = () => ({ id: replayId, template: renderEmailTemplatePreview(original.template, { appUrl: "http://localhost:5190" }) });
    if (existing) return makeResponse();
    const retries = await tx.auditLog.count({ where: { action: retryAction, resource: "notification", resourceId: id } });
    if (retries >= retryLimit) throw new AppError(409, "EMAIL_JOB_RETRY_LIMIT", "This job has reached its local preview retry limit.");
    await tx.notification.create({ data: {
      id: replayId, channel: "EMAIL", template: original.template, status: "LOCAL_PREVIEW", destination: "sample@example.test",
      payload: { queueDryRun: true } satisfies Prisma.InputJsonObject,
    } });
    await tx.auditLog.create({ data: { userId: actorId, action: retryAction, resource: "notification", resourceId: id, after: { previewId: replayId, attempt: retries + 1 } } });
    return makeResponse();
  });
}

type Settings = { db?: PrismaClient; environment: string; databaseUrl: string; auth: express.RequestHandler; limiter: (limit: number, duration: number) => express.RequestHandler };
export function registerAdminEmailQueue(app: express.Express, { db, environment, databaseUrl, auth, limiter }: Settings) {
  const dbFor = (req: express.Request) => {
    if (!db || !localCampaignsAllowed(environment, databaseUrl, req.hostname)) throw new AppError(503, "EMAIL_QUEUE_PREVIEW_DISABLED", "The local email job console is unavailable.");
    return db;
  };
  app.get("/api/v1/admin/email/jobs", auth, authorize("settings:read"), validate(queueQuery, "query"), async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    return res.json({ success: true, data: await listEmailJobs(dbFor(req), (req.query as z.infer<typeof queueQuery>).status) });
  });
  app.post("/api/v1/admin/email/jobs/:id/preview-retry", auth, authorize("settings:update"), limiter(10, 60_000), validate(queuePath, "params"), async (req, res) => {
    const requestId = z.uuid().safeParse(req.get("Idempotency-Key"));
    if (!requestId.success) throw new AppError(400, "IDEMPOTENCY_KEY_REQUIRED", "Provide a unique request identifier.");
    res.setHeader("Cache-Control", "no-store");
    return res.json({ success: true, data: await retryEmailJobLocally(dbFor(req), String(req.params.id), req.principal!.sub, requestId.data) });
  });
}
