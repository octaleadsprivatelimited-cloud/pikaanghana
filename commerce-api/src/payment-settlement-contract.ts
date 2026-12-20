export const settlementProviders = { cashfree: "Cashfree", razorpay: "Razorpay" } as const;
export const settlementEntryKinds = { CAPTURE: "Capture", REFUND: "Refund" } as const;
export const settlementMatchLabels = {
  MATCHED: "Matched",
  REFERENCE_NOT_FOUND: "Reference not found",
  REFERENCE_AMBIGUOUS: "Multiple records share this reference",
  NOT_CONFIRMED: "Payment or refund is not confirmed",
  CURRENCY_MISMATCH: "Record is not in INR",
  AMOUNT_MISMATCH: "Amount differs from the store record",
  ALREADY_RECONCILED: "Allocated to another settlement",
} as const;

export type SettlementProvider = keyof typeof settlementProviders;
export type SettlementEntryKind = keyof typeof settlementEntryKinds;
export type SettlementMatch = keyof typeof settlementMatchLabels;
export type SettlementStatement = {
  provider: SettlementProvider;
  reference: string;
  payoutDate: string;
  bankMinor: number;
  feeMinor: number;
  entries: Array<{ kind: SettlementEntryKind; reference: string; amountMinor: number }>;
};
export type SettlementSummary = Omit<SettlementStatement, "entries"> & {
  id: string;
  status: "REVIEW" | "RECONCILED";
  entryCount: number;
  revision: number;
  reconciledAt: string | null;
  importedFromFeed?: boolean;
  feedBankReference?: string | null;
};
export type SettlementDetail = SettlementSummary & {
  bankMatch?: { reference: string; bookedDate: string; matchedAt: string } | null;
  captureMinor: number;
  refundMinor: number;
  expectedBankMinor: number;
  differenceMinor: number;
  entries: Array<SettlementStatement["entries"][number] & { match: SettlementMatch; orderNumber?: string; recordedAmountMinor?: number }>;
  canReconcile: boolean;
};
export type SettlementPage = { items: SettlementSummary[]; page: number; pages: number; total: number };

export const settlementMaxMoneyMinor = 999_999_999_999;
export const settlementMaxEntries = 200;
export const settlementReferencePattern = /^[a-zA-Z0-9][a-zA-Z0-9_./:-]{0,99}$/;

export function parseSettlementMoney(value: string) {
  const text = value.trim();
  if (!/^-?\d{1,10}(?:\.\d{1,2})?$/.test(text)) return null;
  const sign = text.startsWith("-") ? -1 : 1;
  const [rupees, paise = ""] = text.replace(/^-/, "").split(".");
  return sign * (Number(rupees) * 100 + Number(paise.padEnd(2, "0")));
}

export function settlementTotals(statement: Pick<SettlementStatement, "entries" | "feeMinor" | "bankMinor">) {
  const captureMinor = statement.entries.reduce((sum, entry) => entry.kind === "CAPTURE" ? sum + entry.amountMinor : sum, 0);
  const refundMinor = statement.entries.reduce((sum, entry) => entry.kind === "REFUND" ? sum + entry.amountMinor : sum, 0);
  const expectedBankMinor = captureMinor - refundMinor - statement.feeMinor;
  return { captureMinor, refundMinor, expectedBankMinor, differenceMinor: statement.bankMinor - expectedBankMinor };
}
