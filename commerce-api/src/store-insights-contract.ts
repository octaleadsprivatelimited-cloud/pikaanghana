export const insightIntervals = { DAY: "Day", WEEK: "Week", MONTH: "Month", YEAR: "Year" } as const;
export const dashboardWidgets = { SALES: "Sales and order trends", CUSTOMERS: "Customer growth", CATALOG: "Catalog counts", ALERTS: "Operational alerts", ACTIVITY: "Recent activity" } as const;
export type DashboardWidget = keyof typeof dashboardWidgets;
export const defaultDashboardWidgets = Object.keys(dashboardWidgets) as DashboardWidget[];
export const insightEvents = ["VISIT", "CART", "CHECKOUT", "PURCHASE", "SEARCH", "NO_RESULTS"] as const;
export type StoreInsightEvent = typeof insightEvents[number];

export type SalesSnapshot = { orders: number; grossMinor: string; discountsMinor: string; refundMinor: string; revenueMinor: string; netMerchandiseMinor: string | null; averageOrderMinor: string | null; reviewCount: number };
export type StorePerformance = {
  from: string; to: string; interval: keyof typeof insightIntervals; totals: SalesSnapshot;
  customers: { registered: number; newAccounts: number; newBuyers: number; returningBuyers: number; repeatBasisPoints: number | null };
  periods: Array<SalesSnapshot & { period: string; newAccounts: number; statuses: Record<string, number> }>;
  ranks: { channels: { name: string; grossMinor: string; orders: number }[]; states: { name: string; grossMinor: string; orders: number }[] };
};

export type StoreOperations = {
  catalog: { active: number; draft: number; archived: number; total: number } | null;
  stock: { low: number; out: number; items: { id: string; sku: string; available: number; threshold: number }[] } | null;
  orders: { id: string; label: string; status: string; date: string }[] | null;
  customers: { id: string; displayName: string; date: string }[] | null;
  activity: { id: string; action: string; resource: string; date: string; actor?: string }[] | null;
  alerts: { kind: string; date: string; count: number }[];
};

export type StoreTraffic = {
  from: string; to: string; visitors: number; sessions: number; purchases: number; carts: number; checkouts: number;
  abandonedCarts: number; abandonedCheckouts: number; conversionBasisPoints: number | null;
  searches: number; noResults: number;
};
