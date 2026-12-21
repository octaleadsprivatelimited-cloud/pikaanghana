import type express from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { localAppsAllowed } from "./local-apps.js";
import { authorize } from "./security.js";

const sampleKey = "operations:local-health";
const health = z.object({ consecutiveFailures: z.number().int().nonnegative(), checkedAt: z.iso.datetime().nullable(),
  lastHealthyAt: z.iso.datetime().nullable(), latencyMs: z.number().nonnegative().nullable(), alert: z.enum(["DATABASE_SLOW", "DATABASE_FAILED"]).nullable() });
const empty = { consecutiveFailures: 0, checkedAt: null, lastHealthyAt: null, latencyMs: null, alert: null };
type Database = Pick<PrismaClient, "localCatalogJob" | "localAppDelivery" | "notification" | "setting" | "$queryRaw">;

export function createLocalOperationsMonitor(options: { db?: Database; environment: string; databaseUrl: string }) {
  const activity = new Map<string, { route: string; method: string; count: number; serverErrors: number; slow: number; lastAt: number }>();
  const recent: { at: string; route: string; method: string; status: number }[] = [];
  const healthy = () => Boolean(options.db && localAppsAllowed(options.environment, options.databaseUrl));
  let sample: z.infer<typeof health> = empty;
  const middleware: express.RequestHandler = (req, res, next) => {
    if (!healthy() || !/^\/api(?:\/|$)/.test(req.path)) return next();
    const started = Date.now();
    res.once("finish", () => {
      const at = Date.now(), status = res.statusCode;
      const route = typeof req.route?.path === "string" && req.route.path.length < 180 ? req.route.path : "Unmatched API route";
      const method = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].includes(req.method) ? req.method : "OTHER";
      const key = method + " " + route;
      const entry = activity.get(key) ?? { route, method, count: 0, serverErrors: 0, slow: 0, lastAt: at };
      if (activity.size >= 250 && !activity.has(key)) {
        const earliest = activity.keys().next().value;
        if (earliest) activity.delete(earliest);
      }
      entry.count++;
      if (status >= 500) {
        entry.serverErrors++;
        recent.unshift({ at: new Date(at).toISOString(), route, method, status });
        if (recent.length > 100) recent.pop();
      }
      if (at - started > 1000) entry.slow++;
      entry.lastAt = at;
      activity.set(key, entry);
    });
    next();
  };

  async function check() {
    const db = options.db;
    if (!db || !healthy()) return;
    const started = Date.now(), checkedAt = new Date(started).toISOString();
    const saved = health.safeParse(await db.setting.findUnique({ where: { key: sampleKey }, select: { value: true } }).then(row => row?.value).catch(() => null));
    if (saved.success && (sample.checkedAt ?? "") < (saved.data.checkedAt ?? "")) sample = saved.data;
    try {
      await db.$queryRaw`SELECT 1`;
      const latencyMs = Date.now() - started;
      sample = { consecutiveFailures: 0, checkedAt, lastHealthyAt: checkedAt, latencyMs, alert: latencyMs > 1500 ? "DATABASE_SLOW" : null };
    } catch {
      sample = { ...sample, checkedAt, latencyMs: null, consecutiveFailures: sample.consecutiveFailures + 1, alert: "DATABASE_FAILED" };
      console.warn("Local operations health check failed to reach MySQL.");
    }
    if (sample.alert !== "DATABASE_FAILED")
      await db.setting.upsert({ where: { key: sampleKey }, create: { key: sampleKey, value: sample }, update: { value: sample } });
  }

  function register(app: express.Express, auth: express.RequestHandler, limit: (count: number, ms: number) => express.RequestHandler) {
    app.get("/api/v1/admin/local-operations", auth, authorize("settings:read", "audit:read"), limit(30, 60_000), async (req, res) => {
      const db = options.db;
      if (!db || !localAppsAllowed(options.environment, options.databaseUrl, req)) throw new AppError(404, "LOCAL_OPERATIONS_UNAVAILABLE", "Local operations are unavailable.");
      const [jobs, webhooks, messages] = await Promise.all([
        db.localCatalogJob.groupBy({ by: ["status"], _count: { _all: true } }),
        db.localAppDelivery.groupBy({ by: ["state"], _count: { _all: true } }),
        db.notification.groupBy({ by: ["status"], _count: { _all: true } }),
      ]).catch(() => [[], [], []] as const);
      const alerts = [
        ...(sample.alert ? [sample.alert] : []),
        ...(jobs.some(row => row.status === "FAILED" && row._count._all > 0) ? ["CATALOG_JOBS_FAILED"] : []),
        ...(messages.some(row => row.status === "FAILED" && row._count._all > 0) ? ["NOTIFICATIONS_FAILED"] : []),
        ...(recent.some(row => Date.parse(row.at) > Date.now() - 300_000) ? ["RECENT_API_FAILURE"] : []),
      ];
      return res.json({ success: true, data: { health: sample, alerts, recent, jobs, webhooks, messages,
        routes: [...activity.values()].sort((a, b) => b.serverErrors - a.serverErrors || b.slow - a.slow || b.count - a.count).slice(0, 25) } });
    });
  }
  return { middleware, register, check };
}
