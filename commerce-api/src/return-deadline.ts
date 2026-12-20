import { AppError } from "./errors.js";
import type { StoredOrder } from "./store.js";

export const deliveryHistorySources = ["SHIPPED", "OUT_FOR_DELIVERY"] as const;
const indiaOffset = 19_800_000;
const day = 86_400_000;

export function firstDelivery(history: StoredOrder["history"]): string | undefined {
  const dates = history.filter(event => event.to === "DELIVERED" && deliveryHistorySources.some(status => status === event.from))
    .map(event => Date.parse(event.at)).filter(Number.isFinite);
  return dates.length ? new Date(Math.min(...dates)).toISOString() : undefined;
}

export function returnDeadline(windowDays: unknown, deliveredAt?: string, now = Date.now()) {
  const days = typeof windowDays === "number" && Number.isInteger(windowDays) && windowDays >= 1 && windowDays <= 365 ? windowDays : null;
  if (!days) return { windowDays: null, throughDate: null, needsReview: false, reason: null };
  const delivered = deliveredAt ? Date.parse(deliveredAt) : NaN;
  if (!Number.isFinite(delivered) || delivered > now) return {
    windowDays: days, throughDate: null, needsReview: true,
    reason: "We could not verify the delivery date. Contact support to request a review.",
  };
  const endDay = Math.floor((delivered + indiaOffset) / day) + days;
  const throughDate = new Date(endDay * day).toISOString().slice(0, 10);
  const needsReview = now >= (endDay + 1) * day - indiaOffset;
  return { windowDays: days, throughDate, needsReview, reason: needsReview ? "The online return window has ended. Contact support to request a review." : null };
}

export function checkReturnDeadline(windowDays: unknown, deliveredAt: string | undefined, reviewReason?: string) {
  const deadline = returnDeadline(windowDays, deliveredAt);
  if (deadline.needsReview && !reviewReason) throw new AppError(422, "RETURN_DEADLINE_REVIEW_REQUIRED", deadline.reason!);
  if (!deadline.needsReview && reviewReason) throw new AppError(422, "RETURN_REVIEW_NOT_REQUIRED", "This order is within its return window. Submit without a deadline override.");
  return deadline.needsReview;
}
