import { createHash, randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { checkoutSchema } from "./schemas.js";

const revisionSchema = z.number().int().positive().max(2_000_000_000);
export const draftOrderIdSchema = z.string().uuid();
export const draftOrderPayload = checkoutSchema.pick({
  lines: true,
  postalCode: true,
  contact: true,
  shippingAddress: true,
  couponCode: true,
}).extend({
  lines: z.array(z.object({ variantId: z.string().uuid(), quantity: z.number().int().min(1).max(20) }).strict()).max(100),
  postalCode: z.string().trim().max(6).regex(/^\d*$/),
  contact: z.object({ name: z.string().trim().max(100), email: z.string().trim().max(254), phone: z.string().trim().max(30) }).strict(),
  shippingAddress: z.object({ line1: z.string().trim().max(200), line2: z.string().trim().max(200).optional(), city: z.string().trim().max(100), state: z.string().trim().max(100), country: z.literal("IN").default("IN") }).strict(),
}).strict().refine(input => new Set(input.lines.map(line => line.variantId)).size === input.lines.length, "Choose each product option only once");

const toCheckout = checkoutSchema.pick({ lines: true, postalCode: true, contact: true, shippingAddress: true, couponCode: true }).strict();
export function draftCheckout(payload: DraftOrderPayload) {
  const { couponCode, ...draft } = payload;
  const result = toCheckout.safeParse({ ...draft, ...(couponCode?.trim() ? { couponCode: couponCode.trim().toUpperCase() } : {}) });
  if (!result.success) throw new AppError(422, "DRAFT_ORDER_INCOMPLETE", result.error.issues.map(issue => `${issue.path.join(" ")}: ${issue.message}`).join(". "));
  return { ...result.data, paymentProvider: "cod" };
}

export type DraftOrderPayload = z.infer<typeof draftOrderPayload>;
export const saveDraftOrderSchema = z.object({ revision: revisionSchema, payload: draftOrderPayload }).strict();
export const draftOrderRevisionSchema = z.object({ revision: revisionSchema }).strict();
export const finalizeDraftOrderSchema = draftOrderRevisionSchema.extend({ fingerprint: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export const draftOrderListSchema = z.object({
  status: z.enum(["OPEN", "CONVERTED", "DISCARDED"]).default("OPEN"),
  page: z.coerce.number().int().min(1).max(1000).default(1),
}).strict();

type DraftRow = {
  id: string;
  status: "OPEN" | "CONVERTED" | "DISCARDED";
  revision: number;
  payload: unknown;
  placedOrderId: string | null;
  createdAt: Date;
  updatedAt: Date;
};
export type DraftFinalizeGuard = { id: string; revision: number; actorId: string };

export const draftOrderFingerprint = (draft: { id: string; revision: number }, quote: unknown) =>
  createHash("sha256").update(JSON.stringify([draft.id, draft.revision, quote])).digest("hex");

export const missingDraftOrder = () => new AppError(404, "DRAFT_ORDER_NOT_FOUND", "Draft order not found");
export function readDraftOrderId(value: unknown) {
  const result = draftOrderIdSchema.safeParse(value);
  if (!result.success) throw missingDraftOrder();
  return result.data;
}
export function requireCurrentDraftOrder(draft: Pick<DraftRow, "status" | "revision" | "placedOrderId">, revision: number) {
  if (draft.status !== "OPEN") throw new AppError(409, "DRAFT_ORDER_CLOSED", "This draft order is closed");
  if (draft.revision !== revision) throw new AppError(409, "DRAFT_ORDER_CHANGED", "This draft changed. Reload it before continuing.");
}

function draftDto(row: DraftRow) {
  return { ...row, payload: row.payload === null ? null : draftOrderPayload.parse(row.payload), createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
}

export function draftAudit(draftId: string, actorId: string, action: string, revision: number, orderId?: string) {
  return { userId: actorId, action: `draft_order.${action}`, resource: "draft_order", resourceId: draftId, after: { revision, ...(orderId ? { orderId } : {}) } };
}

export class DraftOrders {
  private readonly memory = new Map<string, DraftRow>();

  constructor(private readonly db?: PrismaClient, private readonly audit?: (entry: ReturnType<typeof draftAudit>) => void) {}

  async list({ status, page }: z.infer<typeof draftOrderListSchema>) {
    const where = { status };
    const size = 20;
    const [rows, total] = this.db ? await this.db.$transaction([
      this.db.draftOrder.findMany({ where, orderBy: [{ updatedAt: "desc" }, { id: "asc" }], skip: (page - 1) * size, take: size }),
      this.db.draftOrder.count({ where }),
    ]) : (() => {
      const matched = [...this.memory.values()].filter(draft => draft.status === status).sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || a.id.localeCompare(b.id));
      return [matched.slice((page - 1) * size, page * size), matched.length] as const;
    })();
    const items = rows.map(draftDto).map(({ payload, ...draft }) => ({ ...draft, customerName: payload?.contact.name || null, itemCount: payload?.lines.reduce((sum, line) => sum + line.quantity, 0) ?? null }));
    return { items, page, totalPages: Math.max(1, Math.ceil(total / size)) };
  }

  async get(id: string) {
    const draft = this.db ? await this.db.draftOrder.findUnique({ where: { id } }) : this.memory.get(id);
    if (!draft) throw missingDraftOrder();
    return draftDto(draft);
  }

  async create(payload: DraftOrderPayload, actorId: string) {
    if (this.db) return draftDto(await this.db.$transaction(async tx => {
      const created = await tx.draftOrder.create({ data: { payload } });
      await tx.auditLog.create({ data: draftAudit(created.id, actorId, "created", created.revision) });
      return created;
    }));
    const now = new Date();
    const created = { id: randomUUID(), status: "OPEN" as const, revision: 1, payload, placedOrderId: null, createdAt: now, updatedAt: now };
    this.memory.set(created.id, created);
    this.audit?.(draftAudit(created.id, actorId, "created", created.revision));
    return draftDto(created);
  }

  async update(id: string, revision: number, actorId: string, payload?: DraftOrderPayload) {
    const action = payload ? "updated" : "discarded";
    const status = payload ? "OPEN" as const : "DISCARDED" as const;
    if (this.db) return draftDto(await this.db.$transaction(async tx => {
      const changed = await tx.draftOrder.updateMany({ where: { id, status: "OPEN", revision }, data: { payload: payload ?? Prisma.DbNull, status, revision: { increment: 1 } } });
      const draft = await tx.draftOrder.findUnique({ where: { id } });
      if (!draft) throw missingDraftOrder();
      if (changed.count !== 1) requireCurrentDraftOrder(draft, revision);
      await tx.auditLog.create({ data: draftAudit(id, actorId, action, draft.revision) });
      return draft;
    }));
    const draft = this.memory.get(id);
    if (!draft) throw missingDraftOrder();
    requireCurrentDraftOrder(draft, revision);
    const updated = { ...draft, revision: revision + 1, payload: payload ?? null, status, updatedAt: new Date() };
    this.memory.set(id, updated);
    this.audit?.(draftAudit(id, actorId, action, updated.revision));
    return draftDto(updated);
  }

  finalizeMemory(guard: DraftFinalizeGuard, createOrder: () => string) {
    const draft = this.memory.get(guard.id);
    if (!draft) throw missingDraftOrder();
    if (draft.status === "CONVERTED" && draft.placedOrderId) return draft.placedOrderId;
    requireCurrentDraftOrder(draft, guard.revision);
    const orderId = createOrder();
    const revision = guard.revision + 1;
    this.memory.set(draft.id, { ...draft, revision, status: "CONVERTED", payload: null, placedOrderId: orderId, updatedAt: new Date() });
    this.audit?.(draftAudit(draft.id, guard.actorId, "converted", revision, orderId));
    return orderId;
  }
}
