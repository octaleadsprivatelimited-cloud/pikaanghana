export const staffPermissionGroups = {
  Catalog: ["products:read", "products:create", "products:update", "products:delete"],
  Inventory: ["inventory:read", "inventory:update", "inventory:export", "warehouse:read", "warehouse:update", "warehouse:manage"],
  Orders: ["orders:assigned", "orders:read", "orders:create", "orders:update", "orders:notify", "orders:export", "orders:refund", "orders:discount"],
  Returns: ["returns:assigned", "returns:read", "returns:update", "returns:export"],
  Shipping: ["shipping:create", "shipping:export"],
  Customers: ["customers:assigned", "customers:read", "customers:update", "support:read", "support:update"],
  Payments: ["payments:read", "payments:review", "payments:export", "settlements:update"],
  Content: ["content:read", "content:update", "content:publish", "marketing:update"],
  Reporting: ["analytics:read", "analytics:export", "audit:read", "audit:export"],
  "Point of sale": ["pos:read", "pos:sell", "pos:customer", "pos:discount", "pos:manage", "pos:review", "pos:report"],
  Store: ["settings:read", "settings:update", "workflow:approve"],
} as const;

export const staffPermissions = Object.values(staffPermissionGroups).flat();
export type StaffPermission = (typeof staffPermissions)[number];
export const staffPresets = {
  "Store Manager": ["products:read", "products:create", "products:update", "orders:read", "orders:create", "orders:update", "customers:read", "customers:update", "support:read", "support:update", "returns:read", "returns:update", "inventory:read", "inventory:update", "warehouse:read", "warehouse:update", "warehouse:manage", "shipping:create", "analytics:read", "workflow:approve", "pos:read", "pos:sell", "pos:customer", "pos:discount", "pos:manage", "pos:review", "pos:report"],
  "POS Cashier": ["pos:read", "pos:sell", "pos:customer", "orders:assigned"],
  "Order Manager": ["orders:read", "orders:create", "orders:update", "orders:notify", "returns:read", "shipping:create"],
  "Product Manager": ["products:read", "products:create", "products:update", "products:delete", "inventory:read"],
  "Inventory Manager": ["products:read", "inventory:read", "inventory:update", "inventory:export", "warehouse:read", "warehouse:update", "warehouse:manage"],
  "Warehouse Staff": ["warehouse:read", "warehouse:update"],
  "Customer Support": ["support:read", "support:update", "returns:read", "returns:update", "orders:read"],
  "Assigned Customer Support": ["customers:assigned", "returns:assigned", "orders:assigned"],
  "Sales Executive": ["orders:read", "orders:create", "customers:read", "products:read"],
  "Marketing Manager": ["marketing:update", "analytics:read", "products:read"],
  "Content Manager": ["content:read", "content:update", "content:publish"],
  "Finance Staff": ["payments:read", "payments:review", "payments:export", "orders:read", "orders:refund", "orders:discount", "returns:read", "settlements:update", "audit:read", "pos:read", "pos:report"],
  "Shipping Manager": ["orders:read", "shipping:create", "shipping:export"],
  "Analyst": ["analytics:read", "analytics:export"],
  "Developer": ["settings:read", "audit:read"],
} as const satisfies Record<string, readonly StaffPermission[]>;

export const canReadAssignedOrders = (permissions: readonly string[]) => permissions.includes("orders:assigned") || permissions.includes("orders:read");

type AssignedOrder = {
  id: string; number: string; status: string; total: string; currency: string; createdAt: string;
  items: Array<{ id: string; sku: string; name: string; quantity: number }>;
};
export type StaffAssignedOrders = {
  statuses: string[]; page: number; pages: number; count: number;
  orders: Array<AssignedOrder & { customer: { id: string; name: string } | null }>;
};
export type StaffAssignedCustomer = { id: string; name: string; email: string | null; phone: string | null; orders: AssignedOrder[] };
export type StaffPerformance = { from: string; through: string; assigned: number; completed: number; onTime: number; late: number; pending: number; overdue: number };
export type StaffAssignmentOverview = {
  customers: Array<{ id: string; name: string }>;
  customerCount: number | null;
  products: Array<{ id: string; sku: string; title: string; name: string }>;
  productCount: number;
};
export type StaffAssignedReturn = {
  id: string; status: string; reason: string; createdAt: string; order: { number: string };
  items: Array<{ id: string; quantity: number; orderItem: { name: string; sku: string } }>;
  exchange: { status: string; name: string; sku: string; quantity: number; differenceMinor: number | null; trackingNumber: string | null } | null;
};
export type StaffAssignedReturnPage = { entries: StaffAssignedReturn[]; count: number; page: number; pages: number };

export const staffCsvPath = "/api/v1/admin/staff/import";
export const staffCsvColumns = ["email", "display_name", "department", "designation", "phone", "role", "expires_utc", "allowed_cidrs", "require_passkey"] as const;
export const staffCsvMaxRows = 50;
export const staffCsvMaxBytes = 80 * 1024;
export type StaffImportPreview = {
  rows: Array<{ number: number; email: string; displayName: string; role: string; expiresAt: string | null; restrictedNetwork: boolean; requirePasskey: boolean }>;
  issues: Array<{ row: number; message: string }>;
  previewId: string | null;
  validUntil: string | null;
};
export type StaffImportResult = { count: number; invitationIds: string[]; replay: boolean };

export const staffPasskeyPath = "/api/v1/staff/passkeys";
export type StaffPasskeyState = {
  required: boolean; enrolled: boolean; verified: boolean; expiresAt: string | null;
  keys: Array<{ id: string; label: string; createdAt: string; lastUsedAt: string | null }>;
};

export type StaffLocation = { id: string; label: string; code: string; kind: string };
export type StaffLocationAccess = { activeAccount: boolean; assigned: StaffLocation[]; available: StaffLocation[] };
