import type express from "express";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { localAppsAllowed } from "./local-apps.js";
import { authorize } from "./security.js";
import { validate } from "./validate.js";

const key = "privacy:local-retention";
const policy = z.object({
  enabled: z.boolean(), revision: z.number().int().nonnegative(),
  analyticsDays: z.number().int().min(30).max(365), sessionDays: z.number().int().min(7).max(90),
  previewDays: z.number().int().min(7).max(90),
}).strict();
const defaults = { enabled: false, revision: 0, analyticsDays: 90, sessionDays: 30, previewDays: 30 };
const confirmation = z.object({ confirm: z.literal(true), revision: z.number().int().nonnegative() }).strict();
const nowText = (d: Date) => d.toISOString();
type Tx = Prisma.TransactionClient;
async function readPolicy(db: Tx) {
  const result = await db.setting.findUnique({ where: { key }, select: { value: true } });
  return result ? policy.parse(result.value) : defaults;
}

function criteria(config: z.infer<typeof policy>, now: Date) {
  const before = (days: number) => new Date(now.getTime() - days * 86_400_000);
  return {
    visits: { createdAt: { lt: before(config.analyticsDays) } },
    traffic: { day: { lt: before(config.analyticsDays) } },
    sessions: { expiresAt: { lt: before(config.sessionDays) } },
    cart: { userId: null, expiresAt: { lt: before(config.sessionDays) } },
    previews: { status: "LOCAL_PREVIEW", createdAt: { lt: before(config.previewDays) } },
  };
}

async function preview(db: Tx, config: z.infer<typeof policy>, now: Date) {
  const where = criteria(config, now);
  const [visits, traffic, sessions, carts, previews] = await Promise.all([
    db.campaignVisit.count({ where: where.visits }), db.storeTrafficEvent.count({ where: where.traffic }),
    db.session.count({ where: where.sessions }), db.cart.count({ where: where.cart }), db.notification.count({ where: where.previews }),
  ]);
  return { visits, traffic, sessions, carts, previews };
}

async function lock(db: Tx) {
  await db.$executeRaw`INSERT IGNORE INTO \`Setting\` (\`key\`, value, encrypted, updatedAt) VALUES (${key}, ${JSON.stringify(defaults)}, false, NOW(3))`;
  await db.$queryRaw`SELECT \`key\` FROM \`Setting\` WHERE \`key\` = ${key} FOR UPDATE`;
}

export function applyLocalRetention(db: PrismaClient, now: Date, expected?: number, userId?: string) {
  return db.$transaction(async tx => {
    await lock(tx);
    const config = await readPolicy(tx);
    if (!config.enabled || expected !== undefined && config.revision !== expected) {
      if (expected !== undefined) throw new AppError(409, "RETENTION_POLICY_CHANGED", "Enable or reload the retention policy first.");
      return null;
    }
    const where = criteria(config, now);
    // Each run is bounded. The next run can continue if older fixtures remain.
    const [visits, traffic, sessions, carts, previews] = await Promise.all([
      tx.campaignVisit.deleteMany({ where: where.visits, limit: 1000 }),
      tx.storeTrafficEvent.deleteMany({ where: where.traffic, limit: 1000 }),
      tx.session.deleteMany({ where: where.sessions, limit: 1000 }),
      tx.cart.deleteMany({ where: where.cart, limit: 1000 }),
      tx.notification.deleteMany({ where: where.previews, limit: 1000 }),
    ]);
    const summary = { visits: visits.count, traffic: traffic.count, sessions: sessions.count, carts: carts.count, previews: previews.count, checkedAt: nowText(now) };
    if (userId || visits.count || traffic.count || sessions.count || carts.count || previews.count)
      await tx.auditLog.create({ data: { userId, action: "privacy.local_retention_applied", resource: "privacy_retention", after: summary } });
    return summary;
  }, { isolationLevel: "ReadCommitted" });
}

export function registerLocalRetention(app: express.Express, options: { db?: PrismaClient; auth: express.RequestHandler; environment: string; databaseUrl: string;
  limiter: (count: number, window: number) => express.RequestHandler }) {
  const uri = "/api/v1/admin/local-retention", guard = [options.auth, authorize("*")] as const;
  const dbFor = (req: express.Request) => {
    if (!options.db || !localAppsAllowed(options.environment, options.databaseUrl, req)) throw new AppError(404, "LOCAL_PRIVACY_UNAVAILABLE", "The local retention workspace is unavailable.");
    return options.db;
  };
  app.get(uri, ...guard, options.limiter(25, 60_000), async (req, res) => {
    const db = dbFor(req), config = await readPolicy(db);
    return res.json({ success: true, data: { config, eligible: await preview(db, config, new Date()) } });
  });
  app.put(uri, ...guard, options.limiter(8, 60_000), validate(policy), async (req, res) => {
    const db = dbFor(req), input = policy.parse(req.body);
    const saved = await db.$transaction(async tx => {
      await lock(tx);
      const current = await readPolicy(tx);
      if (current.revision !== input.revision) throw new AppError(409, "RETENTION_POLICY_CHANGED", "Reload the retention policy before saving.");
      const next = { ...input, revision: current.revision + 1 };
      await tx.setting.update({ where: { key }, data: { value: next } });
      await tx.auditLog.create({ data: { userId: req.principal!.sub, action: "privacy.local_retention_configured", resource: "privacy_retention", after: next } });
      return next;
    }, { isolationLevel: "ReadCommitted" });
    return res.json({ success: true, data: { config: saved, eligible: await preview(db, saved, new Date()) } });
  });
  app.post(uri + "/run", ...guard, options.limiter(5, 60_000), validate(confirmation), async (req, res) =>
    res.json({ success: true, data: await applyLocalRetention(dbFor(req), new Date(), req.body.revision, req.principal!.sub) }));
}
