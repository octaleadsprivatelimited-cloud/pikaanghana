import { checkCommerceApproval } from "./commerce-workflow-approval.js";
import type express from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { authorize } from "./security.js";
import { validate } from "./validate.js";
import {
  alertParams, campaignAction, campaignLinkBody, campaignParams, campaignSocialRequest, campaignSpecSchema, campaignUpdate, campaignVisitBody,
  changeCampaign, createProductAlert, listCampaignPreviewSamples, listCustomerCampaignPreviews, listProductAlerts, localCampaignsAllowed,
  markCampaignCheckoutStarted, previewSocialCampaign, productAlertInput, readCampaignActivity, recoverCampaignCart, registerCampaignVisit,
  runCampaignTick, saveCampaign, updateProductAlerts, viewCustomerPreview,
} from "./local-campaigns.js";

const range = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional() }).strict();
const enabled = ({ environment, databaseUrl }: { environment: string; databaseUrl: string }) => localCampaignsAllowed(environment, databaseUrl);
type Setting = { db: PrismaClient | undefined; environment: string; databaseUrl: string; key: string; auth: express.RequestHandler; limiter: (limit: number, duration: number) => express.RequestHandler; analyticsAllowed: (req: express.Request) => Promise<boolean>; storefrontHost: (req: express.Request) => string };
const day = 86_400_000;
const ok = (res: express.Response, data: unknown, status = 200) => res.status(status).json({ success: true, data });

export function startLocalCampaignScheduler(db: PrismaClient | undefined, environment: string, databaseUrl: string, key: string) {
  if (!db || !enabled({ environment, databaseUrl })) return async () => {};
  let ongoing: Promise<unknown> | undefined;
  const tick = () => {
    if (ongoing) return;
    ongoing = runLocalCampaignTasks(db, key).catch(() => { /* The next tick retries after a database outage. */ }).finally(() => { ongoing = undefined; });
  };
  const timer = setInterval(tick, 60_000);
  timer.unref();
  tick();
  return async () => { clearInterval(timer); await ongoing; };
}

async function runLocalCampaignTasks(db: PrismaClient, key: string, hostname?: string) {
  const now = new Date();
  const [summary, triggeredAlerts] = await Promise.all([runCampaignTick(db, key, now), updateProductAlerts(db, now, hostname)]);
  await db.campaignVisit.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 90 * day) } } });
  return { ...summary, triggeredAlerts };
}

export function registerLocalCampaignRoutes(app: express.Express, settings: Setting) {
  const { auth, limiter, key, environment, databaseUrl } = settings;
  const dbFor = (req: express.Request) => {
    if (!settings.db || !localCampaignsAllowed(environment, databaseUrl, req.hostname)) throw new AppError(503, "LOCAL_CAMPAIGNS_DISABLED", "Local campaign previews are unavailable.");
    return settings.db;
  };
  const owner = (req: express.Request) => {
    if (req.principal?.role !== "CUSTOMER") throw new AppError(403, "CUSTOMER_REQUIRED", "A customer account is required.");
    return req.principal.sub;
  };

  app.post("/api/v1/storefront/campaign-visit", limiter(30, 60_000), validate(campaignVisitBody), async (req, res) => {
    if (!settings.db || req.get("Sec-GPC") === "1" || req.get("Sec-Fetch-Site") === "cross-site" || !localCampaignsAllowed(environment, databaseUrl, req.hostname) || !await settings.analyticsAllowed(req)) return ok(res, { token: null });
    return ok(res, await registerCampaignVisit(settings.db, key, req.body));
  });
  const report: express.RequestHandler = async (req, res) => {
    const today = new Date(), to = typeof req.query.to === "string" ? new Date(Date.parse(`${req.query.to}T00:00:00+05:30`) + day) : today;
    const from = typeof req.query.from === "string" ? new Date(`${req.query.from}T00:00:00+05:30`) : new Date(to.getTime() - 30 * day);
    if (from >= to || to.getTime() - from.getTime() > 90 * day) throw new AppError(400, "CAMPAIGN_REPORT_RANGE", "Choose a range of up to 90 days.");
    const rows = await readCampaignActivity(dbFor(req), from, to);
    return ok(res, req.path.startsWith("/api/v1/admin/analytics/") ? rows.map(row => ({ ...row, body: "", subject: "", callToAction: "", link: "" })) : rows);
  };
  app.get("/api/v1/admin/campaigns", auth, authorize("marketing:update"), validate(range, "query"), report);
  app.get("/api/v1/admin/analytics/campaigns", auth, authorize("analytics:read"), validate(range, "query"), report);
  app.post("/api/v1/admin/campaigns", auth, authorize("marketing:update"), limiter(20, 60_000), validate(campaignSpecSchema), async (req, res) =>
    ok(res, await saveCampaign(dbFor(req), req.principal!.sub, req.body), 201));
  app.put("/api/v1/admin/campaigns/:id", auth, authorize("marketing:update"), limiter(25, 60_000), validate(campaignParams, "params"), validate(campaignUpdate), async (req, res) =>
    ok(res, await saveCampaign(dbFor(req), req.principal!.sub, req.body.spec, { id: String(req.params.id), revision: req.body.revision })));
  app.post("/api/v1/admin/campaigns/:id/state", auth, authorize("marketing:update"), limiter(20, 60_000), validate(campaignParams, "params"), validate(campaignAction), checkCommerceApproval(settings, "CAMPAIGN_STATE"), async (req, res) =>
    ok(res, await changeCampaign(dbFor(req), req.principal!.sub, String(req.params.id), req.body)));
  app.get("/api/v1/admin/campaigns/:id/previews", auth, authorize("marketing:update"), validate(campaignParams, "params"), async (req, res) =>
    ok(res, await listCampaignPreviewSamples(dbFor(req), String(req.params.id))));
  app.post("/api/v1/admin/campaigns/:id/social-preview", auth, authorize("marketing:update"), limiter(20, 60_000), validate(campaignParams, "params"), validate(campaignSocialRequest), async (req, res) =>
    ok(res, await previewSocialCampaign(dbFor(req), key, String(req.params.id), req.body.channel)));
  app.post("/api/v1/admin/campaigns/scan", auth, authorize("marketing:update"), limiter(6, 60_000), async (req, res) =>
    ok(res, await runLocalCampaignTasks(dbFor(req), key, settings.storefrontHost(req))));

  app.post("/api/v1/account/campaigns/checkout-started", auth, limiter(20, 60_000), async (req, res) => {
    await markCampaignCheckoutStarted(dbFor(req), owner(req));
    return res.status(204).end();
  });
  app.get("/api/v1/account/campaigns", auth, async (req, res) =>
    ok(res, await listCustomerCampaignPreviews(dbFor(req), owner(req))));
  app.post("/api/v1/account/campaigns/:id/view", auth, limiter(30, 60_000), validate(campaignParams, "params"), async (req, res) =>
    ok(res, await viewCustomerPreview(dbFor(req), owner(req), String(req.params.id))));
  app.post("/api/v1/account/campaigns/recover", auth, limiter(20, 60_000), validate(campaignLinkBody), async (req, res) =>
    ok(res, await recoverCampaignCart(dbFor(req), key, owner(req), req.body.token)));
  app.get("/api/v1/account/product-alerts", auth, async (req, res) => ok(res, await listProductAlerts(dbFor(req), owner(req))));
  app.post("/api/v1/account/product-alerts", auth, limiter(20, 60_000), validate(productAlertInput), async (req, res) =>
    ok(res, { id: (await createProductAlert(dbFor(req), owner(req), req.body, settings.storefrontHost(req))).id }, 201));
  app.delete("/api/v1/account/product-alerts/:id", auth, limiter(40, 60_000), validate(alertParams, "params"), async (req, res) => {
    await dbFor(req).productAlert.deleteMany({ where: { id: String(req.params.id), userId: owner(req) } });
    return ok(res, { removed: true });
  });
}
