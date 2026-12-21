import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { brandingFileName } from "./branding-assets.js";
import { gstStates } from "./gst-contract.js";
import { applyCheckoutTax, type ConfiguredGst } from "./gst.js";
import type { InvoiceInput, InvoiceLogoReader } from "./invoice.js";
import type { MediaStorage } from "./media-storage.js";
import type { StorefrontConfig } from "./storefront-config.js";

const gstin = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/;
export const invoiceProfilePatch = z.object({
  legalName: z.string().trim().max(160).optional(),
  businessGstin: z.union([z.string().trim().toUpperCase().regex(gstin).refine(value => Object.hasOwn(gstStates, value.slice(0, 2)), "Select a valid GST registration state."), z.literal("")]).optional(),
  businessAddress: z.string().trim().max(500).transform(value => value.split(/\r?\n/).map(line => line.trim()).filter(Boolean).join("\n"))
    .refine(value => value.split("\n").length <= 12, "Use up to 12 lines for the registered address.").optional(),
  email: z.union([z.email().max(254), z.literal("")]).optional(),
  phone: z.string().trim().max(30).optional(),
}).strict();
export type InvoiceProfilePatch = z.infer<typeof invoiceProfilePatch>;
export type ProfileOverrides = InvoiceProfilePatch & { logoUrl?: string };
export type InvoiceStorefront = StorefrontConfig & { invoiceLogoUrl?: string; invoiceEmail?: string; invoicePhone?: string };

export function invoiceProfileKey(settings: StorefrontConfig, requestHost: string) {
  return `invoice-profile:${settings.primaryDomain || requestHost}`;
}

export async function lockInvoiceProfile(db: Prisma.TransactionClient, key: string) {
  await db.$executeRaw`INSERT INTO \`Setting\` (\`key\`, \`value\`, \`encrypted\`, \`updatedAt\`) VALUES (${key}, '{}', false, NOW(3)) ON DUPLICATE KEY UPDATE \`key\` = \`key\``;
  const row = await db.setting.findUniqueOrThrow({ where: { key }, select: { value: true } });
  return row.value as ProfileOverrides;
}

export function withInvoiceProfile(settings: StorefrontConfig, profile: ProfileOverrides): InvoiceStorefront {
  return {
    ...settings,
    legalName: profile.legalName ?? settings.legalName,
    businessGstin: profile.businessGstin ?? settings.businessGstin,
    businessAddress: profile.businessAddress ?? settings.businessAddress,
    invoiceEmail: profile.email ?? settings.supportEmail,
    invoicePhone: profile.phone ?? settings.supportPhone,
    invoiceLogoUrl: profile.logoUrl || "",
  };
}

export function invoiceSeller(settings: InvoiceStorefront): InvoiceInput["store"] {
  return {
    name: settings.storeName,
    legalName: settings.legalName,
    gstin: settings.businessGstin,
    address: settings.businessAddress,
    email: settings.invoiceEmail ?? settings.supportEmail,
    phone: settings.invoicePhone ?? settings.supportPhone,
    logoUrl: settings.invoiceLogoUrl,
  };
}

export function invoiceProfileDto(settings: InvoiceStorefront) {
  const seller = invoiceSeller(settings);
  return { storeName: seller.name, legalName: seller.legalName, businessGstin: seller.gstin,
    businessAddress: seller.address, email: seller.email, phone: seller.phone, logoUrl: seller.logoUrl || "" };
}

export function invoiceLogoReader(storage: MediaStorage): InvoiceLogoReader {
  return async url => {
    const name = brandingFileName(url, storage.publicBaseUrl);
    if (!name || !storage.readImage) return null;
    try { return await storage.readImage(name, 300_000); }
    catch { return null; }
  };
}

export function sampleInvoice(settings: InvoiceStorefront, config: ConfiguredGst, readLogo: InvoiceLogoReader): InvoiceInput {
  const createdAt = new Date().toISOString();
  const { policy } = config;
  const state = gstStates[policy.origin];
  const addresses = { line1: "18 Example Lane", state, postalCode: "500001", country: "India" };
  const lines = [
    { variantId: "sample-kurta", name: "Cotton Kurta", sku: "SAMPLE-KURTA", quantity: 1, unitPrice: 1200, tax: 0, product: { taxRate: 5, hsnCode: "6204" } },
    { variantId: "sample-scarf", name: "Cotton Scarf", sku: "SAMPLE-SCARF", quantity: 2, unitPrice: 350, tax: 0, product: { taxRate: 5, hsnCode: "6214" } },
  ];
  const subtotal = 1900, shipping = 59, discount = 100;
  // A partly edited identity can still be previewed before GST is enabled.
  const canShowGst = policy.enabled && settings.legalName && settings.businessAddress && settings.businessGstin.startsWith(policy.origin);
  const gst = canShowGst ? applyCheckoutTax(config, settings, { lines, state, country: "IN", shipping, discount, codFee: 0 }) : undefined;
  const tax = (gst?.addedTaxMinor ?? 0) / 100;
  return {
    store: invoiceSeller(settings), readLogo, sample: true,
    order: { number: "SAMPLE-ORDER", createdAt, status: "CONFIRMED", paymentStatus: "CAPTURED", subtotal, shipping, discount, tax,
      total: Math.round((subtotal + shipping - discount + tax) * 100) / 100, lines,
      snapshot: { contact: { name: "Sample Customer" }, billing: addresses, shipping: addresses,
        ...(gst && { gst, invoiceIdentity: { number: `${policy.invoicePrefix}-SAMPLE`, issuedAt: createdAt } }) },
    },
  };
}
