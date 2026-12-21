export const localAdAdapters = {
  GOOGLE_ADS: { provider: "google-ads-preview", label: "Google Ads", id: /^AW-[0-9]{5,18}$/ },
  TIKTOK: { provider: "tiktok-pixel-preview", label: "TikTok Pixel", id: /^[A-Z0-9]{8,32}$/ },
  INSTAGRAM: { provider: "instagram-meta-preview", label: "Instagram campaigns via Meta", id: /^\d{5,25}$/ },
} as const;
export type LocalAdProvider = keyof typeof localAdAdapters;
export const localAdProviderNames = Object.keys(localAdAdapters) as LocalAdProvider[];

export const localAdEvents = {
  GOOGLE_ADS: { page_view: "page_view", view_item_list: "view_item_list", view_item: "view_item", add_to_cart: "add_to_cart", begin_checkout: "begin_checkout", purchase: "purchase" },
  TIKTOK: { page_view: "Pageview", view_item: "ViewContent", add_to_cart: "AddToCart", add_to_wishlist: "AddToWishlist", begin_checkout: "InitiateCheckout", add_payment_info: "AddPaymentInfo", purchase: "Purchase" },
  INSTAGRAM: { page_view: "PageView", view_item: "ViewContent", add_to_cart: "AddToCart", add_to_wishlist: "AddToWishlist", begin_checkout: "InitiateCheckout", add_payment_info: "AddPaymentInfo", purchase: "Purchase" },
} as const;
export const findPreviewProtocolEvent = (provider: LocalAdProvider, source: string) => {
  const map: Record<string, string> = localAdEvents[provider];
  return Object.hasOwn(map, source) ? map[source] : undefined;
};
