import type express from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { localCheckoutRequest } from "./local-checkout-payments.js";
import { authorize } from "./security.js";
import { validate } from "./validate.js";

const filters = z.object({ provider: z.string().trim().regex(/^[a-z0-9_-]{1,40}$/).optional(),
  before: z.iso.datetime().optional(), beforeId: z.uuid().optional() }).strict().refine(value => Boolean(value.before) === Boolean(value.beforeId));
const selected = { id: true, provider: true, status: true, signatureValid: true, receivedAt: true, processedAt: true } as const;

export function registerLocalWebhookEvidence(app: express.Express, options: {
  db?: PrismaClient; environment: string; databaseUrl: string; auth: express.RequestHandler;
  limiter: (max: number, milliseconds: number) => express.RequestHandler;
}) {
  app.get("/api/v1/admin/local-webhooks", options.auth, authorize("audit:read", "settings:read"), options.limiter(30, 60_000), validate(filters, "query"), async (request, response) => {
    if (!options.db || !localCheckoutRequest(options.environment, options.databaseUrl, request))
      throw new AppError(404, "LOCAL_WEBHOOK_EVIDENCE_UNAVAILABLE", "Local webhook evidence is unavailable.");
    const input = filters.parse(request.query);
    const before = input.before ? new Date(input.before) : undefined;
    const records = await options.db.webhookEvent.findMany({
      where: { ...(input.provider && { provider: input.provider }), ...(before && input.beforeId && { OR: [
        { receivedAt: { lt: before } }, { receivedAt: before, id: { lt: input.beforeId } },
      ] }) },
      select: selected, orderBy: [{ receivedAt: "desc" }, { id: "desc" }], take: 26,
    });
    const last = records[24];
    await options.db.auditLog.create({ data: { userId: request.principal!.sub, action: "webhook.local_evidence_viewed",
      resource: "webhook_events", after: { count: Math.min(25, records.length), ...(input.provider && { provider: input.provider }) } } });
    return response.json({ success: true, data: { items: records.slice(0, 25), next: records.length > 25 && last
      ? { before: last.receivedAt.toISOString(), beforeId: last.id } : null } });
  });
}
