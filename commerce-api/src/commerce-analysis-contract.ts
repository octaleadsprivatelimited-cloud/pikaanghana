export const reportGroups = {
  DAY: "Order date", PRODUCT: "Product", CATEGORY: "Category", COLLECTION: "Current collection",
  LOCATION: "Delivery location", CHANNEL: "Sales channel", CUSTOMER: "Customer account reference",
  ACQUISITION: "Campaign acquisition", DISCOUNT: "Discount source", SHIPPING: "Shipping service",
  STATUS: "Order status", INVENTORY: "Current inventory",
} as const;
export type ReportGroup = keyof typeof reportGroups;
export type AnalysisRange = { from: string; to: string };
export type AnalysisQuery = AnalysisRange & { group: ReportGroup };
export type AnalysisMetrics = {
  orders: number; units: number; grossMinor: string; discountMinor: string; merchandiseRefundMinor: string; netSalesMinor: string;
  revenueMinor: string; refundMinor: string; shippingMinor: string; taxMinor: string; costMinor: string | null; grossProfitMinor: string | null;
  missingCostUnits: number; evidenceReview: number; notYetRecognized: number; stockOnHand: number; stockReserved: number;
  stockAvailable: number; firstTimeBuyers: number; repeatBuyers: number; purchaserCount: number;
};
export type AnalysisRow = { key: string; label: string; current: AnalysisMetrics; previous: AnalysisMetrics };
export type AnalysisResult = {
  query: AnalysisQuery; previous: AnalysisRange; current: AnalysisMetrics; prior: AnalysisMetrics; rows: AnalysisRow[];
  currentMembership: boolean; inventoryLive: boolean; realizedLifetimeMinor: string | null; affectedBuyers: number;
};
export const reportFormats = { csv: "CSV", xlsx: "Excel", pdf: "PDF" } as const;
export type AnalysisFormat = keyof typeof reportFormats;
export type LocalReportSchedule = {
  id: string; label: string; group: ReportGroup; format: AnalysisFormat;
  cadence: "DAILY" | "WEEKLY"; active: boolean; nextRunAt: string; lastRunAt: string | null; artifactDate: string | null; failed: boolean;
};
