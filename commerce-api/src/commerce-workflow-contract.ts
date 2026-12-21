export const approvalKinds = ["PRODUCT", "PRICE", "DISCOUNT", "INVENTORY", "CAMPAIGN", "CONTENT"] as const;
export type ApprovalKind = typeof approvalKinds[number];
export const approvalActionLabels = {
  PRODUCT: "Product publication", PRICE: "Price change", DISCOUNT: "Discount change",
  INVENTORY: "Stock adjustment", CAMPAIGN: "Campaign scheduling", CONTENT: "Page publication",
} satisfies Record<ApprovalKind, string>;
export const approvalOperations = {
  CREATE_PRODUCT: { method: "POST", path: "/api/v1/admin/products", permissions: ["products:create"] },
  UPDATE_PRODUCT: { method: "PUT", path: "/api/v1/admin/products/:id", permissions: ["products:update"] },
  BULK_PRODUCTS: { method: "PATCH", path: "/api/v1/admin/products/bulk-status", permissions: ["products:read", "products:update"] },
  IMPORT_PRODUCTS: { method: "POST", path: "/api/v1/admin/products/csv/import", permissions: ["products:read", "products:create", "products:update"] },
  COUPON: { method: "PUT", path: "/api/v1/admin/coupons", permissions: ["marketing:update"] },
  COUPON_BATCH: { method: "POST", path: "/api/v1/admin/coupons/bulk", permissions: ["marketing:update"] },
  AUTOMATIC_OFFERS: { method: "PUT", path: "/api/v1/admin/automatic-discounts", permissions: ["marketing:update"] },
  INVENTORY_ADJUST: { method: "PATCH", path: "/api/v1/admin/inventory/:id", permissions: ["inventory:update"] },
  INVENTORY_COUNT: { method: "POST", path: "/api/v1/admin/inventory/:id/counts", permissions: ["inventory:read", "inventory:update"] },
  CAMPAIGN_STATE: { method: "POST", path: "/api/v1/admin/campaigns/:id/state", permissions: ["marketing:update"] },
  PAGE_PUBLICATION: { method: "PATCH", path: "/api/v1/admin/content/pages/:id/publication", permissions: ["content:read", "content:publish"] },
  TRANSLATION_PUBLICATION: { method: "PATCH", path: "/api/v1/admin/content/translations/:kind/:key/:language/publication", permissions: ["content:read", "content:publish"] },
  THEME_PUBLICATION: { method: "PATCH", path: "/api/v1/admin/content/theme/publication", permissions: ["content:read", "content:publish"] },
} as const;
export type ApprovalOperation = keyof typeof approvalOperations;
export const automationTriggers = ["ORDER", "CUSTOMER", "INVENTORY", "PAYMENT", "SCHEDULE"] as const;
export type AutomationTrigger = typeof automationTriggers[number];
export const workflowChangedEvent = "pikaanghana-commerce-workflow-changed";
