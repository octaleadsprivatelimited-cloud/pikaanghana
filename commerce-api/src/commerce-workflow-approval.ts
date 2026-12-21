import { createHash } from "node:crypto";
import type { CommerceWorkflowApproval, Prisma, PrismaClient } from "@prisma/client";
import type express from "express";
import type { Logger } from "pino";
import { z } from "zod";
import { AppError } from "./errors.js";
import { localCampaignsAllowed } from "./local-campaigns.js";
import { approvalKinds, approvalOperations, type ApprovalKind, type ApprovalOperation } from "./commerce-workflow-contract.js";
import { authorize, type Principal } from "./security.js";
import { validate } from "./validate.js";

const policyKey = "commerce:local-approval-policy";
const approvalWindow = 86_400_000;
const approvalIdPath = z.object({ id: z.uuid() }).strict();
const approvalPolicy = z.object({ revision: z.number().int().nonnegative(), kinds: z.array(z.enum(approvalKinds)).max(approvalKinds.length) }).strict()
  .refine(value => new Set(value.kinds).size === value.kinds.length, "List each category once.");
const decision = z.object({ action: z.enum(["APPROVE", "REJECT", "WITHDRAW"]), note: z.string().trim().min(3).max(500) }).strict();
const jsonValue = (value: unknown) => JSON.parse(JSON.stringify(value ?? {})) as Prisma.InputJsonValue;

export type WorkflowAccess = {
  db?: PrismaClient;
  environment: string;
  databaseUrl: string;
  auth: express.RequestHandler;
  limiter: (limit: number, duration: number) => express.RequestHandler;
};
export const workflowDb = (setting: WorkflowAccess, req: express.Request) => setting.db && localCampaignsAllowed(setting.environment, setting.databaseUrl, req.hostname) ? setting.db : undefined;
export const requireWorkflowDb = (setting: WorkflowAccess, req: express.Request) => {
  const db = workflowDb(setting, req);
  if (!db) throw new AppError(404, "WORKFLOW_UNAVAILABLE", "The local workflow workspace is unavailable.");
  return db;
};
const money = (value: unknown) => Math.round(Number(value) * 100);
const owns = (user: Principal, permissions: readonly string[]) => user.permissions.includes("*") || permissions.every(key => user.permissions.includes(key));
const mayReview = (user: Principal, operation: ApprovalOperation) => owns(user, ["workflow:approve", ...approvalOperations[operation].permissions]);
function digest(value: unknown) {
  const serialized = JSON.stringify(value, (_key, entry) => entry && typeof entry === "object" && !Array.isArray(entry)
    ? Object.fromEntries(Object.keys(entry).sort().map(key => [key, entry[key]])) : entry);
  return createHash("sha256").update(serialized).digest("hex");
}

async function readPolicy(db: Prisma.TransactionClient) {
  const row = await db.setting.findUnique({ where: { key: policyKey }, select: { value: true } });
  const parsed = approvalPolicy.safeParse(row?.value);
  return parsed.success ? parsed.data : { revision: 0, kinds: [] as ApprovalKind[] };
}
export async function readWorkflowCouponRevision(db: Prisma.TransactionClient, code: string) {
  const current = await db.coupon.findUnique({ where: { code } });
  return current ? digest(current) : "new";
}
type Proposal = { target: string; revision: string; kinds: ApprovalKind[] };
type ProposedVariant = { id?: string; sku: string; price: number; mrp: number };
async function getProposal(db: PrismaClient, operation: ApprovalOperation, req: express.Request): Promise<Proposal> {
  const body = req.body, id = String(req.params.id || req.params.variantId || req.params.slug || "");
  switch (operation) {
    case "CREATE_PRODUCT":
      return { target: String(body.slug), revision: "new", kinds: body.status === "ACTIVE" ? ["PRODUCT"] : [] };
    case "UPDATE_PRODUCT": {
      const current = await db.product.findUnique({ where: { id }, select: { status: true, storefrontEnabled: true, publishAt: true, updatedAt: true,
        variants: { select: { id: true, sku: true, price: true, mrp: true } } } });
      if (!current) return { target: id, revision: "missing", kinds: [] };
      if (body.expectedUpdatedAt && Date.parse(body.expectedUpdatedAt) !== current.updatedAt.getTime())
        throw new AppError(409, "CATALOG_CHANGED", "This product changed. Reopen it before submitting it for approval.");
      const product = body.status === "ACTIVE" && (!current.storefrontEnabled && body.storefrontEnabled === true || current.status !== "ACTIVE"
        || body.publishAt !== undefined && (body.publishAt ? Date.parse(body.publishAt) : null) !== (current.publishAt?.getTime() ?? null));
      const price = (body.variants as ProposedVariant[]).some(variant => {
        const prior = current.variants.find(candidate => variant.id ? candidate.id === variant.id : candidate.sku.toLowerCase() === variant.sku.toLowerCase());
        return !prior || money(prior.price) !== money(variant.price) || money(prior.mrp) !== money(variant.mrp);
      });
      return { target: id, revision: current.updatedAt.toISOString(), kinds: [...(product ? ["PRODUCT" as const] : []), ...(price ? ["PRICE" as const] : [])] };
    }
    case "BULK_PRODUCTS": {
      if (body.status !== "ACTIVE") return { target: "catalog", revision: "", kinds: [] };
      const rows = await db.product.findMany({ where: { id: { in: (body.products as { id: string }[]).map(product => product.id) } }, select: { id: true, updatedAt: true }, orderBy: { id: "asc" } });
      return { target: "catalog", revision: digest(rows), kinds: ["PRODUCT"] };
    }
    case "IMPORT_PRODUCTS":
      return { target: "catalog-csv", revision: "validated-preview", kinds: body.previewToken ? ["PRODUCT", "PRICE"] : [] };
    case "COUPON": {
      return { target: body.code, revision: await readWorkflowCouponRevision(db, body.code), kinds: body.enabled ? ["DISCOUNT"] : [] };
    }
    case "COUPON_BATCH":
      return { target: String(body.requestId), revision: "new", kinds: body.rule.enabled ? ["DISCOUNT"] : [] };
    case "AUTOMATIC_OFFERS":
      return { target: "automatic-offers", revision: String(body.revision), kinds: ["DISCOUNT"] };
    case "INVENTORY_ADJUST":
    case "INVENTORY_COUNT": {
      const current = await db.inventory.findUnique({ where: { variantId: id }, select: { version: true } });
      return { target: id, revision: String(current?.version ?? "missing"), kinds: ["INVENTORY"] };
    }
    case "CAMPAIGN_STATE":
      return { target: id, revision: String(body.revision), kinds: body.action === "PAUSE" ? [] : ["CAMPAIGN"] };
    case "PAGE_PUBLICATION":
      return { target: id, revision: String(body.revision), kinds: ["publish", "schedule"].includes(body.action) ? ["CONTENT"] : [] };
    case "TRANSLATION_PUBLICATION":
      return { target: [req.params.kind, req.params.key, req.params.language].map(String).join("/"),
        revision: String(body.revision), kinds: body.action === "publish" ? ["CONTENT"] : [] };
    case "THEME_PUBLICATION":
      return { target: "store theme", revision: String(body.revision), kinds: body.action === "publish" ? ["CONTENT"] : [] };
  }
}

const requiresApproval = (status: string, id: string) => new AppError(409, "WORKFLOW_APPROVAL_REQUIRED",
  status === "APPROVED" ? "This change is approved. Apply it from the local approvals queue." :
  status === "PENDING" ? "This change is in the local approvals queue for a separate reviewer." :
  "This change is being applied. Check its status in the local approvals queue.", { id, status });
const staleApproval = () => new AppError(409, "WORKFLOW_APPROVAL_STALE", "The approved change no longer matches this request or the current record.");

function requestHeaders(req: express.Request) {
  return Object.fromEntries(["Idempotency-Key", "If-None-Match"].flatMap(key => {
    const value = req.get(key);
    return value && value.length <= 120 ? [[key, value]] : [];
  }));
}

export function checkCommerceApproval(setting: WorkflowAccess, operation: ApprovalOperation): express.RequestHandler {
  return async (req, res, next) => {
    // Apply enabled policies on every request to this local database. The
    // request hostname controls console exposure, never enforcement.
    const db = localCampaignsAllowed(setting.environment, setting.databaseUrl) ? setting.db : undefined;
    if (!db) return next();
    const submittedId = req.get("X-Workflow-Approval");
    const policy = await readPolicy(db);
    if (!policy.kinds.length && !submittedId) return next();
    const proposal = await getProposal(db, operation, req);
    const kinds = proposal.kinds.filter(kind => policy.kinds.includes(kind));
    if (!kinds.length && !submittedId) return next();
    const actor = req.principal!;
    const body = jsonValue(req.body), headers = requestHeaders(req);
    const key = digest({ operation, target: proposal.target, revision: proposal.revision, body, headers });
    const at = new Date();
    if (submittedId) {
      if (!z.uuid().safeParse(submittedId).success) throw staleApproval();
      const claimed = await db.$transaction(async tx => {
        const current = await tx.commerceWorkflowApproval.findUnique({ where: { id: submittedId } });
        if (!current || current.requesterId !== actor.sub || current.key !== key ||
            current.status !== "APPROVED" || current.expiresAt <= at || kinds.some(kind => !(current.categories as ApprovalKind[]).includes(kind))) throw staleApproval();
        const result = await tx.commerceWorkflowApproval.updateMany({ where: { id: submittedId, status: "APPROVED" }, data: { status: "APPLYING" } });
        if (!result.count) throw staleApproval();
        await tx.auditLog.create({ data: { userId: actor.sub, action: "workflow.applying", resource: "workflow_approval", resourceId: current.id, after: { operation } } });
        return current;
      });
      let resultRecorded = false;
      const recordResult = (status: string) => {
        if (resultRecorded) return;
        resultRecorded = true;
        void db.$transaction(async tx => {
          const updated = await tx.commerceWorkflowApproval.updateMany({ where: { id: claimed.id, status: "APPLYING" }, data: { status, ...(status === "FAILED" ? { slot: null } : {}) } });
          if (updated.count) await tx.auditLog.create({ data: { userId: actor.sub, action: "workflow.apply_result", resource: "workflow_approval", resourceId: claimed.id, after: { operation, status } } });
        }).catch(error => (req as typeof req & { log?: Logger }).log?.error({ name: error instanceof Error ? error.name : "Error" }, "Workflow apply result could not be recorded"));
      };
      res.once("finish", () => recordResult(res.statusCode < 300 ? "APPLIED" : res.statusCode < 500 ? "FAILED" : "REVIEW"));
      res.once("close", () => recordResult("REVIEW"));
      if (operation === "UPDATE_PRODUCT") req.body.expectedUpdatedAt ||= proposal.revision;
      if (operation === "INVENTORY_ADJUST") res.locals.approvedInventoryVersion = Number(proposal.revision);
      if (operation === "COUPON") res.locals.approvedCouponRevision = proposal.revision;
      return next();
    }
    // Draft creation and moving back to an unpublished state remain available.
    const slot = digest({ actor: actor.sub, key });
    const prior = await db.commerceWorkflowApproval.findUnique({ where: { slot } });
    if (prior && (prior.expiresAt > at || ["APPLYING", "REVIEW", "APPLIED"].includes(prior.status))) throw requiresApproval(prior.status, prior.id);
    if (Buffer.byteLength(JSON.stringify(body)) > 850_000) throw new AppError(413, "WORKFLOW_PROPOSAL_TOO_LARGE", "Use a smaller batch for approval.");
    if (operation === "IMPORT_PRODUCTS") throw new AppError(409, "WORKFLOW_CSV_REQUIRES_MANUAL_EDIT", "This store requires catalog approval. Use the product editor to submit changes for review.");
    const submitted = await db.$transaction(async tx => {
      if (prior) await tx.commerceWorkflowApproval.updateMany({ where: { id: prior.id, slot }, data: { status: "EXPIRED", slot: null } });
      const record = await tx.commerceWorkflowApproval.create({ data: { slot, key, body, headers, operation, requesterId: actor.sub, status: "PENDING",
        target: proposal.target, revision: proposal.revision, categories: kinds, expiresAt: new Date(at.getTime() + approvalWindow) } });
      await tx.auditLog.create({ data: { userId: actor.sub, action: "workflow.submitted", resource: "workflow_approval", resourceId: record.id, after: { operation, kinds } } });
      return record;
    }).catch(async error => {
      const duplicate = await db.commerceWorkflowApproval.findUnique({ where: { slot } });
      if (duplicate) return duplicate;
      throw error;
    });
    throw requiresApproval(submitted.status, submitted.id);
  };
}

function approvalSummary(row: CommerceWorkflowApproval, actor: Principal) {
  const op = row.operation as ApprovalOperation;
  return { id: row.id, operation: op, target: row.target, categories: row.categories, status: row.status, note: row.note,
    createdAt: row.createdAt, expiresAt: row.expiresAt, requester: row.requesterId === actor.sub,
    mayReview: row.requesterId !== actor.sub && mayReview(actor, op), mayApply: row.requesterId === actor.sub && owns(actor, approvalOperations[op].permissions),
  };
}

const staffOnly: express.RequestHandler = (req, _res, next) => req.principal?.role === "CUSTOMER"
  ? next(new AppError(403, "FORBIDDEN", "This workspace requires staff access.")) : next();

export function registerCommerceApprovals(app: express.Express, settings: WorkflowAccess) {
  const { auth, limiter } = settings;
  const access = (req: express.Request) => requireWorkflowDb(settings, req);
  const path = "/api/v1/admin/workflow-approvals";
  app.get(`${path}/policy`, auth, authorize("settings:read"), async (req, res) =>
    res.json({ success: true, data: await readPolicy(access(req)) }));
  app.put(`${path}/policy`, auth, authorize("*"), limiter(15, 60_000), validate(approvalPolicy), async (req, res) => {
    const saved = await access(req).$transaction(async tx => {
      await tx.$executeRaw`INSERT INTO Setting (\`key\`, value, encrypted, updatedAt) VALUES (${policyKey}, '{}', false, NOW(3)) ON DUPLICATE KEY UPDATE \`key\` = \`key\``;
      await tx.$queryRaw`SELECT \`key\` FROM Setting WHERE \`key\` = ${policyKey} FOR UPDATE`;
      const previous = await readPolicy(tx);
      if (previous.revision !== req.body.revision) throw new AppError(409, "WORKFLOW_POLICY_CHANGED", "Reload the changed approval settings.");
      const value = { revision: previous.revision + 1, kinds: req.body.kinds as ApprovalKind[] };
      await tx.setting.update({ where: { key: policyKey }, data: { value } });
      await tx.auditLog.create({ data: { userId: req.principal!.sub, action: "workflow.policy_updated", resource: "workflow_approval", after: value } });
      return value;
    });
    return res.json({ success: true, data: saved });
  });
  app.get(path, auth, staffOnly, limiter(60, 60_000), async (req, res) => {
    const actor = req.principal!;
    const reviewable = (Object.keys(approvalOperations) as ApprovalOperation[]).filter(op => mayReview(actor, op));
    const database = access(req);
    const visibility = { OR: [{ requesterId: actor.sub }, { operation: { in: reviewable } }] };
    const orderBy = [{ createdAt: "desc" as const }, { id: "desc" as const }];
    const pending = await database.commerceWorkflowApproval.findMany({
      where: { ...visibility, status: { in: ["PENDING", "APPROVED", "APPLYING", "REVIEW"] }, expiresAt: { gt: new Date() } }, take: 40, orderBy,
    });
    const history = await database.commerceWorkflowApproval.findMany({ where: { ...visibility, id: { notIn: pending.map(row => row.id) } }, take: 20, orderBy });
    return res.json({ success: true, data: [...pending, ...history].map(row => approvalSummary(row, actor)) });
  });
  app.get(`${path}/:id`, auth, staffOnly, validate(approvalIdPath, "params"), async (req, res) => {
    const actor = req.principal!;
    const row = await access(req).commerceWorkflowApproval.findUnique({ where: { id: String(req.params.id) } });
    if (!row || row.requesterId !== actor.sub && !mayReview(actor, row.operation as ApprovalOperation)) throw new AppError(404, "WORKFLOW_APPROVAL_NOT_FOUND", "This approval is unavailable.");
    if (row.requesterId === actor.sub && !owns(actor, approvalOperations[row.operation as ApprovalOperation].permissions)) throw new AppError(403, "FORBIDDEN", "Access to the original operation is required.");
    return res.json({ success: true, data: { ...approvalSummary(row, actor), body: row.body, headers: row.headers } });
  });
  app.post(`${path}/:id/decision`, auth, staffOnly, limiter(25, 60_000), validate(approvalIdPath, "params"), validate(decision), async (req, res) => {
    const actor = req.principal!, id = String(req.params.id), { action, note } = req.body;
    const row = await access(req).$transaction(async tx => {
      const current = await tx.commerceWorkflowApproval.findUnique({ where: { id } });
      if (!current) throw new AppError(404, "WORKFLOW_APPROVAL_NOT_FOUND", "This approval is unavailable.");
      const withdraw = action === "WITHDRAW";
      if (withdraw ? current.requesterId !== actor.sub : current.requesterId === actor.sub || !mayReview(actor, current.operation as ApprovalOperation)) {
        throw new AppError(403, "WORKFLOW_INDEPENDENT_REVIEW", "Approval decisions require a different reviewer with access to this operation.");
      }
      const status = withdraw ? "WITHDRAWN" : action === "APPROVE" ? "APPROVED" : "REJECTED";
      const changed = await tx.commerceWorkflowApproval.updateMany({ where: { id, status: withdraw ? { in: ["PENDING", "APPROVED"] } : "PENDING", expiresAt: { gt: new Date() } },
        data: { status, note, ...(withdraw ? {} : { reviewerId: actor.sub }), ...(status === "APPROVED" ? {} : { slot: null }) } });
      if (!changed.count) throw staleApproval();
      await tx.auditLog.create({ data: { userId: actor.sub, action: "workflow.decided", resource: "workflow_approval", resourceId: id, after: { status } } });
      return tx.commerceWorkflowApproval.findUniqueOrThrow({ where: { id } });
    });
    return res.json({ success: true, data: approvalSummary(row, actor) });
  });
}
