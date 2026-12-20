export const settlementReportKinds = { GATEWAY: "Gateway payout", COD: "COD remittance" } as const;
export const settlementReportStatuses = { REVIEW: "Needs review", RECONCILED: "Reconciled" } as const;
export const settlementReportBankStatuses = { MATCHED: "Bank matched", AWAITING: "Awaiting bank match", MANUAL: "Manual or historical" } as const;

export type SettlementReportKind = keyof typeof settlementReportKinds;
export type SettlementReportStatus = keyof typeof settlementReportStatuses;
type BankStatus = keyof typeof settlementReportBankStatuses;

// Monetary values are signed integer paise serialized as decimal strings.
export type SettlementReportRow = {
  id: string;
  kind: SettlementReportKind;
  source: string;
  reference: string;
  date: string;
  status: SettlementReportStatus;
  bankStatus: BankStatus;
  bankReference: string | null;
  bookedDate: string | null;
  bankConfirmedMinor: string | null;
  grossMinor: string;
  refundMinor: string;
  feesMinor: string;
  expectedMinor: string;
  reportedMinor: string;
  differenceMinor: string;
};

export type SettlementReportTotals = {
  count: number;
  reconciledCount: number;
  reviewCount: number;
  matchedCount: number;
  awaitingBankCount: number;
  manualCount: number;
  discrepancyCount: number;
  grossMinor: string;
  refundsMinor: string;
  feesMinor: string;
  expectedMinor: string;
  reportedMinor: string;
  bankConfirmedMinor: string;
  reconciledMinor: string;
  reviewMinor: string;
  excessMinor: string;
  shortfallMinor: string;
};

export type SettlementReport = {
  from: string;
  to: string;
  currency: "INR";
  totals: Record<SettlementReportKind, SettlementReportTotals>;
  rows: SettlementReportRow[];
  page: number;
  pageSize: number;
  pages: number;
  total: number;
};

export function settlementReportMoney(minor: string, grouped = false) {
  const signed = BigInt(minor);
  const absolute = signed < 0n ? -signed : signed;
  const rupees = absolute / 100n;
  const paise = (absolute % 100n).toString().padStart(2, "0");
  return `${signed < 0n ? "-" : ""}${grouped ? rupees.toLocaleString("en-IN") : rupees}.${paise}`;
}
