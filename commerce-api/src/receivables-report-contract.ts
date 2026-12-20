export const receivablesKinds = { GATEWAY: "Gateway capture", COD: "COD shipment" } as const;
export const receivablesAgeLabels = { "0-7": "0–7 days", "8-15": "8–15 days", "16-30": "16–30 days", "31+": "31+ days" } as const;
export const receivablesReviewLabels = {
  CAPTURE_EVIDENCE_MISSING: "Capture confirmation or reference missing",
  CAPTURE_REFERENCE_AMBIGUOUS: "Capture reference needs verification",
  REFUND_REVIEW: "Refund records need review",
  DELIVERY_EVIDENCE_MISSING: "Delivery date needs verification",
  SHIPMENT_EVIDENCE_MISSING: "Shipment reference or allocation needs verification",
  COD_REIMBURSEMENT_REVIEW: "COD reimbursement needs allocation review",
} as const;

export type ReceivablesKind = keyof typeof receivablesKinds;
export type ReceivablesAge = keyof typeof receivablesAgeLabels;
export type ReceivablesReview = keyof typeof receivablesReviewLabels;

export type ReceivableRow = {
  id: string;
  kind: ReceivablesKind;
  orderNumber: string;
  source: string;
  scope: "CAPTURE" | "ORDER" | "PARCEL";
  referenceDate: string;
  ageDays: number | null;
  age: ReceivablesAge | null;
  amountMinor: string | null;
  review: ReceivablesReview | null;
};

export type ReceivablesReport = {
  from: string;
  to: string;
  measuredOn: string;
  currency: "INR";
  buckets: Record<ReceivablesAge, { count: number; gatewayMinor: string; codMinor: string }>;
  reviewCount: number;
  rows: ReceivableRow[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
};
