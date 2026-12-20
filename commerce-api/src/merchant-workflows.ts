import type { Prisma, PrismaClient } from "@prisma/client";
import type express from "express";
import { z } from "zod";
import { automationTriggers, type AutomationTrigger } from "./commerce-workflow-contract.js";
import { requireWorkflowDb, type WorkflowAccess } from "./commerce-workflow-approval.js";
import { AppError } from "./errors.js";
import { localCampaignsAllowed } from "./local-campaigns.js";
import { authorize } from "./security.js";
import { validate } from "./validate.js";

const configs = {
  ORDER: ["CONFIRMED", "PAID", "PROCESSING", "SHIPPED", "DELIVERED", "CANCELLED", "RETURN_REQUESTED"],
  CUSTOMER: ["REGISTERED"],
  INVENTORY: ["LOW_STOCK", "ADJUSTED"],
  PAYMENT: ["CAPTURE", "REFUND", "FAILURE"],
  SCHEDULE: ["DAILY"],
};
const setupKey = "commerce:local-workflow-notifications";
const scanHistory = "workflow.scan_finished";
const senderLabel = z.string().trim().min(1).max(80).regex(/^[^\r\n<>]+$/);
const sampleAddress = z.email().max(160).refine(value => value.toLowerCase().endsWith("@example.test"), "Use an @example.test address for local previews.");
const templateTokens = new Set(["rule", "event", "quantity"]);
const validTemplate = (value: string) => !value.replace(/\{\{([a-z]+)\}\}/g, (token, key) => templateTokens.has(key) ? "" : token).match(/[{}]/);
const subjectSchema = z.string().trim().min(1).max(100).regex(/^[^\r\n]+$/).refine(validTemplate, "Use supported template tokens.");
const bodySchema = z.string().trim().min(1).max(2000).refine(validTemplate, "Use supported template tokens.");
const prefsSchema = z.object({
  revision: z.number().int().nonnegative(), inbox: z.boolean(), emailPreview: z.boolean(),
  sender: senderLabel, from: sampleAddress, replyTo: sampleAddress, recipient: sampleAddress,
  subject: subjectSchema, body: bodySchema,
}).strict();
const ruleSchema = z.object({
  name: z.string().trim().min(1).max(80),
  trigger: z.enum(automationTriggers), event: z.string().max(32),
  scheduleTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
  enabled: z.boolean(), channel: z.enum(["BOTH", "INBOX", "EMAIL_PREVIEW"]),
  minQuantity: z.number().int().min(1).max(1_000_000).optional(),
}).strict().superRefine((value, ctx) => {
  if (!configs[value.trigger].includes(value.event)) ctx.addIssue({ code: "custom", path: ["event"], message: "Choose a supported event for this trigger." });
  if ((value.trigger === "SCHEDULE") !== Boolean(value.scheduleTime)) ctx.addIssue({ code: "custom", path: ["scheduleTime"], message: "Choose a daily India time for scheduled rules." });
  if (value.trigger !== "INVENTORY" && value.minQuantity !== undefined) ctx.addIssue({ code: "custom", path: ["minQuantity"], message: "A minimum quantity applies only to inventory events." });
});
const ruleUpdate = z.object({ revision: z.number().int().nonnegative(), rule: ruleSchema }).strict();
const ruleIdPath = z.object({ id: z.uuid() }).strict();
type Rule = z.infer<typeof ruleSchema>;
type Preferences = z.infer<typeof prefsSchema>;
const defaults: Preferences = { revision: 0, inbox: true, emailPreview: false, sender: "pikaanghana operations",
  from: "store@example.test", replyTo: "care@example.test", recipient: "operations@example.test",
  subject: "{{rule}} · {{event}}", body: "The {{rule}} rule matched {{event}}. Quantity: {{quantity}}.",
};
export async function readMerchantWorkflowPrefs(db: Prisma.TransactionClient): Promise<Preferences> {
  const data = await db.setting.findUnique({ where: { key: setupKey }, select: { value: true } });
  const preferences = prefsSchema.safeParse(data?.value);
  return preferences.success ? preferences.data : defaults;
}
async function writePrefs(db: PrismaClient, value: Preferences, actor: string) {
  return db.$transaction(async tx => {
    await tx.$executeRaw`INSERT INTO Setting (\`key\`, value, encrypted, updatedAt) VALUES (${setupKey}, '{}', false, NOW(3)) ON DUPLICATE KEY UPDATE \`key\` = \`key\``;
    await tx.$queryRaw`SELECT \`key\` FROM Setting WHERE \`key\` = ${setupKey} FOR UPDATE`;
    const current = await readMerchantWorkflowPrefs(tx);
    if (current.revision !== value.revision) throw new AppError(409, "WORKFLOW_PREFERENCES_CHANGED", "Reload the changed notification settings.");
    const saved = { ...value, revision: value.revision + 1 };
    await tx.setting.update({ where: { key: setupKey }, data: { value: saved } });
    await tx.auditLog.create({ data: { userId: actor, action: "workflow.notifications_configured", resource: "merchant_workflow", after: { inbox: saved.inbox, emailPreview: saved.emailPreview } } });
    return saved;
  });
}

type Cursor = { cursorAt: Date; cursorId: string };
type Source = { id: string; createdAt: Date; event: string; quantity?: number; matched: boolean };
const indiaOffset = 330 * 60_000;
const day = 86_400_000;
function scheduleOccurrence(rule: Rule, cursorAt: Date, now: Date): Source[] {
  const scheduled = rule.scheduleTime;
  if (!scheduled) return [];
  const [hours, minutes] = scheduled.split(":").map(Number) as [number, number];
  const localToday = new Date(now.getTime() + indiaOffset).toISOString().slice(0, 10);
  let runAt = Date.parse(`${localToday}T00:00:00.000Z`) + (hours * 60 + minutes) * 60_000 - indiaOffset;
  if (runAt > now.getTime()) runAt -= day;
  return runAt > cursorAt.getTime() ? [{ id: `date:${new Date(runAt + indiaOffset).toISOString().slice(0, 10)}`, createdAt: new Date(runAt), event: "DAILY", matched: true }] : [];
}
async function readSources(tx: Prisma.TransactionClient, rule: Rule, cursor: Cursor, now: Date): Promise<Source[]> {
  if (rule.trigger === "SCHEDULE") return scheduleOccurrence(rule, cursor.cursorAt, now);
  // Delay scanning briefly so concurrently committed events can appear before
  // the cursor advances. The bounded scan advances over matching and other
  // events alike, and deduplication is per rule and durable event id.
  const through = new Date(now.getTime() - 3000);
  const range = { createdAt: { lte: through }, OR: [{ createdAt: { gt: cursor.cursorAt } }, { createdAt: cursor.cursorAt, id: { gt: cursor.cursorId } }] };
  const orderBy = [{ createdAt: "asc" as const }, { id: "asc" as const }];
  const take = 75;
  if (rule.trigger === "ORDER") {
    const rows = await tx.orderHistory.findMany({ where: range, orderBy, take, select: { id: true, createdAt: true, toStatus: true } });
    return rows.map(row => ({ id: row.id, createdAt: row.createdAt, event: row.toStatus, matched: row.toStatus === rule.event }));
  }
  if (rule.trigger === "CUSTOMER") {
    const rows = await tx.user.findMany({ where: { ...range, role: "CUSTOMER", disabledAt: null }, orderBy, take, select: { id: true, createdAt: true } });
    return rows.map(row => ({ ...row, event: "REGISTERED", matched: true }));
  }
  if (rule.trigger === "INVENTORY") {
    const rows = await tx.inventoryMovement.findMany({ where: range, orderBy, take, select: {
      id: true, createdAt: true, quantity: true,
      inventory: { select: { onHand: true, reserved: true, lowStockAt: true } },
    } });
    return rows.map(row => ({ id: row.id, createdAt: row.createdAt, event: rule.event, quantity: Math.abs(row.quantity),
      matched: Math.abs(row.quantity) >= (rule.minQuantity || 1) && (rule.event === "ADJUSTED" || (row.quantity < 0 && row.inventory.onHand - row.inventory.reserved <= row.inventory.lowStockAt)),
    }));
  }
  if (rule.event === "REFUND") {
    const rows = await tx.notification.findMany({ where: { ...range, template: "refund.succeeded" }, orderBy, take, select: { id: true, createdAt: true } });
    return rows.map(row => ({ ...row, event: "REFUND", matched: true }));
  }
  if (rule.event === "FAILURE") {
    const rows = await tx.notification.findMany({ where: { ...range, template: "payment.failed" }, orderBy, take, select: { id: true, createdAt: true } });
    return rows.map(row => ({ ...row, event: "FAILURE", matched: true }));
  }
  const rows = await tx.paymentTransaction.findMany({ where: { ...range, kind: { in: ["CAPTURED", "CAPTURE"] } }, orderBy, take, select: { id: true, createdAt: true } });
  return rows.map(row => ({ ...row, event: "CAPTURE", matched: true }));
}

function renderNotification(prefs: Preferences, rule: Rule, source: Pick<Source, "event" | "quantity">) {
  const variables: Record<string, string> = { rule: rule.name, event: source.event, quantity: source.quantity === undefined ? "—" : String(source.quantity) };
  const replace = (value: string) => value.replace(/\{\{([a-z]+)\}\}/g, (_whole, token: string) => variables[token] || "");
  return { subject: replace(prefs.subject).replace(/[\r\n]/g, " ").slice(0, 150), message: replace(prefs.body), sender: prefs.sender, from: prefs.from, replyTo: prefs.replyTo, recipient: prefs.recipient };
}
const ruleDto = (row: { id: string; revision: number; spec: Prisma.JsonValue }) => ({ id: row.id, revision: row.revision, ...(row.spec as Rule) });
export async function saveMerchantWorkflowRule(db: PrismaClient, spec: Rule, actor: string, target?: { id: string; revision: number }, now = new Date()) {
  return db.$transaction(async tx => {
    const data = { spec, trigger: spec.trigger, enabled: spec.enabled, cursorAt: now, cursorId: "" };
    if (!target) {
      await tx.$executeRaw`INSERT INTO Setting (\`key\`, value, encrypted, updatedAt) VALUES ('commerce:local-workflow-rule-lock', '{}', false, NOW(3)) ON DUPLICATE KEY UPDATE \`key\` = \`key\``;
      if (await tx.merchantWorkflowRule.count() >= 30) throw new AppError(409, "WORKFLOW_RULE_LIMIT", "This local store can keep up to 30 rules.");
    }
    let saved;
    if (target) {
      const changed = await tx.merchantWorkflowRule.updateMany({ where: { id: target.id, revision: target.revision }, data: { ...data, revision: { increment: 1 } } });
      if (!changed.count) throw new AppError(409, "WORKFLOW_RULE_CHANGED", "Reload the changed notification rule.");
      saved = await tx.merchantWorkflowRule.findUniqueOrThrow({ where: { id: target.id } });
    } else saved = await tx.merchantWorkflowRule.create({ data });
    await tx.auditLog.create({ data: { userId: actor, action: "workflow.rule_saved", resource: "merchant_workflow", resourceId: saved.id, after: { trigger: spec.trigger, enabled: spec.enabled, revision: saved.revision } } });
    return ruleDto(saved);
  });
}

async function scanMerchantWorkflows(db: PrismaClient, now: Date, onlyRuleId?: string) {
  const rules = await db.merchantWorkflowRule.findMany({ where: { enabled: true, ...(onlyRuleId ? { id: onlyRuleId } : {}) }, take: 30, select: { id: true } });
  let created = 0, processed = 0;
  const maxAge = 90 * day;
  const prefs = await readMerchantWorkflowPrefs(db);
  for (const rule of rules) {
    const totals = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM MerchantWorkflowRule WHERE id = ${rule.id} FOR UPDATE`;
      const row = await tx.merchantWorkflowRule.findUnique({ where: { id: rule.id } });
      const spec = ruleSchema.safeParse(row?.spec);
      if (!row?.enabled || !spec.success) return { created: 0, processed: 0 };
      const items = await readSources(tx, spec.data, row, now);
      const inbox = prefs.inbox && spec.data.channel !== "EMAIL_PREVIEW";
      const email = prefs.emailPreview && spec.data.channel !== "INBOX";
      const batch = !inbox && !email ? [] : items.filter(item => item.matched).map(item => {
        const rendered = renderNotification(prefs, spec.data, item);
        return { ruleId: row.id, sourceKey: item.id, trigger: spec.data.trigger, subject: rendered.subject, message: rendered.message,
          ...(email ? { email: { from: rendered.from, sender: rendered.sender, replyTo: rendered.replyTo, recipient: rendered.recipient, inbox, delivery: "LOCAL_PREVIEW" } } : {}),
        };
      });
      const created = batch.length ? (await tx.merchantWorkflowEvent.createMany({ data: batch, skipDuplicates: true })).count : 0;
      const last = items.at(-1);
      if (last) await tx.merchantWorkflowRule.update({ where: { id: row.id }, data: { cursorAt: last.createdAt, cursorId: last.id } });
      return { created, processed: items.length };
    }, { isolationLevel: "ReadCommitted" });
    created += totals.created;
    processed += totals.processed;
  }
  if (!onlyRuleId) {
    const createdAt = { lt: new Date(now.getTime() - maxAge) };
    await db.merchantWorkflowEvent.deleteMany({ where: { createdAt } });
    await db.auditLog.deleteMany({ where: { action: scanHistory, createdAt } });
  }
  return { created, processed, rules: rules.length };
}

export async function runMerchantWorkflows(db: PrismaClient, now = new Date(), onlyRuleId?: string, mode: "MANUAL" | "WORKER" = "WORKER", actorId?: string) {
  const started = Date.now();
  try {
    const result = await scanMerchantWorkflows(db, now, onlyRuleId);
    if (!onlyRuleId && (mode === "MANUAL" || result.processed > 0)) {
      await db.auditLog.create({ data: { userId: actorId, action: scanHistory, resource: "merchant_workflow", after: { ...result, mode, status: "SUCCEEDED", durationMs: Date.now() - started } } });
    }
    return result;
  } catch (error) {
    if (!onlyRuleId) await db.auditLog.create({ data: { userId: actorId, action: scanHistory, resource: "merchant_workflow", after: { mode, status: "FAILED", code: "WORKFLOW_SCAN_FAILED", durationMs: Date.now() - started } } }).catch(() => {});
    throw error;
  }
}

const runDetails = z.object({ status: z.enum(["SUCCEEDED", "FAILED"]), mode: z.enum(["MANUAL", "WORKER"]),
  durationMs: z.number().int().nonnegative(), created: z.number().int().nonnegative().optional(),
  processed: z.number().int().nonnegative().optional(), rules: z.number().int().nonnegative().optional(), code: z.literal("WORKFLOW_SCAN_FAILED").optional(),
});
export function registerMerchantWorkflows(app: express.Express, settings: WorkflowAccess) {
  const { auth, limiter } = settings, path = "/api/v1/admin/merchant-workflows";
  const access = (req: express.Request) => requireWorkflowDb(settings, req);
  const read = authorize("settings:read"), edit = authorize("settings:update");
  const send = (res: express.Response, data: unknown) => res.json({ success: true, data });
  app.get(path, auth, read, limiter(30, 60_000), async (req, res) => {
    const db = access(req);
    const [preferences, rows, events, audit] = await Promise.all([readMerchantWorkflowPrefs(db),
      db.merchantWorkflowRule.findMany({ orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 30 }),
      db.merchantWorkflowEvent.findMany({ orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 60,
        select: { id: true, subject: true, message: true, email: true, createdAt: true, trigger: true } }),
      db.auditLog.findMany({ where: { action: scanHistory, resource: "merchant_workflow" }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 40, select: { id: true, createdAt: true, after: true } }),
    ]);
    const runs = audit.flatMap(row => { const parsed = runDetails.safeParse(row.after); return parsed.success ? [{ ...parsed.data, id: row.id, createdAt: row.createdAt }] : []; });
    return send(res, { preferences, rules: rows.map(ruleDto), events, runs, triggerOptions: configs });
  });
  app.put(`${path}/preferences`, auth, edit, limiter(10, 60_000), validate(prefsSchema), async (req, res) =>
    send(res, await writePrefs(access(req), req.body, req.principal!.sub)));
  app.post(`${path}/preview`, auth, edit, limiter(25, 60_000), validate(prefsSchema), async (req, res) => {
    access(req);
    return send(res, renderNotification(req.body, { name: "Sample rule", trigger: "INVENTORY", event: "LOW_STOCK", enabled: true, channel: "BOTH" }, { event: "LOW_STOCK", quantity: 4 }));
  });
  app.post(`${path}/rules`, auth, edit, limiter(15, 60_000), validate(ruleSchema), async (req, res) =>
    send(res, await saveMerchantWorkflowRule(access(req), req.body, req.principal!.sub)));
  app.put(`${path}/rules/:id`, auth, edit, limiter(15, 60_000), validate(ruleIdPath, "params"), validate(ruleUpdate), async (req, res) =>
    send(res, await saveMerchantWorkflowRule(access(req), req.body.rule, req.principal!.sub, { id: String(req.params.id), revision: req.body.revision })));
  app.delete(`${path}/rules/:id`, auth, edit, limiter(10, 60_000), validate(ruleIdPath, "params"), async (req, res) => {
    const removed = await access(req).$transaction(async tx => {
      const result = await tx.merchantWorkflowRule.deleteMany({ where: { id: String(req.params.id), enabled: false } });
      if (!result.count) throw new AppError(409, "WORKFLOW_RULE_ACTIVE", "Disable the rule before removing it and its notification history.");
      await tx.auditLog.create({ data: { userId: req.principal!.sub, action: "workflow.rule_removed", resource: "merchant_workflow", resourceId: String(req.params.id) } });
      return { removed: true };
    });
    return send(res, removed);
  });
  app.post(`${path}/scan`, auth, edit, limiter(6, 60_000), async (req, res) =>
    send(res, await runMerchantWorkflows(access(req), new Date(), undefined, "MANUAL", req.principal!.sub)));
}

export function startMerchantWorkflowWorker(db: PrismaClient | undefined, environment: string, databaseUrl: string) {
  if (!db || !localCampaignsAllowed(environment, databaseUrl)) return async () => {};
  let pending: Promise<unknown> | undefined;
  const scan = () => {
    if (!pending) pending = runMerchantWorkflows(db).catch(() => console.warn("Local workflow scan could not complete"))
      .finally(() => { pending = undefined; });
  };
  const timer = setInterval(scan, 60_000);
  timer.unref();
  scan();
  return async () => { clearInterval(timer); await pending; };
}
