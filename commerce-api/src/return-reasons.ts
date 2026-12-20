import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { defaultReturnReasons, type ReturnReasonCatalog } from "./return-reason-contract.js";

export const returnReasonSettingsKey = "policy:return-reasons";
export const returnReasonCode = z.string().trim().regex(/^[A-Z][A-Z0-9_]{1,47}$/u, "Use 2–48 uppercase letters, numbers or underscores.");
const reasonSchema = z.object({
  code: returnReasonCode,
  label: z.string().trim().min(3).max(90).refine(value => !/[\x00-\x1f\x7f]/u.test(value), "Enter a single line for the reason label."),
  enabled: z.boolean(),
}).strict();

export const returnReasonCatalogSchema = z.object({
  revision: z.number().int().min(0).max(2_000_000_000),
  reasons: z.array(reasonSchema).min(1).max(30),
}).strict().refine(input => new Set(input.reasons.map(reason => reason.code)).size === input.reasons.length, {
  path: ["reasons"], message: "Reason codes must be unique.",
}).refine(input => input.reasons.some(reason => reason.enabled), {
  path: ["reasons"], message: "Keep at least one reason available.",
});

type Database = PrismaClient | Prisma.TransactionClient;
const defaultCatalog = (): ReturnReasonCatalog => ({ revision: 0, reasons: defaultReturnReasons });

function decode(value: Prisma.JsonValue): ReturnReasonCatalog {
  const catalog = returnReasonCatalogSchema.safeParse(value);
  if (!catalog.success) throw new AppError(503, "RETURN_REASON_POLICY_UNAVAILABLE", "Return reasons are temporarily unavailable.");
  return catalog.data;
}

export async function readReturnReasonCatalog(db?: Database) {
  if (!db) return defaultCatalog();
  const setting = await db.setting.findUnique({ where: { key: returnReasonSettingsKey }, select: { value: true } });
  return setting ? decode(setting.value) : defaultCatalog();
}

export async function activeReturnReasons(db?: Database) {
  const catalog = await readReturnReasonCatalog(db);
  return catalog.reasons.filter(reason => reason.enabled).map(({ code, label }) => ({ code, label }));
}

export async function saveReturnReasonCatalog(db: PrismaClient, input: ReturnReasonCatalog, actorId: string) {
  return db.$transaction(async tx => {
    await tx.setting.createMany({ data: { key: returnReasonSettingsKey, value: defaultCatalog() }, skipDuplicates: true });
    await tx.$queryRaw`SELECT \`key\` FROM \`Setting\` WHERE \`key\` = ${returnReasonSettingsKey} FOR UPDATE`;
    const current = await readReturnReasonCatalog(tx);
    if (input.revision !== current.revision)
      throw new AppError(409, "RETURN_REASON_CATALOG_CHANGED", "The reason catalog changed. Reload it before editing again.");
    const next = new Set(input.reasons.map(reason => reason.code));
    if (current.reasons.some(reason => !next.has(reason.code)))
      throw new AppError(422, "RETURN_REASON_CODE_MISSING", "Disable an existing reason to retire it.");
    const saved = { revision: current.revision + 1, reasons: input.reasons };
    await tx.setting.update({ where: { key: returnReasonSettingsKey }, data: { value: saved } });
    await tx.auditLog.create({ data: { userId: actorId, action: "return.reason_catalog_updated", resource: "return_reason_catalog", resourceId: returnReasonSettingsKey,
      before: { revision: current.revision, codes: current.reasons.filter(item => item.enabled).map(item => item.code) },
      after: { revision: saved.revision, codes: saved.reasons.filter(item => item.enabled).map(item => item.code) },
    } });
    return saved;
  }, { isolationLevel: "ReadCommitted" });
}

function makeSnapshot(options: readonly { code: string; label: string }[], code: string | undefined, details: string) {
  if (!code) return { reason: details, reasonCode: null, reasonLabel: null };
  const option = options.find(reason => reason.code === code);
  if (!option) throw new AppError(422, "RETURN_REASON_UNAVAILABLE", "Choose a return reason that is still available.");
  return { reason: `${option.label}: ${details}`, reasonCode: option.code, reasonLabel: option.label };
}

export async function snapshotReturnReason(db: Database, code: string | undefined, details: string) {
  return makeSnapshot(code ? await activeReturnReasons(db) : [], code, details);
}

export function snapshotDefaultReturnReason(code: string | undefined, details: string) {
  return makeSnapshot(defaultReturnReasons, code, details);
}
