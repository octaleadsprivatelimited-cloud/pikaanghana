import { z } from "zod";
import { gstStates } from "./gst-contract.js";

const label = (max: number) => z.string().trim().min(2).max(max).regex(/^[^\u0000-\u001f\u007f]+$/u);
export const tradeStates = Object.values(gstStates).sort();
const state = z.string().refine(value => tradeStates.some(label => label === value));
const id = z.string().uuid();
const revision = z.number().int().positive();
const query = z.string().trim().max(80).optional();
const paged = z.coerce.number().int().min(1).max(500).default(1);
export const tradeId = z.object({ id });
export const tradeLookup = z.object({ q: query, type: z.enum(["CUSTOMER", "VARIANT", "REPRESENTATIVE", "COMPANY"]) }).strict();
export const tradeCompanyInput = z.object({
  name: label(120), customerGroup: label(60), netDays: z.union([z.literal(15), z.literal(30), z.literal(60)]),
  active: z.boolean(), representativeId: id.nullable(), commissionBps: z.number().int().min(0).max(10000),
}).strict().refine(input => input.representativeId !== null || input.commissionBps === 0, { message: "Choose a representative before setting commission." });
export const tradeCompanyUpdate = z.object({ company: tradeCompanyInput, revision }).strict();
export const tradeMemberInput = z.object({ userId: id, active: z.boolean() }).strict();
export const tradeLocationInput = z.object({
  id: id.optional(), label: label(100), line1: label(200), city: label(100), state, postalCode: z.string().regex(/^[1-9]\d{5}$/),
  gstin: z.string().trim().toUpperCase().regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/).optional(), active: z.boolean(),
}).strict();
export const tradePriceTiers = z.array(z.object({
  from: z.number().int().min(1).max(1000), priceMinor: z.number().int().min(100).max(1_000_000),
}).strict()).min(1).max(12);
export const tradePriceInput = z.object({
  variantId: id, scopeKind: z.enum(["TRADE", "GROUP", "COMPANY", "CUSTOMER"]), scopeValue: z.string().trim().max(60),
  state: z.union([state, z.literal("")]), startAt: z.iso.datetime(), endAt: z.iso.datetime().nullable(), minimum: z.number().int().min(1).max(1000),
  tiers: tradePriceTiers, active: z.boolean(),
}).strict().superRefine((input, ctx) => {
  if (input.endAt && Date.parse(input.endAt) <= Date.parse(input.startAt)) ctx.addIssue({ code: "custom", path: ["endAt"], message: "End time must be later than start time." });
  if ((input.scopeKind === "TRADE" && input.scopeValue !== "") || (input.scopeKind === "GROUP" && input.scopeValue.length < 2) ||
      ((input.scopeKind === "COMPANY" || input.scopeKind === "CUSTOMER") && !id.safeParse(input.scopeValue).success))
    ctx.addIssue({ code: "custom", path: ["scopeValue"], message: "Choose a valid price audience." });
  if (input.tiers[0]?.from !== input.minimum || input.tiers.some((tier, i) => i > 0 && (tier.from <= input.tiers[i - 1]!.from || tier.priceMinor > input.tiers[i - 1]!.priceMinor)))
    ctx.addIssue({ code: "custom", path: ["tiers"], message: "Start at the minimum quantity and list increasing quantities with non-increasing prices." });
});
export const tradePriceUpdate = z.object({ rule: tradePriceInput, revision }).strict();
const tradeKitComponent = z.object({ variantId: id, quantity: z.number().int().min(1).max(1000) }).strict();
export const tradeKitInput = z.object({
  name: label(100), description: z.string().trim().max(400), active: z.boolean(), components: z.array(tradeKitComponent).min(2).max(12),
}).strict().refine(value => new Set(value.components.map(component => component.variantId)).size === value.components.length, { message: "Choose each kit component once." });
export const tradeKitUpdate = z.object({ kit: tradeKitInput, revision }).strict();
export const tradeDeferredPolicy = z.object({ variantId: id, mode: z.enum(["PREORDER", "BACKORDER"]), availableOn: z.iso.date(),
  maximum: z.number().int().min(1).max(1000), active: z.boolean() }).strict();
export const tradeDeferredPolicyUpdate = z.object({ policy: tradeDeferredPolicy, revision: z.number().int().nonnegative() }).strict();
export const tradeDeferredRequest = z.object({ companyId: id, locationId: id, variantId: id, quantity: z.number().int().min(1).max(1000), requestId: id }).strict();
export const tradeDeferredAction = z.object({ state: z.enum(["READY", "CANCELLED"]) }).strict();
export const tradeList = z.object({ page: paged, q: query }).strict();
export const tradeCatalogQuery = tradeList.extend({ companyId: id, locationId: id }).strict();
export const tradeQuoteInput = z.object({
  companyId: id, locationId: id, lines: z.array(tradeKitComponent).max(30),
  kits: z.array(z.object({ kitId: id, quantity: z.number().int().min(1).max(1000) }).strict()).max(15).default([]),
  requestId: id.optional(),
}).strict().refine(input => input.lines.length + input.kits.length > 0 &&
  new Set(input.lines.map(line => line.variantId)).size === input.lines.length && new Set(input.kits.map(kit => kit.kitId)).size === input.kits.length &&
  input.lines.reduce((sum, line) => sum + line.quantity, 0) <= 2500 && (!input.requestId || (input.lines.length === 1 && !input.kits.length)),
"Choose each product option and kit once, with a maximum of 2,500 units. Convert a deferred request on its own.");
export const tradeCheckoutInput = z.object({
  quote: tradeQuoteInput, poNumber: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9/-]{1,31}$/),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export const tradeReceiptInput = z.object({ bankReference: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9/_.-]{1,79}$/), confirmed: z.literal(true) }).strict();
export type TradePriceInput = z.infer<typeof tradePriceInput>;
export type TradeQuoteInput = z.infer<typeof tradeQuoteInput>;
export type TradeKitInput = z.infer<typeof tradeKitInput>;
export type TradeDeferredPolicy = z.infer<typeof tradeDeferredPolicy>;
export type TradeDeferredRequest = z.infer<typeof tradeDeferredRequest>;
