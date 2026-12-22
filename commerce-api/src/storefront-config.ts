import { z } from "zod";
import { additionalAnnouncement } from "./delivery-policy.js";
import { configuredDeliverySchema } from "./delivery-services.js";
import { isManagedHeroMedia } from "./hero-slide-contract.js";
import { storeDateFormats, storeLengthUnits, storeTimeZones } from "./locale-presentation.js";

const optionalUrl = z.union([
  z.string().url().max(1000).refine(value => /^https?:\/\//i.test(value), "Use an HTTP or HTTPS image URL"),
  z.string().regex(/^\/(?!\/).*/).max(1000),
  z.literal(""),
]).refine(value => !isManagedHeroMedia(value), "Use a branding image instead of a managed hero slide.");

const manualZoneSchema = z.object({
  name: z.string().trim().min(2).max(60),
  postalPrefix: z.string().trim().regex(/^[1-9]\d{1,5}$/, "Enter the first 2–6 digits of an Indian PIN code"),
  deliveryCharge: z.number().min(0).max(100000).multipleOf(0.01),
  deliveryMinDays: z.number().int().min(1).max(60),
  deliveryMaxDays: z.number().int().min(1).max(60),
  acceptsCod: z.boolean(),
}).strict().refine(zone => zone.deliveryMaxDays >= zone.deliveryMinDays, { path: ["deliveryMaxDays"], message: "Latest day must be on or after the earliest day" });

export const storefrontConfigSchema = z.object({
  storeName: z.string().trim().min(2).max(100),
  legalName: z.string().trim().max(160).default(""),
  businessGstin: z.union([z.string().trim().toUpperCase().regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/),z.literal("")]).default(""),
  businessAddress: z.string().trim().max(500).default(""),
  logoUrl: optionalUrl.default(""),
  footerLogoUrl: optionalUrl.default(""),
  faviconUrl: optionalUrl.default(""),
  analyticsPromptEnabled: z.boolean().default(false),
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  backgroundColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  weightUnit: z.enum(["g", "kg"]).default("g"),
  lengthUnit: z.enum(storeLengthUnits).default("mm"),
  timeZone: z.enum(storeTimeZones).default("Asia/Kolkata"),
  dateFormat: z.enum(storeDateFormats).default("written"),
  defaultLanguage: z.enum(["en", "hi", "te"]).default("en"),
  currency: z.string().regex(/^[A-Z]{3}$/),
  locale: z.string().regex(/^[a-z]{2,3}(?:-[A-Z]{2})?$/),
  supportEmail: z.union([z.string().email().max(254), z.literal("")]).default(""),
  supportPhone: z.string().trim().max(30).default(""),
  supportWhatsApp: z.union([z.string().trim().regex(/^\+[1-9]\d{7,14}$/), z.literal("")]).default(""),
  requireCheckoutAccount: z.boolean().default(false),
  freeShippingThreshold: z.number().min(0).max(100000000).multipleOf(0.01).default(999),
  manualDeliveryEnabled: z.boolean().default(false),
  manualDeliveryZones: z.array(manualZoneSchema).max(30).default([]).refine(zones => new Set(zones.map(zone => zone.postalPrefix)).size === zones.length, "Use a different PIN prefix for each delivery zone"),
  manualDeliveryZonesOnly: z.boolean().default(false),
  configuredDelivery: configuredDeliverySchema.optional(),
  onlineGateway: z.enum(["cashfree", "razorpay", "off"]).default("cashfree"),
  codEnabled: z.boolean().default(true),
  codFee: z.number().min(0).max(100000).multipleOf(0.01).default(0),
  requireCodConfirmation: z.boolean().default(false),
  manualBankTransferEnabled: z.boolean().default(false),
  manualBankInstructions: z.string().trim().max(500).default(""),
  onlinePaymentDiscountEnabled: z.boolean().default(false),
  onlinePaymentDiscountType: z.enum(["PERCENTAGE", "FIXED_AMOUNT"]).default("PERCENTAGE"),
  onlinePaymentDiscountValue: z.number().min(0).max(100000).multipleOf(0.01).default(0),
  deliveryCharge: z.number().min(0).max(100000).multipleOf(0.01).default(59),
  deliveryMinDays: z.number().int().min(1).max(60).default(3),
  deliveryMaxDays: z.number().int().min(1).max(60).default(6),
  returnRequestWindowDays: z.number().int().min(0).max(365).default(0),
  announcement: z.string().trim().max(180).default("").transform(additionalAnnouncement),
  footerTagline: z.string().trim().max(240).default(""),
  seoTitle: z.string().trim().max(70).default(""),
  seoDescription: z.string().trim().max(170).default(""),
  primaryDomain: z.string().trim().toLowerCase().max(253).refine(value => !value || /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(value), "Enter a valid hostname").default(""),
}).refine(value => value.deliveryMaxDays >= value.deliveryMinDays, { path: ["deliveryMaxDays"], message: "Latest delivery day must be on or after the earliest day" })
  .refine(value => !value.manualDeliveryZonesOnly || value.manualDeliveryZones.length > 0, { path: ["manualDeliveryZones"], message: "Add at least one delivery zone or use the default delivery rate for other PIN codes" })
  .refine(value => value.onlinePaymentDiscountType !== "PERCENTAGE" || value.onlinePaymentDiscountValue <= 100, { path: ["onlinePaymentDiscountValue"], message: "Percentage discount cannot exceed 100%" });

export type StorefrontConfig = z.infer<typeof storefrontConfigSchema>;

export const defaultStorefrontConfig: StorefrontConfig = {
  weightUnit: "g",
  lengthUnit: "mm", timeZone: "Asia/Kolkata", dateFormat: "written", defaultLanguage: "en",
  storeName: "pikaanghana", legalName: "", businessGstin:"", businessAddress:"", logoUrl: "", footerLogoUrl: "", faviconUrl: "/favicon.svg", analyticsPromptEnabled: false,
  primaryColor: "#1C0710", accentColor: "#622F2E", backgroundColor: "#F4F0E8",
  currency: "INR", locale: "en-IN", supportEmail: "support@pikaanghana.com",
  supportPhone: "", supportWhatsApp: "", requireCheckoutAccount: false, freeShippingThreshold: 999, manualDeliveryEnabled: false, deliveryCharge: 59, deliveryMinDays: 3, deliveryMaxDays: 6, announcement: "",
  manualDeliveryZones: [], manualDeliveryZonesOnly: false,
  returnRequestWindowDays: 0,
  onlineGateway: "cashfree", codEnabled: true, codFee: 0, requireCodConfirmation: false, manualBankTransferEnabled: false, manualBankInstructions: "",
  onlinePaymentDiscountEnabled: false, onlinePaymentDiscountType: "PERCENTAGE", onlinePaymentDiscountValue: 0,
  footerTagline: "Thoughtful clothing for everyday moments.", seoTitle: "pikaanghana | Women's Clothing",
  seoDescription: "Shop kurtas, sarees, dresses and co-ord sets at pikaanghana. Find your everyday style.", primaryDomain: "pikaanghana.com",
};

export function normalizeHostname(value: string | undefined) {
  const hostname = ((value || "localhost").split(",")[0] || "localhost").trim().toLowerCase().replace(/:\d+$/, "");
  return /^(?:[a-z0-9-]+\.)*[a-z0-9-]+$/.test(hostname) ? hostname : "localhost";
}

export function storefrontSettingKey(hostname: string) {
  return `storefront:${normalizeHostname(hostname)}`;
}
