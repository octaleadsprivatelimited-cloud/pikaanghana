export const orderPaymentViews = {
  UNPAID: "Unpaid", PARTIALLY_PAID: "Partially paid", PAID: "Paid",
  PARTIALLY_REFUNDED: "Partially refunded", REFUNDED: "Refunded",
} as const;
export const orderFulfilmentViews = {
  UNFULFILLED: "Unfulfilled", PARTIALLY_FULFILLED: "Partially fulfilled", FULFILLED: "Fulfilled",
} as const;
export const orderChannels = { ONLINE_STORE: "Online store", DRAFT_ORDER: "Staff draft", B2B: "Wholesale", POS: "Point of sale", UNKNOWN: "Unknown channel" } as const;

export type OrderPaymentView = keyof typeof orderPaymentViews;
export type OrderFulfilmentView = keyof typeof orderFulfilmentViews;
export type OrderChannel = keyof typeof orderChannels;
export const orderPaymentViewValues = Object.keys(orderPaymentViews) as OrderPaymentView[];
export const orderFulfilmentViewValues = Object.keys(orderFulfilmentViews) as OrderFulfilmentView[];
export const initialOrderChannels = { LOCAL_POS: "POS", B2B_CHECKOUT: "B2B", ADMIN_DRAFT: "DRAFT_ORDER", CHECKOUT: "ONLINE_STORE" } as const;

export function historyOrderChannel(sources: readonly (string | null | undefined)[], staffDraft = false): OrderChannel {
  if (staffDraft) return "DRAFT_ORDER";
  for (const source of Object.keys(initialOrderChannels) as Array<keyof typeof initialOrderChannels>) {
    if (sources.includes(source)) return initialOrderChannels[source];
  }
  return "UNKNOWN";
}

export const orderChannelValues = Object.keys(orderChannels) as OrderChannel[];
export type AdminOrderViews = { payment: OrderPaymentView; fulfilment: OrderFulfilmentView; channel: OrderChannel };
export type AdminOrderViewFilters = Partial<AdminOrderViews> & { customer?: string };
