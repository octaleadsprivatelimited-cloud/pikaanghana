import crypto from "node:crypto";
import { once } from "node:events";
import express from "express";
import { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { listEmailJobs, registerAdminEmailQueue, retryEmailJobLocally } from "../src/admin-notification-queue.js";
import { errorHandler } from "../src/errors.js";
import { localCampaignsAllowed } from "../src/local-campaigns.js";
import { authenticate, signAccessToken } from "../src/security.js";

describe.skipIf(process.env.RUN_DB_TESTS !== "1")("local transactional outbox job replay", () => {
  it("lists safe metadata, limits replay, and keeps failed originals and preview recipients private", async () => {
    const url = process.env.DATABASE_URL || "";
    expect(localCampaignsAllowed("test", url)).toBe(true);
    const db = new PrismaClient(), userId = crypto.randomUUID(), jobId = crypto.randomUUID();
    const secret = "synthetic-local-email-queue-test-signing-secret";
    const marker = "queue-private-marker-" + jobId;
    const payload = { buyer: marker };
    const app = express();
    registerAdminEmailQueue(app, { db, environment: "test", databaseUrl: url, auth: authenticate(secret), limiter: () => (_req, _res, next) => next() });
    app.use(errorHandler);
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = "http://127.0.0.1:" + (server.address() as { port: number }).port + "/api/v1/admin/email/jobs";
    const previewIds: string[] = [];
    try {
      await db.user.create({ data: { id: userId, name: "Fixture operator", email: userId + "@example.test", role: "ADMIN" } });
      await db.notification.create({ data: { id: jobId, channel: "EMAIL", template: "order.confirmed", destination: marker + "@example.test",
        attempts: 5, status: "FAILED", payload, error: marker } });
      const viewToken = signAccessToken({ sub: userId, role: "ADMIN", permissions: ["settings:read"] }, secret);
      const editToken = signAccessToken({ sub: userId, role: "ADMIN", permissions: ["settings:update"] }, secret);
      const requestId = crypto.randomUUID();
      expect((await fetch(base)).status).toBe(401);
      const replayUrl = base + "/" + jobId + "/preview-retry";
      const post = (token: string, id: string) => fetch(replayUrl, { method: "POST", headers: { authorization: "Bearer " + token, "Idempotency-Key": id } });
      expect((await post(viewToken, requestId)).status).toBe(403);
      const list = await fetch(base + "?status=FAILED", { headers: { authorization: "Bearer " + viewToken } });
      expect(list.status).toBe(200);
      expect(list.headers.get("cache-control")).toBe("no-store");
      const summary = JSON.stringify(await list.json());
      expect(summary).toContain(jobId);
      expect(summary).not.toContain(marker);
      const response = await post(editToken, requestId);
      expect(response.status).toBe(200);
      const first = (await response.json() as { data: { id: string; template: { subject: string; text: string } } }).data;
      previewIds.push(first.id);
      expect(first.template.subject).toBeTypeOf("string");
      expect(JSON.stringify(first)).not.toContain(marker);
      expect(await retryEmailJobLocally(db, jobId, userId, requestId)).toEqual(first);
      const second = await retryEmailJobLocally(db, jobId, userId, crypto.randomUUID());
      previewIds.push(second.id);
      await expect(retryEmailJobLocally(db, jobId, userId, crypto.randomUUID())).rejects.toMatchObject({ code: "EMAIL_JOB_RETRY_LIMIT" });
      expect(await db.notification.findUnique({ where: { id: jobId } })).toMatchObject({ attempts: 5, status: "FAILED", error: marker, payload });
      const copies = await db.notification.findMany({ where: { id: { in: previewIds } } });
      expect(copies).toHaveLength(2);
      expect(copies.every(item => item.status === "LOCAL_PREVIEW" && item.destination === "sample@example.test" && item.userId == null)).toBe(true);
      expect((await listEmailJobs(db, "FAILED")).jobs.find(job => job.id === jobId)).toMatchObject({ retryDates: [expect.any(String), expect.any(String)] });
    } finally {
      const audit = await db.auditLog.findMany({ where: { userId }, select: { after: true } });
      for (const { after } of audit) {
        if (after && typeof after === "object" && "previewId" in after && typeof after.previewId === "string") previewIds.push(after.previewId);
      }
      await db.notification.deleteMany({ where: { id: { in: [jobId, ...previewIds] } } });
      await db.auditLog.deleteMany({ where: { userId } });
      await db.user.deleteMany({ where: { id: userId } });
      await db.$disconnect();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });
});
