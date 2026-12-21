export const tagManagerActions = ["page_view", "view_item_list", "select_item", "view_item", "add_to_cart", "remove_from_cart", "view_cart", "add_to_wishlist"] as const;
export const tagManagerSurfaces = ["home", "shop", "product", "cart", "information"] as const;
export type TagManagerAction = typeof tagManagerActions[number];
export type TagManagerSurface = typeof tagManagerSurfaces[number];
export type TagManagerSignal = { event: TagManagerAction; surface: TagManagerSurface; itemCount?: number };
export const tagManagerChannel = "pikaanghana:tag-manager:v1";
export const tagManagerFramePath = "/api/v1/storefront/tag-manager/frame";
export const tagManagerContainer = /^GTM-[A-Z0-9]{4,16}$/;
