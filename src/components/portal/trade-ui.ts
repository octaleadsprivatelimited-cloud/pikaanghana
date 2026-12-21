import { commerceApi } from "@/lib/commerce-api";
import { money } from "@/data/commerce";
import type { TradeDeferredPolicy, TradeKitInput, TradePriceInput } from "../../../commerce-api/src/trade-contract";

export type TradeLocation = { id: string; label: string; city: string; state: string; postalCode: string };
export type MerchantLocation = TradeLocation & { line1: string; gstin: string | null; active: boolean };
export type BuyerCompany = { id: string; name: string; customerGroup: string; netDays: number; locations: TradeLocation[] };
export type MerchantCompany = Omit<BuyerCompany, "locations"> & {
  active: boolean; representative: string | null; representativeName?: string; commissionBps: number; revision: number;
  locations: MerchantLocation[]; members: { userId: string; active: boolean; user: { name: string; email: string | null } }[];
};
export type TradeItem = { variantId: string; name: string; title: string; sku: string; stock: number; minimum: number; retailMinor: number; tiers: TradePriceInput["tiers"];
  deferred?: Pick<TradeDeferredPolicy, "mode" | "availableOn" | "maximum">; beforeRelease: boolean };
export type TradeQuote = {
  fingerprint: string; companyName: string; locationLabel: string; dueDate: string; netDays: number;
  subtotalMinor: number; shippingMinor: number; taxMinor: number; totalMinor: number; deliveryLabel: string;
  lines: { variantId: string; sku: string; name: string; quantity: number; priceMinor: number; taxMinor: number }[];
  kits: TradeKitSelection[];
};
export type TradePurchase = {
  orderId: string; orderNumber: string; companyName: string; locationLabel: string; dueDate: string; netDays: number;
  poNumber: string; totalMinor: number; orderStatus: string; paymentStatus: "DUE" | "OVERDUE" | "PAID" | "CANCELLED";
  representative?: string | null; commissionMinor?: number;
  receipt?: { bank: { reference: string } } | null;
  kits: TradeKitSelection[];
};
export type TradePriceRule = TradePriceInput & { id: string; revision: number; audienceLabel?: string; variant: { sku: string; title: string; product: { name: string } } };
type TradeKitSelection = { kitId: string; quantity: number; name: string };
export type TradeKitAdmin = { id: string; revision: number; kit: TradeKitInput; optionLabels: Record<string, string> };
export type TradeCatalogKit = { id: string; name: string; description: string; minimum: number; quantity: number; components: { id: string; name: string; sku: string; units: number }[] };
export type TradeStockPolicy = { policy: TradeDeferredPolicy; revision: number; optionLabel: string };
export type TradeStockRequest = {
  id: string; companyId: string; locationId: string; variantId: string; productName: string; sku: string; companyName: string; locationLabel: string;
  mode: TradeDeferredPolicy["mode"]; quantity: number; state: "QUEUED" | "READY" | "ORDERED" | "CANCELLED"; availableOn?: string | null;
};
export type TradeAdmin = { companies: MerchantCompany[]; rules: TradePriceRule[]; purchases: TradePurchase[]; kits: TradeKitAdmin[]; page: number; pages: number;
  deferred: { policies: TradeStockPolicy[]; requests: TradeStockRequest[] } };
export const adminTradePath = "/api/v1/admin/trade";
export const accountTradePath = "/api/v1/account/trade";
export const tradeMoney = (amount: number) => money(amount / 100);
export const tradeError = (reason: unknown) => reason instanceof Error ? reason.message : "The wholesale workspace could not complete this request.";
export const saveTrade = <T,>(path: string, method: "POST" | "PUT", body: unknown) => commerceApi<T>(path, { method, body: JSON.stringify(body) });
export function tradeLocalTime(value: Date | string) {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
