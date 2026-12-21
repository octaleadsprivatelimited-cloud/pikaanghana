import { randomBytes, createHmac, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import express from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { authorize } from "./security.js";
import { localAppsAllowed } from "./local-apps.js";
import { validate } from "./validate.js";

const key = "store:local-access";
const cookieName = "pikaanghana_store_access";
const cookieAge = 8 * 60 * 60;
const derive = promisify(scrypt);
const modes = ["OPEN", "PASSWORD", "MAINTENANCE", "CLOSED"] as const;
const publicMode = z.enum(modes);
const stored = z.object({ mode: publicMode, revision: z.number().int().nonnegative(), proof: z.string().nullish() });
const update = stored.omit({ proof: true }).extend({ password: z.string().min(12).max(100).optional() }).strict()
  .refine(input => input.mode === "PASSWORD" || !input.password, "A password applies to password protection only.");
const visitor = z.object({ password: z.string().min(1).max(100) }).strict();

type Config = z.infer<typeof stored>;
type Options = {
  db?: PrismaClient; environment: string; databaseUrl: string; secret: string; auth: express.RequestHandler;
  limiter: (count: number, windowMs: number) => express.RequestHandler;
};

async function read(db: Pick<PrismaClient, "setting">): Promise<Config> {
  const row = await db.setting.findUnique({ where: { key }, select: { value: true } });
  if (!row) return { mode: "OPEN", revision: 0 };
  return stored.parse(row.value);
}

const safeConfig = ({ mode, revision }: Config) => ({ mode, revision });
const cookieTag = (secret: string, contents: string) => createHmac("sha256", secret).update(`public-store-access:${contents}`).digest("hex");
function constantMatch(value: string, expected: string) {
  const left = Buffer.from(value), right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}
function accepted(req: express.Request, config: Config, secret: string) {
  if (config.mode === "OPEN") return true;
  if (config.mode !== "PASSWORD") return false;
  const value = req.get("cookie")?.split(";").map(segment => segment.trim()).find(segment => segment.startsWith(cookieName + "="))?.slice(cookieName.length + 1);
  if (!value || !/^\d{1,12}\.\d{1,12}\.[a-f0-9]{64}$/.test(value)) return false;
  const [revision, expires, signature] = value.split(".") as [string, string, string];
  return Number(revision) === config.revision && Number(expires) > Math.floor(Date.now() / 1000) &&
    constantMatch(signature, cookieTag(secret, `${revision}.${expires}`));
}

export function registerLocalStoreAccess(app: express.Express, options: Options) {
  const { db, auth, limiter, environment, databaseUrl, secret } = options;
  if (!db || !localAppsAllowed(environment, databaseUrl)) return;
  const admin = "/api/v1/admin/local-store-access", access = "/api/v1/storefront/access";
  const local: express.RequestHandler = (req, _res, next) => localAppsAllowed(environment, databaseUrl, req)
    ? next() : next(new AppError(404, "LOCAL_STORE_ACCESS_UNAVAILABLE", "The test store access controls are unavailable."));
  const owner = authorize("*");
  app.get(admin, local, auth, owner, async (_req, res) => res.json({ success: true, data: safeConfig(await read(db)) }));
  app.put(admin, local, auth, owner, limiter(12, 60_000), validate(update), async (req, res) => {
    const input: z.infer<typeof update> = req.body;
    const salt = input.password ? randomBytes(16).toString("hex") : null;
    const proof = salt && input.password ? salt + ":" + (await derive(input.password, salt, 64) as Buffer).toString("hex") : null;
    const data = await db.$transaction(async tx => {
      await tx.$executeRaw`INSERT IGNORE INTO \`Setting\` (\`key\`, value, encrypted, updatedAt) VALUES (${key}, '{"mode":"OPEN","revision":0}', false, NOW(3))`;
      await tx.$queryRaw`SELECT \`key\` FROM \`Setting\` WHERE \`key\` = ${key} FOR UPDATE`;
      const current = await read(tx);
      if (current.revision !== input.revision) throw new AppError(409, "STORE_ACCESS_CHANGED", "Reload the store access settings before saving.");
      if (input.mode === "PASSWORD" && !proof && !current.proof) throw new AppError(422, "STORE_PASSWORD_REQUIRED", "Enter a password of at least 12 characters.");
      const next = { mode: input.mode, revision: current.revision + 1, proof: input.mode === "PASSWORD" ? proof ?? current.proof ?? null : null };
      await tx.setting.update({ where: { key }, data: { value: next } });
      await tx.auditLog.create({ data: { userId: req.principal!.sub, action: "store.access_changed", resource: "store_access",
        before: safeConfig(current), after: safeConfig(next) } });
      return safeConfig(next);
    }, { isolationLevel: "ReadCommitted" });
    return res.json({ success: true, data });
  });
  app.get(access, local, async (req, res) => {
    const config = await read(db);
    return res.json({ success: true, data: { mode: config.mode, allowed: accepted(req, config, secret) } });
  });
  app.post(access, local, limiter(6, 60_000), express.urlencoded({ extended: false, limit: "2kb" }), validate(visitor), async (req, res) => {
    const config = await read(db);
    if (config.mode !== "PASSWORD" || !config.proof) throw new AppError(409, "STORE_PASSWORD_DISABLED", "The password gate is unavailable.");
    const [salt, hash] = config.proof.split(":") as [string, string];
    const actual = (await derive(req.body.password, salt, 64) as Buffer).toString("hex");
    if (!constantMatch(actual, hash)) {
      if (req.is("application/x-www-form-urlencoded")) return res.redirect(303, "/?access=denied");
      throw new AppError(401, "STORE_PASSWORD_INCORRECT", "The store password is incorrect.");
    }
    const claim = `${config.revision}.${Math.floor(Date.now() / 1000) + cookieAge}`;
    res.cookie(cookieName, `${claim}.${cookieTag(secret, claim)}`, { httpOnly: true, sameSite: "strict", secure: req.secure, path: "/", maxAge: cookieAge * 1000 });
    if (req.is("application/x-www-form-urlencoded")) return res.redirect(303, "/");
    return res.json({ success: true, data: { allowed: true } });
  });
  const gated = /^\/api\/v1\/(?:products|collections|catalog|storefront|checkout|cart|coupons?)(?:\/|$)|^\/(?:sitemap(?:-\d+)?\.xml|merchant-feed\.xml|meta-catalog\.tsv)$/i;
  const wholesale = /^\/api\/v1\/account\/trade\/(?:catalog|kits|quote|orders|stock-requests)\/?$/i;
  app.use(async (req, _res, next) => {
    if (!gated.test(req.path) && !wholesale.test(req.path)) return next();
    const config = await read(db);
    if (accepted(req, config, secret)) return next();
    throw new AppError(config.mode === "PASSWORD" ? 401 : 503, "STORE_ACCESS_RESTRICTED",
      config.mode === "PASSWORD" ? "Enter the store password to continue." : "The storefront is temporarily unavailable.");
  });
}
