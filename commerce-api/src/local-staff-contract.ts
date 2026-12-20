export const staffPermissionGroups = {
  Catalog: ["products:read", "products:create", "products:update", "products:delete"],
  Inventory: ["inventory:read", "inventory:update", "inventory:export", "warehouse:read", "warehouse:update", "warehouse:manage"],
  Orders: ["orders:read", "orders:create", "orders:update", "orders:notify", "orders:export", "orders:refund", "orders:discount"],
  Returns: ["returns:read", "returns:update", "returns:export"],
  Shipping: ["shipping:create", "shipping:export"],
  Customers: ["customers:read", "customers:update", "support:read", "support:update"],
  Payments: ["payments:read", "payments:review", "payments:export", "settlements:update"],
  Content: ["content:read", "content:update", "content:publish", "marketing:update"],
  Reporting: ["analytics:read", "analytics:export", "audit:read", "audit:export"],
  Store: ["settings:read", "settings:update", "workflow:approve"],
} as const;

export const staffPermissions = Object.values(staffPermissionGroups).flat();
export type StaffPermission = (typeof staffPermissions)[number];
export const staffPresets = {
  "Store Manager": ["products:read", "products:create", "products:update", "orders:read", "orders:create", "orders:update", "customers:read", "customers:update", "support:read", "support:update", "returns:read", "returns:update", "inventory:read", "inventory:update", "warehouse:read", "warehouse:update", "warehouse:manage", "shipping:create", "analytics:read", "workflow:approve"],
  "Order Manager": ["orders:read", "orders:create", "orders:update", "orders:notify", "returns:read", "shipping:create"],
  "Product Manager": ["products:read", "products:create", "products:update", "products:delete", "inventory:read"],
  "Inventory Manager": ["products:read", "inventory:read", "inventory:update", "inventory:export", "warehouse:read", "warehouse:update", "warehouse:manage"],
  "Warehouse Staff": ["warehouse:read", "warehouse:update"],
  "Customer Support": ["support:read", "support:update", "returns:read", "returns:update", "orders:read"],
  "Sales Executive": ["orders:read", "orders:create", "customers:read", "products:read"],
  "Marketing Manager": ["marketing:update", "analytics:read", "products:read"],
  "Content Manager": ["content:read", "content:update", "content:publish"],
  "Finance Staff": ["payments:read", "payments:review", "payments:export", "orders:read", "orders:refund", "orders:discount", "returns:read", "settlements:update", "audit:read"],
  "Shipping Manager": ["orders:read", "shipping:create", "shipping:export"],
  "Analyst": ["analytics:read", "analytics:export"],
  "Developer": ["settings:read", "audit:read"],
} as const satisfies Record<string, readonly StaffPermission[]>;
