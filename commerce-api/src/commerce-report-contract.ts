export const paymentReportStates = {
  CASH_ON_DELIVERY: "Cash on delivery",
  NO_PAYMENT_RECORD: "No payment record",
  CREATED: "Created",
  PENDING: "Pending",
  AUTHORIZED: "Authorized",
  CAPTURED: "Captured",
  PARTIALLY_REFUNDED: "Partially refunded",
  REFUNDED: "Refunded",
  CANCELLED: "Cancelled",
  FAILED: "Failed",
} as const;

export const shippingReportStates = {
  NO_SHIPMENT: "No shipment recorded",
  AWAITING_AWB: "Awaiting tracking number",
  IN_TRANSIT: "In transit",
  DELIVERED: "Delivered",
  RETURNED: "Returned",
  EXCEPTION: "Delivery exception",
  OTHER: "Other shipment status",
} as const;

export type CommerceReportKind = "payments" | "shipping";
export type PaymentReportState = keyof typeof paymentReportStates;
export type ShippingReportState = keyof typeof shippingReportStates;

type ReportOrder = {
  orderNumber: string;
  placedAt: string;
  orderStatus: string;
};

export type PaymentReportOrder = ReportOrder & {
  method: string | null;
  paymentState: PaymentReportState;
  orderTotal: number;
  captured: number;
  refunded: number;
  refundPending: number;
  codReimbursed: number;
};

export type ShippingReportOrder = ReportOrder & {
  provider: string | null;
  shipmentStatus: string | null;
  shipmentState: ShippingReportState;
  shippingCharged: number;
};

type ReportMeta = {
  currency: "INR";
  from: string;
  to: string;
  orderCount: number;
  states: Record<string, number>;
};

export type CommerceReport = (ReportMeta & {
  kind: "payments";
  captured: number;
  refunded: number;
  refundPending: number;
  codOrderValue: number;
  codReimbursed: number;
  rows: PaymentReportOrder[];
}) | (ReportMeta & {
  kind: "shipping";
  shippingCharged: number;
  rows: ShippingReportOrder[];
});
