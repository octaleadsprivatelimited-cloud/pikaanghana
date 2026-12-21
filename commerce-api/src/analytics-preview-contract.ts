import { localAdAdapters, type LocalAdProvider } from "./local-ad-preview-contract.js";

export const analyticsPreviewPath = "/api/v1/storefront/analytics/preview";
export const analyticsPreviewChannel = "pikaanghana:analytics-preview:v1";
export const previewProviderLabels = { GA4: "Google Analytics 4", CLARITY: "Microsoft Clarity", META: "Meta Pixel",
  GOOGLE_ADS: localAdAdapters.GOOGLE_ADS.label, TIKTOK: localAdAdapters.TIKTOK.label, INSTAGRAM: localAdAdapters.INSTAGRAM.label,
} as const;
export const previewEvents = ["page_view", "view_item_list", "select_item", "view_item", "add_to_cart", "remove_from_cart",
  "view_cart", "begin_checkout", "add_shipping_info", "add_payment_info", "purchase", "add_to_wishlist", "recording_start", "recording_stop"] as const;
export const previewSurfaces = ["home", "shop", "product", "cart", "checkout", "information"] as const;
export type AnalyticsPreviewSignal = {
  provider: keyof typeof previewProviderLabels;
  event: typeof previewEvents[number];
  surface: typeof previewSurfaces[number];
  itemCount?: number;
};
export type AnalyticsPreviewRecord = AnalyticsPreviewSignal & { at: number; providerEvent?: string; adapter?: LocalAdProvider };
