import { z } from "zod";

export const warehousePath = "/api/v1/admin/warehouse";
const id = z.uuid();
const text = (min: number, max: number) => z.string().trim().min(min).max(max);
const code = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{1,23}$/);
const quantity = z.number().int().min(1).max(100_000);
const note = text(3, 250);
const request = { requestKey: id };

export const warehouseList = z.object({
  siteId: id.optional(),
  search: text(0, 100).default(""),
  page: z.coerce.number().int().min(1).max(1_000).default(1),
}).strict();

export const warehouseLineLookup = z.object({ siteId: id, search: text(2, 100) }).strict();
export const warehouseAction = z.discriminatedUnion("action", [
  z.object({ ...request, action: z.literal("SITE"), code, label: text(2, 100), kind: z.enum(["WAREHOUSE", "STORE"]), address: text(3, 300) }).strict(),
  z.object({ ...request, action: z.literal("ASSIGN"), siteId: id, email: z.email().max(254).transform(x => x.toLowerCase()), active: z.boolean() }).strict(),
  z.object({ ...request, action: z.literal("SUPPLIER"), supplierId: id.optional(), revision: z.number().int().positive().optional(), code, name: text(2, 100),
    email: z.union([z.literal(""), z.email().max(254)]), phone: text(0, 25), address: text(0, 300), active: z.boolean() }).strict(),
  z.object({ ...request, action: z.literal("PURCHASE"), siteId: id, supplierId: id, reference: text(3, 40).toUpperCase(), expectedAt: z.iso.date(),
    lines: z.array(z.object({ variantId: id, quantity, unitCostMinor: z.number().int().min(0).max(2_000_000_000) }).strict())
      .min(1).max(20).refine(lines => new Set(lines.map(line => line.variantId)).size === lines.length, "Use each variant once.") }).strict(),
  z.object({ ...request, action: z.literal("RECEIVE"), purchaseId: id,
    lines: z.array(z.object({ variantId: id, quantity }).strict()).min(1).max(20)
      .refine(lines => new Set(lines.map(line => line.variantId)).size === lines.length, "Use each variant once."),
    note }).strict(),
  z.object({ ...request, action: z.literal("CANCEL_PURCHASE"), purchaseId: id, note }).strict(),
  z.object({ ...request, action: z.literal("SEND"), fromId: id, toId: id, variantId: id, quantity, note }).strict(),
  z.object({ ...request, action: z.literal("TRANSFER_RECEIPT"), transferId: id, note }).strict(),
  z.object({ ...request, action: z.literal("TRANSFER_RETURN"), transferId: id, note }).strict(),
  z.object({ ...request, action: z.literal("ADJUST"), siteId: id, variantId: id, quantity,
    kind: z.enum(["STOCK_IN", "DAMAGED", "MISSING"]), note }).strict(),
]);
export type WarehouseActionInput = z.infer<typeof warehouseAction>;

export type WarehouseSiteDto = { id: string; code: string; label: string; kind: string; address: string };
export type WarehouseVariantDto = { id: string; sku: string; title: string; product: { name: string } };
export type WarehouseStockDto = { variant: WarehouseVariantDto; onHand: number; reserved: number; available: number; committed: number; incoming: number };
export type WarehouseSupplierDto = { id: string; code: string; name: string; email: string; phone: string; address: string; active: boolean; revision: number };
export type WarehousePurchaseDto = { id: string; reference: string; expectedAt: string; status: string; createdAt: string; supplier: { name: string };
  lines: { variantId: string; variant: WarehouseVariantDto; quantity: number; received: number; unitCostMinor?: number }[] };
export type WarehouseTransferDto = { id: string; fromId: string; toId: string; quantity: number; createdAt: string; status: string; reason: string;
  variant: WarehouseVariantDto; from: { label: string }; to: { label: string } };
export type WarehouseMovementDto = { id: string; createdAt: string; quantity: number; reason: string; note: string; variant: WarehouseVariantDto };
export type WarehouseWorkspaceDto = {
  sites: WarehouseSiteDto[]; site: WarehouseSiteDto | null; canManage: boolean; stock: WarehouseStockDto[]; total: number; pages: number;
  suppliers: WarehouseSupplierDto[]; assignments: { user: { name: string; email: string | null } }[];
  purchases: WarehousePurchaseDto[]; transfers: WarehouseTransferDto[]; movements: WarehouseMovementDto[];
};
