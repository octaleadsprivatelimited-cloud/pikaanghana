export const returnReportStates = {
  REQUESTED: "Awaiting decision",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  RECEIVED: "Received",
  REFUNDED: "Refunded",
  COMPLETED: "Completed",
} as const;

export type ReturnReportState = keyof typeof returnReportStates;
export type ReturnReport = {
  from: string;
  to: string;
  total: number;
  states: Array<{ state: ReturnReportState | "OTHER"; label: string; count: number }>;
};
