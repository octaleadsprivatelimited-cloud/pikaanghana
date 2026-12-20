import { createHmac, timingSafeEqual } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { isStoreAdminEmail } from "./auth-policy.js";
import { AppError } from "./errors.js";
import { normalizeCustomerTags } from "./admin-customer-operations.js";
import { csvCellInput, readValidatedCsv, spreadsheetCsvCell } from "./spreadsheet-csv.js";
import { customerMetafieldsSchema as customerMetafields, mobileNumber } from "./schemas.js";

export const customerName = z.string().trim().min(2).max(100).refine(value => !/[\u0000-\u001f\u007f]/.test(value), "Enter a name without control characters.");
const customerEmail = z.string().trim().toLowerCase().pipe(z.email().max(254)).refine(value => !isStoreAdminEmail(value), "Enter a customer email address.");
const tag = z.string().trim().min(1).max(40);
const groupFilters = z.object({
  search: z.string().trim().max(200).optional(),
  segment: z.enum(["NEW", "REPEAT", "HIGH_VALUE", "AT_RISK", "INACTIVE", "ABANDONED_CART"]).optional(),
  tag: tag.optional(),
  status: z.enum(["ACTIVE", "DISABLED"]).optional(),
  marketing: z.enum(["SUBSCRIBED", "NOT_SUBSCRIBED"]).optional(),
}).strict().refine(filters => Object.values(filters).some(Boolean), "Select at least one filter.");

export const customerGroupInput = z.object({ name: z.string().trim().min(2).max(80), filters: groupFilters }).strict();
export const createCustomerInput = z.object({ name: customerName, email: customerEmail, contactMobile: mobileNumber.nullable().optional() }).strict();
export const removeCustomerInput = z.object({ confirmationEmail: customerEmail }).strict();
export const mergeCustomerInput = removeCustomerInput.extend({ targetEmail: customerEmail }).strict();

type DbWriter = Prisma.TransactionClient;
async function lockUsers(tx: DbWriter, ids: string[]) {
  await tx.$queryRaw`SELECT id FROM \`User\` WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
}

function handleUnique(error: unknown, message: string): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
    throw new AppError(409, "CUSTOMER_RECORD_CONFLICT", message);
  throw error;
}

export async function createAdminCustomer(db: PrismaClient, actorId: string, input: z.infer<typeof createCustomerInput>) {
  try {
    return await db.$transaction(async tx => {
      const user = await tx.user.create({ data: { ...input, role: "CUSTOMER" }, select: { id: true } });
      await tx.auditLog.create({ data: { userId: actorId, action: "customer.created", resource: "customer", resourceId: user.id } });
      return user;
    });
  } catch (error) { handleUnique(error, "A record already uses this email address."); }
}

export async function listCustomerGroups(db: PrismaClient) {
  const groups = await db.customerGroup.findMany({ take: 101, orderBy: [{ name: "asc" }, { id: "asc" }] });
  return groups.slice(0, 100);
}
export async function saveCustomerGroup(db: PrismaClient, actorId: string, input: z.infer<typeof customerGroupInput>) {
  try {
    return await db.$transaction(async tx => {
      const latest = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM \`CustomerGroup\` ORDER BY id LIMIT 101 FOR UPDATE`;
      if (latest.length >= 100) throw new AppError(409, "CUSTOMER_GROUP_LIMIT", "Keep at most 100 saved customer groups.");
      const group = await tx.customerGroup.create({ data: input });
      await tx.auditLog.create({ data: { userId: actorId, action: "customer_group.created", resource: "customer_group", resourceId: group.id } });
      return group;
    }, { isolationLevel: "Serializable" });
  } catch (error) { handleUnique(error, "A customer group already has this name."); }
}
export async function removeCustomerGroup(db: PrismaClient, actorId: string, id: string) {
  return db.$transaction(async tx => {
    if (!(await tx.customerGroup.deleteMany({ where: { id } })).count)
      throw new AppError(404, "CUSTOMER_GROUP_NOT_FOUND", "Customer group not found.");
    await tx.auditLog.create({ data: { userId: actorId, action: "customer_group.deleted", resource: "customer_group", resourceId: id } });
    return { deleted: true };
  });
}

/** A staff merge can transfer admin-entered contact data from an unclaimed duplicate. */
export async function resolveUnclaimedCustomer(db: PrismaClient, actorId: string, sourceId: string, confirmationEmail: string, targetEmail?: string) {
  return db.$transaction(async tx => {
    const target = targetEmail ? await tx.user.findFirst({ where: { email: targetEmail, role: "CUSTOMER" }, select: { id: true } }) : null;
    if (targetEmail && (!target || target.id === sourceId)) throw new AppError(422, "CUSTOMER_MERGE_TARGET_INVALID", "Select a different existing customer.");
    await lockUsers(tx, target ? [sourceId, target.id] : [sourceId]);
    const source = await tx.user.findFirst({ where: { id: sourceId, role: "CUSTOMER" }, include: { _count: { select: {
      orders: true, sessions: true, authIdentities: true, reviews: true, couponUsages: true, returnRequests: true,
      supportTickets: true, supportMessages: true, notifications: true, addresses: true, carts: true, wishlistItems: true, roleAssignments: true,
    } } } });
    if (!source) throw new AppError(404, "CUSTOMER_NOT_FOUND", "Customer not found.");
    if (source.email?.toLowerCase() !== confirmationEmail)
      throw new AppError(422, "CUSTOMER_CONFIRMATION_MISMATCH", "Enter the email on the displayed customer record.");
    if (source.verifiedAt || source.mobile || source.profileImage || source.marketingConsent || source.smsMarketingConsent || await tx.wishlistShare.count({ where: { userId: sourceId } }) || Object.values(source._count).some(count => count > 0) || source.marketingConsentUpdatedAt || source.smsMarketingConsentUpdatedAt || await tx.newsletterSubscription.count({ where: { email: confirmationEmail } }))
      throw new AppError(409, "CUSTOMER_RECORD_IN_USE", "This record has activity or a verified identity. Keep it or use the customer's verified account deletion workflow.");
    if (target) {
      const destination = await tx.user.findFirst({ where: { id: target.id, role: "CUSTOMER", email: targetEmail } });
      if (!destination) throw new AppError(409, "CUSTOMER_MERGE_TARGET_CHANGED", "The destination changed. Reload and try again.");
      const tags = normalizeCustomerTags([...normalizeCustomerTags(source.tags), ...normalizeCustomerTags(destination.tags)]);
      const fields = { ...customerMetafields.parse(source.customerMetafields), ...customerMetafields.parse(destination.customerMetafields) };
      const note = [destination.note, source.note].filter(Boolean).join("\n\n");
      if (tags.length > 20 || !customerMetafields.safeParse(fields).success || note.length > 2000)
        throw new AppError(409, "CUSTOMER_MERGE_LIMIT", "The combined customer tags, custom fields, or note exceed their limit.");
      await tx.user.update({ where: { id: target.id }, data: { tags, customerMetafields: fields, note: note || null, contactMobile: destination.contactMobile || source.contactMobile } });
    }
    await tx.user.delete({ where: { id: sourceId } });
    await tx.auditLog.create({ data: { userId: actorId, action: target ? "customer.duplicate_merged" : "customer.unclaimed_deleted", resource: "customer", resourceId: sourceId, after: target ? { destinationId: target.id } : undefined } });
    return { deleted: true, destinationId: target?.id || null };
  }, { isolationLevel: "Serializable" });
}

const columns = ["email", "name", "delivery_mobile", "tags"] as const;
const csvMaxRows = 100;
const csvMaxBytes = 100 * 1024;
export const customerCsvInput = z.object({ csv: z.string().min(1).max(csvMaxBytes), previewToken: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict();

export async function exportCustomerCsv(db: PrismaClient, actorId: string, template: boolean) {
  const rows = template ? [] : await db.user.findMany({ where: { role: "CUSTOMER", email: { not: null } }, orderBy: [{ email: "asc" }, { id: "asc" }], take: 5001,
    select: { email: true, name: true, contactMobile: true, tags: true },
  });
  if (rows.length > 5000) throw new AppError(422, "CUSTOMER_EXPORT_LIMIT", "The customer CSV exceeds its 5,000-record limit.");
  if (!template) await db.auditLog.create({ data: { userId: actorId, action: "customer.csv_exported", resource: "customer", after: { count: rows.length } } });
  return "\uFEFF" + [columns.join(","), ...rows.map(row => [
    row.email || "", row.name, row.contactMobile || "", JSON.stringify(normalizeCustomerTags(row.tags)),
  ].map(spreadsheetCsvCell).join(",")), ""].join("\r\n");
}

const csvCustomer = createCustomerInput.extend({ tags: z.array(tag).max(20) });
export async function importCustomerCsv(db: PrismaClient, actorId: string, secret: string, input: z.infer<typeof customerCsvInput>) {
  const parsed = readValidatedCsv(input.csv, { maxBytes: csvMaxBytes, maxRows: csvMaxRows, namespace: "CUSTOMER", columns, entity: "customer" });
  const rows: Array<z.infer<typeof csvCustomer> & { row: number }> = [];
  const issues: Array<{ row: number; message: string }> = [];
  const emails = new Set<string>();
  for (const { cells, number: row } of parsed) {
    const [email, name, phone, tags] = cells.map(csvCellInput);
    if (cells.length !== columns.length) { issues.push({ row, message: "Provide all four columns." }); continue; }
    let tagValues: unknown;
    try { tagValues = tags?.trim() ? JSON.parse(tags) : []; } catch { issues.push({ row, message: "Tags must be a JSON list." }); continue; }
    const clean = csvCustomer.safeParse({ email, name, contactMobile: phone?.trim() || null, tags: tagValues });
    if (!clean.success) { issues.push({ row, message: clean.error.issues[0]?.message || "Invalid customer data." }); continue; }
    if (emails.has(clean.data.email)) { issues.push({ row, message: "Duplicate email in this file." }); continue; }
    emails.add(clean.data.email);
    rows.push({ row, ...clean.data, tags: normalizeCustomerTags(clean.data.tags) });
  }
  try {
    return await db.$transaction(async tx => {
      const current = await tx.user.findMany({ where: { email: { in: [...emails] } }, orderBy: { id: "asc" },
        select: { email: true, id: true, role: true, updatedAt: true },
      });
      const existing = new Map(current.map(record => [record.email?.toLowerCase(), record]));
      for (const row of rows) if (existing.get(row.email) && existing.get(row.email)!.role !== "CUSTOMER")
        issues.push({ row: row.row, message: "This email belongs to a staff record." });
      const createCount = rows.filter(row => !existing.has(row.email)).length;
      const updateCount = rows.length - createCount;
      const previewToken = createHmac("sha256", secret).update(JSON.stringify([actorId, input.csv, current])).digest("hex");
      if (!input.previewToken) return { issues, createCount, updateCount, applied: false, previewToken: issues.length ? null : previewToken };
      if (issues.length || !timingSafeEqual(Buffer.from(previewToken, "hex"), Buffer.from(input.previewToken, "hex")))
        throw new AppError(409, "CUSTOMER_CSV_STALE", "Preview the current file again before importing.");
      for (const { name, email, contactMobile, tags } of [...rows].sort((a, b) => a.email.localeCompare(b.email))) {
        const record = existing.get(email);
        if (record) {
          const update = await tx.user.updateMany({ where: { id: record.id, role: "CUSTOMER", updatedAt: record.updatedAt }, data: { name, contactMobile, tags } });
          if (update.count !== 1) throw new AppError(409, "CUSTOMER_CSV_STALE", "A customer changed. Preview the file again.");
        } else await tx.user.create({ data: { name, email, contactMobile, tags, role: "CUSTOMER" } });
      }
      await tx.auditLog.create({ data: { userId: actorId, action: "customer.csv_applied", resource: "customer", after: { createCount, updateCount } } });
      return { issues: [], createCount, updateCount, applied: true, previewToken: null };
    }, { isolationLevel: input.previewToken ? "Serializable" : "RepeatableRead" });
  } catch (error) { handleUnique(error, "A customer changed. Preview the file again."); }
}
