import { z } from "zod";

export const posPath = "/api/v1/admin/pos";
export const posPinInput = z.object({ pin: z.string().regex(/^\d{6}$/) }).strict();
export const posPinSetup = posPinInput.refine(({ pin }) => !/^(\d)\1+$/.test(pin) && !["012345", "123456", "234567", "345678", "456789", "987654", "876543", "765432", "654321", "543210"].includes(pin), "Choose six digits without a repeated or sequential PIN.");
export type PosPinStatus = { configured: boolean; unlocked: boolean; expiresAt: string | null };
const identifier = z.string().uuid();
const minor = z.number().int().min(0).max(100_000_000);
const positive = minor.min(1);
const memo = z.string().trim().min(3).max(200);
export const posTender = z.enum(["CASH", "CARD", "UPI"]);
export const posFulfilment = z.enum(["TAKEAWAY", "PICKUP", "LOCAL_DELIVERY"]);
const contact = z.object({ name: z.string().trim().min(2).max(100), phone: z.string().trim().regex(/^\+91[6-9]\d{9}$/) }).strict();
const address = z.object({
  line1: z.string().trim().min(5).max(150), city: z.string().trim().min(2).max(70), state: z.string().trim().min(2).max(70),
  postalCode: z.string().regex(/^[1-9]\d{5}$/),
}).strict();
const lines = z.array(z.object({ variantId: identifier, quantity: z.number().int().min(1).max(100) }).strict()).min(1).max(35)
  .refine(items => new Set(items.map(item => item.variantId)).size === items.length, "Combine duplicates before checkout.");
export const posBasket = z.object({
  shiftId: identifier, lines, customerId: identifier.optional(), discountMinor: minor,
  fulfilment: posFulfilment, contact: contact.optional(), address: address.optional(),
}).strict();
export const posSale = posBasket.extend({ tender: posTender, expectedMinor: positive });
const quantity = z.number().int().min(1).max(100);
const op = { key: identifier };
export const posOperation = z.discriminatedUnion("action", [
  z.object({ ...op, action: z.literal("REGISTER"), siteId: identifier, code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{2,24}$/), name: z.string().trim().min(2).max(80) }).strict(),
  z.object({ ...op, action: z.literal("REGISTER_STATUS"), registerId: identifier, active: z.boolean() }).strict(),
  z.object({ ...op, action: z.literal("OPEN"), registerId: identifier, openingMinor: minor }).strict(),
  z.object({ ...op, action: z.literal("CLOSE"), shiftId: identifier, closingMinor: minor }).strict(),
  z.object({ ...op, action: z.literal("CASH_MOVE"), shiftId: identifier, kind: z.enum(["IN", "OUT"]), amountMinor: positive, note: memo }).strict(),
  z.object({ ...op, action: z.literal("SALE"), sale: posSale }).strict(),
  z.object({ ...op, action: z.literal("HANDOVER"), orderId: identifier, step: z.enum(["READY", "DISPATCHED", "DELIVERED", "COLLECTED"]), revision: z.number().int().nonnegative() }).strict(),
  z.object({ ...op, action: z.literal("REQUEST_RETURN"), orderId: identifier, itemId: identifier, kind: z.enum(["REFUND", "EXCHANGE"]),
    quantity, restock: z.boolean(), replacementId: identifier.optional(), reason: memo }).strict().refine(input => (input.kind === "EXCHANGE") === Boolean(input.replacementId), "Choose a replacement for an exchange."),
  z.object({ ...op, action: z.literal("DECIDE_RETURN"), returnId: identifier, shiftId: identifier, decision: z.enum(["APPLY", "REJECT"]) }).strict(),
]);
export const posSaleLookup = z.object({ number: z.string().trim().toUpperCase().regex(/^POS-[A-F0-9]{24}$/) }).strict();
export const posId = z.object({ orderId: identifier }).strict();
export const posLookup = z.object({ shiftId: identifier, q: z.string().trim().min(2).max(80) }).strict();
export const posCustomerLookup = z.object({ email: z.string().trim().toLowerCase().email().max(254) }).strict();
export const posReportFilter = z.object({ from: z.iso.date(), through: z.iso.date() }).strict().refine(query => {
  const days = (Date.parse(query.through) - Date.parse(query.from)) / 86_400_000;
  return days >= 0 && days <= 92 && query.from >= "2000-01-01";
}, "Choose a report range of up to 93 days.");

export type PosBasket = z.infer<typeof posBasket>;
export type PosAction = z.infer<typeof posOperation>;
export type PosReportQuery = z.infer<typeof posReportFilter>;
export type PosQuote = {
  subtotalMinor: number; discountMinor: number; taxMinor: number; deliveryMinor: number; totalMinor: number;
  items: Array<{ variantId: string; sku: string; name: string; size: string; quantity: number; unitMinor: number; taxMinor: number }>;
};
export type PosProduct = { id: string; sku: string; barcode: string | null; name: string; title: string; unitMinor: number; available: number };
export type PosShift = {
  id: string; registerId: string; openedAt: string; closedAt: string | null;
  openingMinor: string; expectedMinor: string; closingMinor: string | null; differenceMinor: string | null;
  cashMoves: Array<{ kind: string; amountMinor: string; note: string; createdAt: string }>;
};
export type PosSaleDto = {
  orderId: string; orderNumber: string; shiftId: string; siteId: string; location: string; customer: { name: string; phone: string; address: string } | null; createdAt: string; tender: string; fulfilment: string; status: string; revision: number; totalMinor: string;
  items: Array<{ id: string; sku: string; name: string; quantity: number; returned: number; available: number }>;
  returns: Array<{ id: string; amountMinor: string; quantity: number; kind: string; status: string; reason: string; itemId: string; replacementSku: string | null }>;
};
export type PosDashboard = {
  sites: Array<{ id: string; label: string; code: string }>;
  registers: Array<{ id: string; siteId: string; name: string; code: string; active: boolean; occupied: boolean; shift: PosShift | null }>;
  recentShifts: PosShift[];
  sales: PosSaleDto[];
  canManage: boolean; canReview: boolean; canDiscount: boolean; canSell: boolean; canReport: boolean; canLinkCustomer: boolean;
  canReadMerchandise?: boolean; canEditMerchandise?: boolean;
};

export type PosReport = {
  from: string; through: string;
  rows: Array<{ day: string; site: string; register: string; tender: string; sales: number; salesMinor: string; refunds: number; refundMinor: string; exchanges: number; netMinor: string }>;
};
