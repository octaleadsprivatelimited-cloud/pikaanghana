import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { indiaCalendarDate } from "./store-performance.js";

const size = 20;
const membershipPrefix = "local-supplier-member:";
const evidencePrefix = "local-supplier-ack:";
const membershipSuffix = (id: string) => `:${id}`;
const assignmentKey = (userId: string, supplierId: string) => `${membershipPrefix}${userId}:${supplierId}`;
const evidence = z.object({ dispatchedBy: z.iso.date(), acknowledgedAt: z.iso.datetime(), actor: z.uuid() }).strict();
const assignment = z.object({ supplierId: z.uuid(), userId: z.uuid() }).strict();
const activeCustomer = { role: "CUSTOMER", disabledAt: null, verifiedAt: { not: null }, email: { not: null } } as const;
const syntheticEmail = /@example\.test$/iu;
const activeOrders = ["EXPECTED", "PARTIAL"];
const uuid = z.uuid();
const page = z.coerce.number().int().min(1).max(1000).default(1);
const lookup = z.string().trim().max(100).optional();
export const vendorSuppliersQuery = z.object({ q: lookup, page }).strict();
export const vendorSupplierId = z.object({ supplierId: uuid });
export const vendorAssignmentInput = z.object({ email: z.string().trim().toLowerCase().email().max(254), active: z.boolean() }).strict();
export const vendorQuery = z.object({ supplierId: uuid, page }).strict();
export const vendorOrderId = z.object({ orderId: uuid });
export const vendorAckInput = z.object({ dispatchedBy: z.iso.date(), confirmed: z.literal(true) }).strict();
type Db = Prisma.TransactionClient;
const idMissing = () => new AppError(404, "VENDOR_PURCHASE_NOT_FOUND", "The supplier purchase order is not available to this account.");
const supplierMissing = () => new AppError(404, "VENDOR_SUPPLIER_NOT_FOUND", "The supplier was not found.");
const supplierSelect = { id: true, name: true, code: true, active: true } as const;
const purchaseSelect = { id: true, supplierId: true, reference: true, status: true, createdAt: true, expectedAt: true,
  site: { select: { label: true, address: true } }, lines: { select: { quantity: true, received: true, unitCostMinor: true,
    variant: { select: { sku: true, title: true, product: { select: { name: true } } } } } } } as const;
const asDay = (date: Date) => date.toISOString().slice(0, 10);
const recordRows = (rows: { value: unknown }[]) => rows.flatMap(row => {
  const parsed = assignment.safeParse(row.value);
  return parsed.success ? [parsed.data] : [];
});
async function customerSuppliers(db: Db, userId: string) {
  const rows = await db.setting.findMany({ where: { key: { startsWith: `${membershipPrefix}${userId}:` } }, select: { value: true }, take: 100 });
  return db.warehouseSupplier.findMany({ where: { id: { in: recordRows(rows).filter(row => row.userId === userId).map(row => row.supplierId) }, active: true },
    select: { id: true, name: true, code: true }, orderBy: { name: "asc" } });
}
export async function listVendorAccounts(db: Db, query: z.infer<typeof vendorSuppliersQuery>) {
  const where = query.q ? { OR: [{ name: { contains: query.q } }, { code: { contains: query.q } }] } : {};
  const [suppliers, count] = await Promise.all([
    db.warehouseSupplier.findMany({ where, select: supplierSelect, take: size, skip: (query.page - 1) * size, orderBy: [{ name: "asc" }, { id: "asc" }] }), db.warehouseSupplier.count({ where }),
  ]);
  return { suppliers, page: query.page, pages: Math.max(1, Math.ceil(count / size)) };
}
export async function eraseLocalVendorMembership(db: Db, userId: string) {
  await db.setting.deleteMany({ where: { key: { startsWith: `${membershipPrefix}${userId}:` } } });
}
export async function listVendorAccess(db: Db, supplierId: string) {
  const supplier = await db.warehouseSupplier.findUnique({ where: { id: supplierId }, select: supplierSelect });
  if (!supplier) throw supplierMissing();
  const [records, recent] = await Promise.all([
    db.setting.findMany({ where: { key: { startsWith: membershipPrefix, endsWith: membershipSuffix(supplierId) } }, select: { value: true }, take: 50 }),
    db.warehousePurchase.findMany({ where: { supplierId }, select: { id: true, reference: true, status: true, expectedAt: true }, orderBy: { createdAt: "desc" }, take: 15 }),
  ]);
  const [accounts, acknowledgments] = await Promise.all([
    db.user.findMany({ where: { id: { in: recordRows(records).filter(row => row.supplierId === supplierId).map(row => row.userId) } },
      select: { id: true, name: true, email: true, disabledAt: true }, orderBy: { name: "asc" } }), readEvidence(db, recent.map(row => row.id)),
  ]);
  return { supplier, accounts, recent: recent.map(row => ({ ...row, expectedAt: asDay(row.expectedAt), acknowledgement: acknowledgments.get(row.id) ?? null })) };
}
export function setVendorAccess(db: PrismaClient, supplierId: string, actor: string, input: z.infer<typeof vendorAssignmentInput>) {
  return db.$transaction(async tx => {
    if (input.active && !syntheticEmail.test(input.email))
      throw new AppError(422, "VENDOR_SYNTHETIC_ACCOUNT_REQUIRED", "Use a verified @example.test account in the local supplier portal.");
    await tx.$queryRaw`SELECT id FROM \`WarehouseSupplier\` WHERE id = ${supplierId} FOR UPDATE`;
    const supplier = await tx.warehouseSupplier.findUnique({ where: { id: supplierId }, select: supplierSelect });
    if (!supplier || input.active && !supplier.active) throw supplierMissing();
    const candidate = await tx.user.findFirst({ where: { ...(input.active ? activeCustomer : {}), email: input.email }, select: { id: true } });
    if (!candidate) throw new AppError(422, "VENDOR_VERIFIED_CUSTOMER_REQUIRED", "Choose an existing verified customer email.");
    await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${candidate.id} FOR UPDATE`;
    if (input.active && !await tx.user.findFirst({ where: { id: candidate.id, ...activeCustomer }, select: { id: true } }))
      throw new AppError(422, "VENDOR_VERIFIED_CUSTOMER_REQUIRED", "Choose an existing verified customer email.");
    const key = assignmentKey(candidate.id, supplierId);
    const current = await tx.setting.findUnique({ where: { key }, select: { key: true } });
    if (input.active && !current) {
      const totals = await Promise.all([
        tx.setting.count({ where: { key: { startsWith: membershipPrefix, endsWith: membershipSuffix(supplierId) } } }),
        tx.setting.count({ where: { key: { startsWith: `${membershipPrefix}${candidate.id}:` } } }),
      ]);
      if (totals[0] >= 50 || totals[1] >= 100) throw new AppError(422, "VENDOR_PORTAL_ACCESS_LIMIT", "Remove an unused supplier assignment before adding another.");
      await tx.setting.create({ data: { key, value: { supplierId, userId: candidate.id }, encrypted: false } });
    } else if (!input.active && current) await tx.setting.delete({ where: { key } });
    if (input.active !== Boolean(current)) await tx.auditLog.create({ data: { userId: actor, resource: "warehouse_supplier", resourceId: supplierId,
      action: input.active ? "vendor.access_granted" : "vendor.access_revoked", after: { userId: candidate.id } } });
    return { active: input.active };
  }, { isolationLevel: "ReadCommitted" });
}
async function readEvidence(db: Db, ids: string[]) {
  const rows = await db.setting.findMany({ where: { key: { in: ids.map(id => `${evidencePrefix}${id}`) } }, select: { key: true, value: true } });
  return new Map(rows.flatMap(row => {
    const value = evidence.safeParse(row.value);
    return value.success ? [[row.key.slice(evidencePrefix.length), { dispatchedBy: value.data.dispatchedBy, acknowledgedAt: value.data.acknowledgedAt }] as const] : [];
  }));
}
async function verifiedVendor(db: Db, userId: string) {
  const user = await db.user.findFirst({ where: { id: userId, ...activeCustomer }, select: { email: true } });
  if (!user?.email || !syntheticEmail.test(user.email)) throw new AppError(403, "VENDOR_VERIFIED_CUSTOMER_REQUIRED", "Sign in with a verified local test account.");
}
export async function vendorWorkspace(db: PrismaClient, userId: string, query?: z.infer<typeof vendorQuery>) {
  return db.$transaction(async tx => {
    await verifiedVendor(tx, userId);
    const suppliers = await customerSuppliers(tx, userId);
    if (!query) return { suppliers };
    if (!suppliers.some(row => row.id === query.supplierId)) throw idMissing();
    const where = { supplierId: query.supplierId };
    const [records, count] = await Promise.all([
      tx.warehousePurchase.findMany({ where, select: purchaseSelect, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: size, skip: (query.page - 1) * size }),
      tx.warehousePurchase.count({ where }),
    ]);
    const acknowledgements = await readEvidence(tx, records.map(row => row.id));
    return { suppliers, page: query.page, pages: Math.max(1, Math.ceil(count / size)), orders: records.map(row => ({ id: row.id, reference: row.reference,
      status: row.status, expectedAt: asDay(row.expectedAt), createdAt: asDay(row.createdAt), destination: row.site,
      lines: row.lines.map(({ variant, ...line }) => ({ ...line, name: variant.product.name, option: variant.title, sku: variant.sku })),
      acknowledgement: acknowledgements.get(row.id) ?? null })) };
  });
}
export function acknowledgeVendorOrder(db: PrismaClient, orderId: string, userId: string, input: z.infer<typeof vendorAckInput>) {
  return db.$transaction(async tx => {
    const before = await tx.warehousePurchase.findUnique({ where: { id: orderId }, select: { supplierId: true, siteId: true } });
    if (!before) throw idMissing();
    // Warehouse receiving locks the destination first. Share that ordering so a cancelled purchase cannot later be acknowledged.
    await tx.$queryRaw`SELECT id FROM \`WarehouseSite\` WHERE id = ${before.siteId} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM \`WarehouseSupplier\` WHERE id = ${before.supplierId} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${userId} FOR UPDATE`;
    await verifiedVendor(tx, userId);
    const [order, membership] = await Promise.all([
      tx.warehousePurchase.findUnique({ where: { id: orderId }, select: { id: true, status: true, createdAt: true, supplier: { select: { active: true } } } }),
      tx.setting.findUnique({ where: { key: assignmentKey(userId, before.supplierId) }, select: { value: true } }),
    ]);
    const member = assignment.safeParse(membership?.value);
    if (!order?.supplier.active || !member.success || member.data.userId !== userId || member.data.supplierId !== before.supplierId) throw idMissing();
    const key = `${evidencePrefix}${order.id}`;
    const current = evidence.safeParse((await tx.setting.findUnique({ where: { key }, select: { value: true } }))?.value);
    if (current.success) {
      if (current.data.dispatchedBy !== input.dispatchedBy) throw new AppError(409, "VENDOR_ORDER_ALREADY_ACKNOWLEDGED", "The purchase order already has a dispatch commitment. Contact pikaanghana to amend it.");
      return { dispatchedBy: current.data.dispatchedBy, acknowledgedAt: current.data.acknowledgedAt, replayed: true };
    }
    if (!activeOrders.includes(order.status)) throw new AppError(409, "VENDOR_ORDER_CLOSED", "This purchase order is closed.");
    const now = new Date();
    if (input.dispatchedBy < indiaCalendarDate(now) || input.dispatchedBy > indiaCalendarDate(new Date(now.getTime() + 366 * 86_400_000)))
      throw new AppError(422, "VENDOR_DISPATCH_DATE", "Choose a dispatch date from today through the next year.");
    const value = { dispatchedBy: input.dispatchedBy, acknowledgedAt: now.toISOString(), actor: userId };
    await tx.setting.create({ data: { key, value, encrypted: false } });
    await tx.auditLog.create({ data: { userId, resource: "warehouse_purchase", resourceId: orderId, action: "vendor.purchase_acknowledged", after: { dispatchedBy: value.dispatchedBy } } });
    return { dispatchedBy: value.dispatchedBy, acknowledgedAt: value.acknowledgedAt, replayed: false };
  }, { isolationLevel: "ReadCommitted" });
}
