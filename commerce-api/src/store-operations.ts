import { Prisma, type PrismaClient } from "@prisma/client";
import { createHash, createHmac } from "node:crypto";
import { z } from "zod";
import { AppError } from "./errors.js";
import { orderExportDates } from "./orders-export.js";
import { defaultDashboardWidgets, type DashboardWidget, type StoreOperations } from "./store-insights-contract.js";

export const dashboardLayoutSchema = z.object({ widgets: z.array(z.enum(defaultDashboardWidgets)).min(1).max(defaultDashboardWidgets.length) }).strict()
  .refine(({ widgets }) => new Set(widgets).size === widgets.length, "Choose each dashboard widget at most once.");
const widgetKey = (id: string) => `admin:dashboard-layout:${id}`;
export async function readDashboardLayout(db: PrismaClient, id: string) {
  const record = await db.setting.findUnique({ where: { key: widgetKey(id) }, select: { value: true } });
  const saved = dashboardLayoutSchema.safeParse(record?.value);
  return { widgets: saved.success ? saved.data.widgets : defaultDashboardWidgets };
}

export async function saveDashboardLayout(db: PrismaClient, id: string, widgets: DashboardWidget[]) {
  const key = widgetKey(id);
  await db.setting.upsert({ where: { key }, create: { key, value: { widgets } }, update: { value: { widgets } } });
  return { widgets };
}

export const staffAuditQuery = z.object({
  resource: z.string().regex(/^[A-Za-z0-9_-]{1,45}$/).optional(),
  kind: z.enum(["ACCESS", "EXPORT", "CHANGE"]).optional(),
  page: z.coerce.number().int().min(1).max(200).default(1),
}).strict();

export const auditReviewRow = { id: true, action: true, resource: true, createdAt: true } as const;
export function auditEventKind(action: string) {
  if (action.startsWith("data.access.")) return "ACCESS";
  if (action.endsWith("_exported") || action.endsWith("_downloaded")) return "EXPORT";
  return "CHANGE";
}
type AuditRow = { id: string; action: string; resource: string; createdAt: Date };
const auditActivity = (row: AuditRow) => ({ id: row.id, action: row.action, resource: row.resource, date: row.createdAt.toISOString() });
const recentOrderFields = { id: true, number: true, status: true, createdAt: true } as const;
const take = 10;

export async function readStaffAudit(db: PrismaClient, input: z.infer<typeof staffAuditQuery>, exportedBy?: string) {
  const where = {
    resource: input.resource,
    ...(input.kind === "ACCESS" && { action: { startsWith: "data.access." } }),
    ...(input.kind === "EXPORT" && { OR: [{ action: { endsWith: "_exported" } }, { action: { endsWith: "_downloaded" } }] }),
    ...(input.kind === "CHANGE" && { AND: [{ action: { not: { startsWith: "data.access." } } }, { action: { not: { endsWith: "_exported" } } },
      { action: { not: { endsWith: "_downloaded" } } }] }),
  } satisfies Prisma.AuditLogWhereInput;
  return db.$transaction(async tx => {
    const total = await tx.auditLog.count({ where });
    if (exportedBy && total > 5000) throw new AppError(422, "AUDIT_EXPORT_LIMIT", "Choose a resource to export fewer than 5,000 audit entries.");
    const rows = await tx.auditLog.findMany({ where, select: auditReviewRow, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: exportedBy ? 5000 : 25, skip: exportedBy ? 0 : (input.page - 1) * 25,
    });
    if (exportedBy) await tx.auditLog.create({ data: { userId: exportedBy, action: "audit.csv_exported", resource: "audit_log", after: { count: rows.length, ...(input.resource && { resource: input.resource }) } } });
    return { items: rows.map(auditActivity), total, page: input.page, pages: Math.min(200, Math.max(1, Math.ceil(total / 25))) };
  }, { isolationLevel: "RepeatableRead" });
}

const csvCell = (value: string) => `"${(/^[\s\uFEFF]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`;
export function staffAuditCsv(rows: ReturnType<typeof auditActivity>[]) {
  return ["ID,Event,Resource,Recorded at (UTC)", ...rows.map(row => [row.id, row.action, row.resource, row.date].map(csvCell).join(",")), ""].join("\r\n");
}

export const auditEvidenceQuery = z.object({
  from: z.iso.date(), to: z.iso.date(), resource: staffAuditQuery.shape.resource,
}).strict().refine(({ from, to }) => from <= to && Date.parse(to) - Date.parse(from) < 366 * 86_400_000, "Choose up to 366 India-time audit dates.");

export function exportStaffAuditEvidence(db: PrismaClient, input: z.infer<typeof auditEvidenceQuery>, actorId: string, secret: string) {
  const dates = orderExportDates(input);
  const reference = (scope: string, id: string | null) => id && createHmac("sha256", secret).update(`audit-evidence:${scope}:${id}`).digest("hex");
  return db.$transaction(async tx => {
    const written = await tx.auditLog.findMany({ where: { resource: input.resource, createdAt: { gte: dates.from, lt: dates.until } },
      select: { ...auditReviewRow, userId: true, resourceId: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 5_001,
    });
    if (written.length > 5_000) throw new AppError(422, "AUDIT_EXPORT_LIMIT", "Choose a shorter period or filter by resource to export at most 5,000 audit events.");
    const evidence = {
      version: 1, interval: { ...input, timezone: "Asia/Kolkata" }, generatedAt: new Date().toISOString(), eventCount: written.length,
      retention: "Audit records have no automatic expiration. Evidence captures the records available at export time.",
      events: written.map(row => ({ ...auditActivity(row), actorReference: reference("actor", row.userId), resourceReference: reference(row.resource, row.resourceId) })),
    };
    const sha256 = createHash("sha256").update(JSON.stringify(evidence)).digest("hex");
    await tx.auditLog.create({ data: { userId: actorId, action: "audit.evidence_exported", resource: "audit_log", after: { ...input, count: written.length, sha256 } } });
    return { evidence, sha256 };
  }, { isolationLevel: "RepeatableRead" });
}

export async function readStoreOperations(db: PrismaClient, can: (permission: string) => boolean): Promise<StoreOperations> {
  const since = new Date(Date.now() - 24 * 60 * 60_000);
  const alerts: StoreOperations["alerts"] = [];
  const latest = [{ createdAt: "desc" }, { id: "desc" }] satisfies Prisma.OrderOrderByWithRelationInput[];
  const [groups, stockCounts, stockItems, orders, newOrders, customers, newAccounts, activity, staffEvents, payments, returns, shipping] = await Promise.all([
    can("products:read") ? db.product.groupBy({ by: ["status"], where: { deletedAt: null }, _count: { _all: true } }) : null,
    can("inventory:read") ? db.$queryRaw<Array<{ low: bigint; outOfStock: bigint }>>`
      SELECT COUNT(CASE WHEN i.onHand - i.reserved BETWEEN 1 AND i.lowStockAt THEN 1 END) AS low, COUNT(CASE WHEN i.onHand <= i.reserved THEN 1 END) AS outOfStock
      FROM Inventory i JOIN ProductVariant v ON v.id = i.variantId JOIN Product p ON v.productId = p.id
      WHERE i.tracked = TRUE AND v.active = TRUE AND p.status = 'ACTIVE' AND p.deletedAt IS NULL` : null,
    can("inventory:read") ? db.$queryRaw<Array<{ id: string; sku: string; available: number; threshold: number }>>`
      SELECT v.id, v.sku, GREATEST(i.onHand - i.reserved, 0) AS available, i.lowStockAt AS threshold
      FROM Inventory i JOIN ProductVariant v ON v.id = i.variantId JOIN Product p ON v.productId = p.id
      WHERE i.tracked = TRUE AND v.active = TRUE AND p.status = 'ACTIVE' AND p.deletedAt IS NULL AND i.onHand - i.reserved <= i.lowStockAt
      ORDER BY available ASC, v.sku ASC LIMIT 10` : null,
    can("orders:read") ? db.order.findMany({ take, orderBy: latest, select: recentOrderFields }) : null,
    can("orders:read") ? db.order.count({ where: { createdAt: { gte: since }, status: { notIn: ["FAILED", "CANCELLED"] } } }) : 0,
    can("customers:read") ? db.user.findMany({ where: { role: "CUSTOMER", disabledAt: null }, take, orderBy: latest, select: { id: true, name: true, createdAt: true } }) : null,
    can("customers:read") ? db.user.count({ where: { role: "CUSTOMER", disabledAt: null, createdAt: { gte: since } } }) : 0,
    can("audit:read") ? db.auditLog.findMany({ where: { user: { role: { not: "CUSTOMER" } } }, select: { ...auditReviewRow, user: { select: { name: true } } }, take, orderBy: latest }) : null,
    can("audit:read") ? db.auditLog.count({ where: { createdAt: { gte: since }, user: { role: { not: "CUSTOMER" } } } }) : 0,
    can("payments:read") ? db.$queryRaw<Array<{ kind: string; count: bigint }>>`
      SELECT kind, COUNT(*) AS count FROM (
        SELECT id, 'Payment captured' AS kind FROM Payment WHERE currency = 'INR' AND verifiedAt >= ${since} AND status IN ('CAPTURED','PARTIALLY_REFUNDED','REFUNDED')
        UNION ALL
        SELECT id, 'Payment attempt failed' FROM Payment WHERE currency = 'INR' AND createdAt >= ${since} AND status = 'FAILED'
        UNION ALL
        SELECT id, 'Refund confirmed' FROM Refund WHERE createdAt >= ${since} AND status = 'SUCCEEDED'
      ) payment_alerts GROUP BY kind` : [],
    can("returns:read") ? db.returnRequest.groupBy({ by: ["status"], where: { updatedAt: { gte: since }, status: { in: ["REQUESTED", "RECEIVED"] } }, _count: { _all: true } }) : [],
    can("orders:read") ? db.trackingEvent.groupBy({ by: ["status"], where: { occurredAt: { gte: since }, status: { in: ["SHIPPED", "DELIVERED"] } }, _count: { _all: true } }) : [],
  ]);
  const count = (status: string) => groups?.find(group => group.status === status)?._count._all ?? 0;
  const date = new Date().toISOString();
  const alert = (kind: string, count: number) => { if (count > 0) alerts.push({ kind, date, count }); };
  alert("New order", newOrders);
  alert("New customer", newAccounts);
  alert("Staff activity", staffEvents);
  for (const row of payments) alert(row.kind, Number(row.count));
  for (const row of returns) alert(row.status === "RECEIVED" ? "Return received" : "Return requested", row._count._all);
  for (const row of shipping) alert(row.status === "SHIPPED" ? "Shipment dispatched" : "Shipment delivered", row._count._all);
  const counts = stockCounts?.[0];
  const stock = stockItems ? { low: Number(counts?.low ?? 0), out: Number(counts?.outOfStock ?? 0), items: stockItems.map(row => ({ ...row, available: Number(row.available), threshold: Number(row.threshold) })) } : null;
  return { catalog: groups ? { active: count("ACTIVE"), draft: count("DRAFT"), archived: count("ARCHIVED"), total: groups.reduce((sum, row) => sum + row._count._all, 0) } : null,
    stock, alerts, activity: activity?.map(row => ({ ...auditActivity(row), actor: row.user?.name })) ?? null,
    orders: orders?.map(order => ({ id: order.id, label: order.number, date: order.createdAt.toISOString(), status: order.status })) ?? null,
    customers: customers?.map(user => ({ id: user.id, displayName: user.name, date: user.createdAt.toISOString() })) ?? null,
  };
}
