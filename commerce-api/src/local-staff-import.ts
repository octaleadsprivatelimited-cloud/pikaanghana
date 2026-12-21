import { createHash, randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { isStoreAdminEmail } from "./auth-policy.js";
import { AppError } from "./errors.js";
import { staffCsvColumns, staffCsvMaxBytes, staffCsvMaxRows, type StaffImportPreview, type StaffImportResult } from "./local-staff-contract.js";
import { customRolePrefix, inviteStaffRecord, staffExpiry, staffInviteSchema } from "./local-staff.js";
import { csvCellInput, readValidatedCsv } from "./spreadsheet-csv.js";

export const staffImportPreviewSchema = z.object({ csv: z.string().min(1).max(staffCsvMaxBytes) }).strict();
export const staffImportApplySchema = staffImportPreviewSchema.extend({ previewId: z.uuid(), confirmed: z.literal(true) });
const previewDuration = 15 * 60_000;
const receiptDuration = 24 * 60 * 60_000;
const keyFor = (id: string) => `staff-import-preview:${id}`;
const fingerprint = (csv: string) => createHash("sha256").update(csv, "utf8").digest("hex");
const previewEntry = z.object({ actor: z.uuid(), fingerprint: z.string().length(64), validUntil: z.number(), invitationIds: z.array(z.uuid()).optional() });
type Invite = z.infer<typeof staffInviteSchema>;

function checkedCsv(csv: string) {
  const body = readValidatedCsv(csv, { maxBytes: staffCsvMaxBytes, maxRows: staffCsvMaxRows, namespace: "STAFF", columns: [...staffCsvColumns], entity: "staff invitation" });
  const rows: Array<{ number: number; parsed: Invite; role: string }> = [];
  const issues: StaffImportPreview["issues"] = [];
  const emails = new Set<string>();
  for (const entry of body) {
    if (entry.cells.length !== staffCsvColumns.length) {
      issues.push({ row: entry.number, message: `Expected ${staffCsvColumns.length} columns.` });
      continue;
    }
    const [email, displayName, department, designation, phone, role, expiry, networks, passkey] = entry.cells.map(value => csvCellInput(value).trim()) as [
      string, string, string, string, string, string, string, string, string,
    ];
    const result = staffInviteSchema.safeParse({ email, displayName, department, designation, phone,
      role: role.startsWith("custom:") ? { id: role.slice(7) } : { preset: role },
      expiresAt: expiry || null, allowedCidrs: networks ? networks.split(";").map(value => value.trim()) : [],
      requirePasskey: passkey.toLowerCase() === "true" ? true : !passkey || passkey.toLowerCase() === "false" ? false : null, confirmed: true });
    if (!result.success) {
      const field = result.error.issues[0]?.path.join(".") || "fields";
      issues.push({ row: entry.number, message: `Check ${field} against the invitation template.` });
      continue;
    }
    const { data } = result;
    if (isStoreAdminEmail(data.email) || emails.has(data.email)) {
      issues.push({ row: entry.number, message: "This email is reserved or already appears in the file." });
      continue;
    }
    emails.add(data.email);
    try { staffExpiry(data.expiresAt); } catch {
      issues.push({ row: entry.number, message: "The expiry must be within the next 366 days." });
      continue;
    }
    rows.push({ number: entry.number, parsed: data, role });
  }
  if (!rows.length && !issues.length) issues.push({ row: 2, message: "Add at least one invitation below the header." });
  return { rows, issues };
}

async function plan(db: Prisma.TransactionClient, csv: string) {
  const { rows, issues } = checkedCsv(csv);
  const emails = rows.map(row => row.parsed.email);
  const roleIds = rows.flatMap(row => "id" in row.parsed.role ? [row.parsed.role.id] : []);
  const [people, members, roles] = await Promise.all([
    db.user.findMany({ where: { email: { in: emails } }, select: { email: true } }),
    db.localStaffMember.findMany({ where: { email: { in: emails } }, select: { email: true } }),
    db.role.findMany({ where: { id: { in: roleIds }, name: { startsWith: customRolePrefix } }, select: { id: true, name: true } }),
  ]);
  const taken = new Set([...people, ...members].map(row => row.email?.toLowerCase()));
  const roleNames = new Map(roles.map(row => [row.id, row.name.slice(customRolePrefix.length)]));
  for (const row of rows) {
    if (taken.has(row.parsed.email)) issues.push({ row: row.number, message: "This email already has an account or staff invitation." });
    if ("id" in row.parsed.role && !roleNames.has(row.parsed.role.id)) issues.push({ row: row.number, message: "This custom role is unavailable." });
  }
  return { rows, issues: issues.sort((a, b) => a.row - b.row), roleNames };
}

export async function previewStaffImport(db: PrismaClient, actor: string, csv: string): Promise<StaffImportPreview> {
  const planned = await plan(db, csv);
  const validUntil = Date.now() + previewDuration;
  const previewId = planned.issues.length ? null : randomUUID();
  if (previewId) {
    const receiptCutoff = new Date(Date.now() - receiptDuration);
    await db.setting.deleteMany({ where: { key: { startsWith: "staff-import-preview:" }, updatedAt: { lt: receiptCutoff } } });
    await db.setting.create({ data: { key: keyFor(previewId), value: { actor, fingerprint: fingerprint(csv), validUntil } } });
  }
  return {
    previewId, validUntil: previewId ? new Date(validUntil).toISOString() : null, issues: planned.issues,
    rows: planned.rows.map(({ number, parsed, role }) => ({ number, email: parsed.email, displayName: parsed.displayName,
      role: "id" in parsed.role ? planned.roleNames.get(parsed.role.id) ?? role : role,
      expiresAt: parsed.expiresAt ?? null, restrictedNetwork: Boolean(parsed.allowedCidrs?.length), requirePasskey: parsed.requirePasskey ?? false })),
  };
}

export async function applyStaffImport(db: PrismaClient, actor: string, input: z.infer<typeof staffImportApplySchema>): Promise<StaffImportResult> {
  try {
    return await db.$transaction(async tx => {
      const key = keyFor(input.previewId);
      await tx.$queryRaw`SELECT \`key\` FROM Setting WHERE \`key\` = ${key} FOR UPDATE`;
      const current = await tx.setting.findUnique({ where: { key }, select: { value: true } });
      const saved = previewEntry.safeParse(current?.value);
      if (!saved.success || saved.data.actor !== actor || saved.data.fingerprint !== fingerprint(input.csv))
        throw new AppError(409, "STAFF_IMPORT_PREVIEW_REQUIRED", "Preview this exact CSV before applying it.");
      const { validUntil, invitationIds: prior } = saved.data;
      if (prior) return { count: prior.length, invitationIds: prior, replay: true };
      if (validUntil <= Date.now()) throw new AppError(409, "STAFF_IMPORT_PREVIEW_EXPIRED", "Preview the file again before applying it.");
      const { rows, issues } = await plan(tx, input.csv);
      if (issues.length) throw new AppError(409, "STAFF_IMPORT_CHANGED", "Staff records changed since the preview. Start a new preview.", { issues });
      const invitationIds: string[] = [];
      for (const { parsed } of [...rows].sort((a, b) => a.parsed.email.localeCompare(b.parsed.email)))
        invitationIds.push((await inviteStaffRecord(tx, actor, parsed)).id);
      await tx.setting.update({ where: { key }, data: { value: { ...saved.data, invitationIds } } });
      await tx.auditLog.create({ data: { userId: actor, action: "staff.imported", resource: "local_staff", resourceId: input.previewId, after: { count: invitationIds.length } } });
      return { count: invitationIds.length, invitationIds, replay: false };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 20_000 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2002" || error.code === "P2034"))
      throw new AppError(409, "STAFF_IMPORT_CHANGED", "Staff records changed since the preview. Start a new preview.");
    throw error;
  }
}
