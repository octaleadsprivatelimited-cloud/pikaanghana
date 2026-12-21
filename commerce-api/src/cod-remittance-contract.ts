export const codRemittanceMatchLabels = {
  MATCHED: "Matched",
  AWB_NOT_FOUND: "AWB not found",
  COURIER_MISMATCH: "Courier differs from the shipment record",
  NOT_COD: "Order has no confirmed cash-on-delivery payment method",
  SPLIT_SHIPMENT: "Parcel amounts could not be verified from saved allocations",
  NOT_DELIVERED: "Delivery has not been recorded",
  BEFORE_DELIVERY: "Remittance date precedes delivery",
  CURRENCY_MISMATCH: "Order currency differs from the statement",
  AMOUNT_MISMATCH: "Collection differs from the expected shipment amount",
  ALREADY_RECONCILED: "Shipment is allocated to another remittance",
} as const;

type CodRemittanceMatch = keyof typeof codRemittanceMatchLabels;

export type CodRemittanceSummary = {
  id: string;
  courier: string;
  reference: string;
  remittedDate: string;
  receivedMinor: number;
  status: "REVIEW" | "RECONCILED";
  entryCount: number;
  revision: number;
  reconciledAt: string | null;
  expectedBankReference?: string;
  requiresBankMatch?: boolean;
  bankMatch?: { reference: string; bookedDate: string; amountMinor: number; matchedAt: string; grouped?: true } | null;
};

export type CodRemittanceLine = {
  awb: string;
  collectedMinor: number;
  feeMinor: number;
  orderNumber?: string;
  orderTotalMinor?: number;
  shipmentExpectedMinor?: number;
  scope?: "ORDER" | "PARCEL";
  match: CodRemittanceMatch;
};

export type CodRemittanceDetail = CodRemittanceSummary & {
  collectedMinor: number;
  feeMinor: number;
  expectedMinor: number;
  differenceMinor: number;
  canReconcile: boolean;
  entries: CodRemittanceLine[];
};

export type CodRemittancePage = { items: CodRemittanceSummary[]; page: number; pages: number; total: number };
