export const merchandiseGroups = { COLLECTION: "Collections", PRODUCT: "Products" } as const;
export const merchandiseRanks = { GROSS: "Gross merchandise", UNITS: "Units" } as const;
export const merchandiseDirections = { TOP: "Highest first", BOTTOM: "Lowest first" } as const;

export type MerchandisePeriod = { from: string; to: string };
export type MerchandiseMetrics = { grossMinor: string; units: number; orders: number; gatewayOrders: number; codOrders: number };
export type MerchandiseRankRow = {
  id: string;
  name: string;
  collection: string;
  current: Pick<MerchandiseMetrics, "grossMinor" | "units">;
  previous: Pick<MerchandiseMetrics, "grossMinor" | "units">;
};
export type MerchandisePerformance = {
  currency: "INR";
  current: MerchandisePeriod & MerchandiseMetrics;
  previous: MerchandisePeriod & MerchandiseMetrics;
  group: keyof typeof merchandiseGroups;
  rows: MerchandiseRankRow[];
  total: number;
  page: number;
  pages: number;
};
