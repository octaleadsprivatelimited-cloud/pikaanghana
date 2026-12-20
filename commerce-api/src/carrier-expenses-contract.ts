export const expenseKinds = { CARRIER: "Carrier invoice", GATEWAY: "Gateway fee", COD: "COD remittance fee" } as const;
export type ExpenseKind = keyof typeof expenseKinds;
export type ShipmentExpense = { id: string; orderNumber: string; awb: string | null; courier: string; expense: { date: string; amountMinor: string; reference: string; updatedAt: string } | null };
export type MerchantExpenseRow = {
  id: string; kind: ExpenseKind; source: string; reference: string; date: string; amountMinor: string; verified: boolean;
};
export type MerchantExpenseReport = {
  from: string; to: string; rows: MerchantExpenseRow[]; totals: Record<ExpenseKind, string | null>;
  needsReview: number; shipmentsWithoutCost: number; total: number; page: number; pages: number;
};
