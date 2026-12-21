import type express from "express";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { localAppsAllowed } from "./local-apps.js";
import { authorize } from "./security.js";
import { validate } from "./validate.js";

const kind = z.enum(["product", "order", "payment"]);
const params = z.object({ kind, id: z.uuid() });
const query = z.object({ before: z.iso.datetime().optional(), beforeId: z.uuid().optional() }).strict()
  .refine(input => Boolean(input.before) === Boolean(input.beforeId));
const recordPermissions = { product: "products:read", order: "orders:read", payment: "payments:read" };
const auditFields = { id: true, action: true, resource: true, createdAt: true, before: true, after: true } as const;
type Tx = Prisma.TransactionClient;
const visibleFields = new Set(["status", "fromStatus", "toStatus", "storefrontEnabled", "variantCount", "active", "revision", "amountMinor", "priceMinor", "compareAtMinor", "currency", "fieldNames", "kind"]);
const safeAuditValues = (value: Prisma.JsonValue | null) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const data = Object.fromEntries(Object.entries(value).filter(([key, entry]) => visibleFields.has(key) &&
    (typeof entry === "string" && entry.length <= 40 || typeof entry === "boolean" || typeof entry === "number" ||
      key === "fieldNames" && Array.isArray(entry) && entry.every(field => typeof field === "string" && /^[A-Za-z_]{1,35}$/.test(field)))));
  return Object.keys(data).length ? data : null;
};

export async function readLocalRecordHistory(db: PrismaClient, input: z.infer<typeof params>, cursor?: z.infer<typeof query>) {
  const { kind, id } = input;
  const date = cursor?.before ? new Date(cursor.before) : undefined;
  const boundary = date && cursor?.beforeId ? { OR: [{ createdAt: { lt: date } }, { createdAt: date, id: { lt: cursor.beforeId } }] } : {};
  const maximum = 31;
  const orderBy = [{ createdAt: "desc" as const }, { id: "desc" as const }];
  return db.$transaction(async (tx: Tx) => {
    const resource = kind === "product" ? { in: ["product", "Product"] } : kind;
    const [record, changes, states, captures, refunds] = await Promise.all([
      kind === "product" ? tx.product.findUnique({ where: { id }, select: { id: true, name: true } }).then(row => row?.name)
        : kind === "order" ? tx.order.findUnique({ where: { id }, select: { number: true } }).then(row => row?.number)
        : tx.payment.findUnique({ where: { id }, select: { provider: true, currency: true } }).then(row => row ? row.provider + " " + row.currency : undefined),
      tx.auditLog.findMany({ where: { resource, resourceId: id, ...boundary }, select: auditFields, take: maximum, orderBy }),
      kind === "order" ? tx.orderHistory.findMany({ where: { orderId: id, ...boundary }, take: maximum, orderBy,
        select: { id: true, source: true, fromStatus: true, toStatus: true, createdAt: true } }) : [],
      kind === "payment" ? tx.paymentTransaction.findMany({ where: { paymentId: id, ...boundary }, take: maximum, orderBy,
        select: { id: true, kind: true, amount: true, createdAt: true } }) : [],
      kind === "payment" ? tx.refund.findMany({ where: { paymentId: id, ...boundary }, take: maximum, orderBy,
        select: { id: true, status: true, amount: true, createdAt: true } }) : [],
    ]);
    if (!record && !changes.length) throw new AppError(404, "RECORD_HISTORY_NOT_FOUND", "No record history was found.");
    const list = [
      ...changes.map(row => ({ id: row.id, date: row.createdAt, action: row.action, before: safeAuditValues(row.before), after: safeAuditValues(row.after) })),
      ...states.map(row => ({ id: row.id, date: row.createdAt, action: "order." + row.source.toLowerCase(),
        before: row.fromStatus ? { status: row.fromStatus } : null, after: { status: row.toStatus } })),
      ...captures.map(row => ({ id: row.id, date: row.createdAt, action: "payment." + row.kind.toLowerCase(), before: null,
        after: { amountMinor: row.amount.times(100).toNumber() } })),
      ...refunds.map(row => ({ id: row.id, date: row.createdAt, action: "refund." + row.status.toLowerCase(), before: null,
        after: { status: row.status, amountMinor: row.amount.times(100).toNumber() } })),
    ].sort((a, b) => b.date.getTime() - a.date.getTime() || b.id.localeCompare(a.id));
    const items = list.slice(0, 30), last = items.at(-1);
    const next = list.length > items.length && last ? { before: last.date.toISOString(), beforeId: last.id } : null;
    return { label: record ?? id, items, next };
  }, { isolationLevel: "RepeatableRead" });
}

export function registerLocalRecordHistory(app: express.Express, options: { db?: PrismaClient; environment: string; databaseUrl: string;
  auth: express.RequestHandler; limiter: (n: number, interval: number) => express.RequestHandler }) {
  app.get("/api/v1/admin/record-history/:kind/:id", options.auth, authorize("audit:read"), options.limiter(30, 60_000), validate(params, "params"), validate(query, "query"), async (req, res) => {
    const input = params.parse(req.params);
    if (!options.db || !localAppsAllowed(options.environment, options.databaseUrl, req))
      throw new AppError(404, "RECORD_HISTORY_NOT_FOUND", "Record history is unavailable.");
    await new Promise<void>((resolve, reject) => authorize("audit:read", recordPermissions[input.kind])(req, res, error => error ? reject(error) : resolve()));
    const result = await readLocalRecordHistory(options.db, input, query.parse(req.query));
    await options.db.auditLog.create({ data: { userId: req.principal!.sub, action: "data.access.record_history",
      resource: "record_history", resourceId: input.id, after: { kind: input.kind } } });
    return res.json({ success: true, data: result });
  });
}
