export const paymentReviewKinds = { RISK: "Order risk", DISPUTE: "Payment dispute" } as const;
export const paymentReviewReasons = {
  RISK: { PAYMENT_INCONSISTENCY: "Payment inconsistency", SUSPECTED_DUPLICATE: "Suspected duplicate", MANUAL_REVIEW: "Manual review" },
  DISPUTE: { UNRECOGNIZED_CHARGE: "Unrecognized charge", DELIVERY_DISPUTE: "Delivery dispute", SERVICE_DISPUTE: "Product or service dispute", COD_COLLECTION_MISMATCH: "COD collection mismatch", OTHER: "Other" },
} as const;
export const paymentReviewStatuses = {
  OPEN: "Open", UNDER_REVIEW: "Under review", CLEARED: "Cleared", CONFIRMED: "Risk confirmed",
  WON: "Won", LOST: "Lost", WITHDRAWN: "Withdrawn",
} as const;

export type PaymentReviewKind = keyof typeof paymentReviewKinds;
export type PaymentReviewStatus = keyof typeof paymentReviewStatuses;
export const paymentReviewActive = ["OPEN", "UNDER_REVIEW"] as const;
const outcomes = { RISK: ["CLEARED", "CONFIRMED"], DISPUTE: ["WON", "LOST", "WITHDRAWN"] } as const;

export function paymentReviewNext(kind: PaymentReviewKind, status: PaymentReviewStatus): PaymentReviewStatus[] {
  if (status === "OPEN") return ["UNDER_REVIEW", ...outcomes[kind]];
  if (status === "UNDER_REVIEW") return [...outcomes[kind]];
  return [];
}

export type PaymentReviewOrder = {
  id: string; number: string; status: string; totalMinor: number;
  payments: { id: string; provider: string; amountMinor: number; verifiedDate: string }[];
  codDisputeAvailable?: boolean;
};
export type PaymentReviewCase = {
  id: string; orderId: string; orderNumber: string; paymentProvider: string | null; kind: PaymentReviewKind; reason: string;
  status: PaymentReviewStatus; reference: string | null; amountMinor: number | null; dueDate: string | null;
  overdue: boolean; note: string; revision: number; updatedAt: string;
};
export type PaymentReviewPage = { items: PaymentReviewCase[]; page: number; pages: number; total: number };

export function paymentReviewReasonLabel(kind: PaymentReviewKind, reason: string) {
  const labels: Record<string, string> = paymentReviewReasons[kind];
  return labels[reason] ?? reason;
}
