import crypto from "node:crypto";
import { z } from "zod";
import { AppError } from "./errors.js";
import type { StoredOrder } from "./store.js";

export const manualReimbursementSource = "MANUAL_COD_REIMBURSEMENT";
export const noReimbursementCompletionSource = "RETURN_COMPLETED_NO_REIMBURSEMENT";
const money = (value: number) => Math.round(value * 100) / 100;
export const manualReimbursementSchema = z.object({
  amount: z.number().finite().min(0.01).max(100000000).refine(value => Math.abs(value * 100 - Math.round(value * 100)) < 0.000001, "Use at most two decimal places").transform(money).pipe(z.number().min(0.01)),
  reference: z.string().trim().min(3).max(120),
  reason: z.string().trim().min(3).max(500),
  confirmedReimbursed: z.literal(true),
}).strict();
export type ManualReimbursementInput = z.infer<typeof manualReimbursementSchema>;
export const noReimbursementCompletionSchema = z.object({ reason: z.string().trim().min(3).max(500), confirmedNoReimbursementDue: z.literal(true) }).strict();
export type NoReimbursementCompletionInput = z.infer<typeof noReimbursementCompletionSchema>;
export type NoReimbursementCompletionRecord = { id: string; returnRequestId: string; reason: string; recordedAt: string; recordedBy: string | null; operationKey: string; bodyHash: string };
export type ReturnSelection = { id: string; orderId: string; status: string; items?: Array<{ variantId: string; quantity: number }> };
export type ManualReimbursementRecord = {
  id: string; returnRequestId: string; amount: number; currency: string; reference: string; reason: string;
  recordedAt: string; recordedBy: string | null; operationKey: string; bodyHash: string;
};

export function reimbursementRecords(history: Array<{ source?: string; metadata?: unknown }>): ManualReimbursementRecord[] {
  return history.filter(event => event.source === manualReimbursementSource).map(event => {
    const value = event.metadata as Partial<ManualReimbursementRecord> | null;
    if (!value || typeof value.id !== "string" || typeof value.returnRequestId !== "string" ||
      typeof value.amount !== "number" || !Number.isFinite(value.amount) || value.amount < 0.01 || Math.abs(value.amount * 100 - Math.round(value.amount * 100)) >= 0.000001 ||
      typeof value.currency !== "string" || typeof value.reference !== "string" || typeof value.reason !== "string" ||
      typeof value.recordedAt !== "string" || typeof value.operationKey !== "string" || typeof value.bodyHash !== "string")
      throw new AppError(409, "REIMBURSEMENT_LEDGER_INVALID", "The reimbursement records need review before another amount can be recorded");
    return value as ManualReimbursementRecord;
  });
}

export function returnEligibility(order: Pick<StoredOrder, "id" | "status" | "lines" | "invoiceSnapshot">, requests: ReturnSelection[]) {
  if (order.invoiceSnapshot?.paymentMethod === "local_pos")
    return { eligible: false, remainingItems: [], reason: "Contact the store to arrange a return or exchange for this purchase." };
  const related = requests.filter(request => request.orderId === order.id && request.status !== "REJECTED");
  const remaining = new Map<string, number>();
  for (const line of order.lines) remaining.set(line.variantId, (remaining.get(line.variantId) || 0) + line.quantity);
  for (const request of related)
    for (const item of request.items || order.lines) remaining.set(item.variantId, (remaining.get(item.variantId) || 0) - item.quantity);
  const remainingItems = [...remaining].filter(([, quantity]) => quantity > 0).map(([variantId, quantity]) => ({ variantId, quantity }));
  const active = related.some(request => ["REQUESTED", "APPROVED", "RECEIVED"].includes(request.status));
  const reason = active ? "Complete the existing return before starting another request."
    : !["DELIVERED", "RETURNED"].includes(order.status) ? "Returns are available after delivery."
    : !remainingItems.length ? "All purchased items have already been returned." : null;
  return { eligible: reason === null, remainingItems, reason };
}

export function manualReimbursementDetail(order: StoredOrder, request: ReturnSelection, records: ManualReimbursementRecord[], hasCapturedOnlinePayment = false) {
  let selectedBase = 0, selectedTax = 0, selectedDiscount = 0;
  const gst = order.invoiceSnapshot?.gst;
  for (const item of request.items || order.lines) {
    const lines = order.lines.filter(line => line.variantId === item.variantId);
    const quantity = lines.reduce((sum, line) => sum + line.quantity, 0);
    if (!quantity || item.quantity > quantity) throw new AppError(409, "INVALID_RETURN_QUANTITY", "The recorded return quantity needs review");
    const taxed = gst?.lines.find(line => line.variantId === item.variantId && line.quantity === quantity);
    selectedBase += lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0) * item.quantity / quantity;
    selectedTax += lines.reduce((sum, line) => sum + line.tax, 0) * item.quantity / quantity;
    if (taxed) selectedDiscount += taxed.discountMinor / 100 * item.quantity / quantity;
  }
  const selected = records.filter(record => record.returnRequestId === request.id);
  const recordedAmount = money(selected.reduce((sum, record) => sum + record.amount, 0));
  const merchandisePaid = money(Math.max(0, order.total - order.shipping));
  const otherRecorded = records.filter(record => record.returnRequestId !== request.id).reduce((sum, record) => sum + record.amount, 0);
  const discount = gst ? selectedDiscount : order.subtotal > 0 ? order.discount * selectedBase / order.subtotal : 0;
  const eligibleAmount = money(Math.max(0, Math.min(merchandisePaid - otherRecorded, selectedBase + selectedTax - discount)));
  const remainingAmount = money(Math.max(0, Math.min(eligibleAmount - recordedAmount, merchandisePaid - records.reduce((sum, record) => sum + record.amount, 0))));
  const onlinePayment = hasCapturedOnlinePayment || Boolean(order.payment && ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"].includes(order.payment.status || ""));
  const reason = order.invoiceSnapshot?.paymentMethod?.toLowerCase() !== "cod" || onlinePayment
    ? "This return does not have a cash-on-delivery reimbursement workflow. Use its verified online payment refund where available."
    : request.status === "COMPLETED" ? "Return completed. No reimbursement was due."
    : request.status !== "RECEIVED" ? "A return must be received before an external reimbursement can be recorded."
    : order.status !== "RETURNED" ? "The returned order state changed. Reload before recording a reimbursement."
    : remainingAmount <= 0 ? recordedAmount > 0 ? "The eligible reimbursement amount has already been recorded." : "No reimbursement is due for the returned merchandise." : null;
  return {
    available: reason === null, eligibleAmount, recordedAmount, remainingAmount,
    canCompleteWithoutReimbursement: order.invoiceSnapshot?.paymentMethod?.toLowerCase() === "cod" && !onlinePayment && request.status === "RECEIVED" && order.status === "RETURNED" && remainingAmount === 0 && recordedAmount === 0,
    currency: order.payment?.currency || "INR", reason,
    records: selected.map(record => ({
      id: record.id, amount: record.amount, currency: record.currency, reference: record.reference,
      reason: record.reason, recordedAt: record.recordedAt, recordedBy: record.recordedBy,
    })),
  };
}

export function customerReimbursement(detail: ReturnType<typeof manualReimbursementDetail>) {
  if (!detail.records.length) return null;
  return { method: "MANUAL_COD" as const, eligibleAmount: detail.eligibleAmount, amount: detail.recordedAmount, remainingAmount: detail.remainingAmount,
    currency: detail.currency, status: detail.remainingAmount > 0 ? "PARTIAL" as const : "RECORDED" as const,
    recordedAt: detail.records.map(record => record.recordedAt).sort().at(-1)! };
}

export function orderReimbursementSummary(total: number, records: ManualReimbursementRecord[]) {
  const amount = money(records.reduce((sum, record) => sum + record.amount, 0));
  return { method: "MANUAL_COD" as const, amount, currency: "INR", status: amount >= money(total) ? "RECORDED" as const : "PARTIAL" as const,
    recordedAt: records.map(record => record.recordedAt).sort().at(-1)! };
}

export function newReimbursement(orderId: string, returnRequestId: string, key: string, input: ManualReimbursementInput, actorId: string | null): ManualReimbursementRecord {
  const parsed = manualReimbursementSchema.safeParse(input);
  if (!parsed.success) throw new AppError(400, "VALIDATION_ERROR", "Enter a positive reimbursement amount in whole paise and confirm the external reimbursement details");
  input = parsed.data;
  const digest = (value: string) => crypto.createHash("sha256").update(value).digest("hex");
  return { id: crypto.randomUUID(), returnRequestId, amount: input.amount, currency: "INR", reference: input.reference, reason: input.reason,
    recordedAt: new Date().toISOString(), recordedBy: actorId,
    operationKey: digest(`cod-reimbursement:${orderId}:${key}`),
    bodyHash: digest(JSON.stringify({ returnRequestId, amount: input.amount, reference: input.reference, reason: input.reason })) };
}

export function validateReimbursement(order: StoredOrder, request: ReturnSelection, records: ManualReimbursementRecord[], proposed: ManualReimbursementRecord, hasCapturedOnlinePayment = false) {
  if (!Number.isFinite(proposed.amount) || proposed.amount < 0.01 || Math.abs(proposed.amount * 100 - Math.round(proposed.amount * 100)) >= 0.000001)
    throw new AppError(422, "REIMBURSEMENT_AMOUNT_INVALID", "The reimbursement must be at least ₹0.01 in whole paise");
  const existing = records.find(record => record.operationKey === proposed.operationKey);
  if (existing) {
    if (existing.bodyHash !== proposed.bodyHash) throw new AppError(409, "IDEMPOTENCY_CONFLICT", "This reimbursement key was already used for different details");
    return { duplicate: true, record: existing, returnComplete: request.status === "REFUNDED", orderComplete: order.status === "REFUNDED" };
  }
  const detail = manualReimbursementDetail(order, request, records, hasCapturedOnlinePayment);
  if (!detail.available) throw new AppError(409, "MANUAL_REIMBURSEMENT_UNAVAILABLE", detail.reason!);
  if (proposed.amount > detail.remainingAmount + 0.000001) throw new AppError(422, "REIMBURSEMENT_AMOUNT_INVALID", "The amount exceeds the remaining eligible reimbursement");
  if (records.some(record => record.reference === proposed.reference)) throw new AppError(409, "REIMBURSEMENT_REFERENCE_EXISTS", "This reimbursement reference has already been recorded for the order");
  return { duplicate: false, record: proposed, returnComplete: money(detail.remainingAmount - proposed.amount) <= 0,
    orderComplete: money(records.reduce((sum, record) => sum + record.amount, 0) + proposed.amount) >= money(order.total) };
}

export function noReimbursementCompletions(history: Array<{ source?: string; metadata?: unknown }>): NoReimbursementCompletionRecord[] {
  return history.filter(event => event.source === noReimbursementCompletionSource).map(event => {
    const record = event.metadata as Partial<NoReimbursementCompletionRecord> | null;
    if (!record || typeof record.id !== "string" || typeof record.returnRequestId !== "string" || typeof record.reason !== "string" || typeof record.recordedAt !== "string" || typeof record.operationKey !== "string" || typeof record.bodyHash !== "string")
      throw new AppError(409, "RETURN_COMPLETION_RECORD_INVALID", "The return completion record needs review");
    return record as NoReimbursementCompletionRecord;
  });
}

export function validateNoReimbursementCompletion(order: StoredOrder, request: ReturnSelection, records: ManualReimbursementRecord[], completions: NoReimbursementCompletionRecord[], input: NoReimbursementCompletionInput, key: string, actorId: string, hasCapturedOnlinePayment = false) {
  const parsed = noReimbursementCompletionSchema.safeParse(input);
  if (!parsed.success) throw new AppError(400, "VALIDATION_ERROR", "Confirm that no reimbursement is due and give a completion reason");
  const digest = (value: string) => crypto.createHash("sha256").update(value).digest("hex");
  const operationKey = digest(`cod-return-completion:${order.id}:${key}`), bodyHash = digest(JSON.stringify({ returnRequestId: request.id, reason: parsed.data.reason }));
  const existing = completions.find(record => record.operationKey === operationKey);
  if (existing) {
    if (existing.bodyHash !== bodyHash) throw new AppError(409, "IDEMPOTENCY_CONFLICT", "This completion key was already used for different details");
    return { duplicate: true, record: existing };
  }
  if (!manualReimbursementDetail(order, request, records, hasCapturedOnlinePayment).canCompleteWithoutReimbursement)
    throw new AppError(409, "RETURN_COMPLETION_UNAVAILABLE", "Only a received COD return with no reimbursement due can be completed this way");
  return { duplicate: false, record: { id: crypto.randomUUID(), returnRequestId: request.id, reason: parsed.data.reason, recordedAt: new Date().toISOString(), recordedBy: actorId, operationKey, bodyHash } };
}
