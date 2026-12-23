import { z } from "zod";
import { isManagedHeroMedia } from "./hero-slide-contract.js";
import { returnReasonCode } from "./return-reasons.js";
import { productPresentationSchema } from "./product-presentation.js";
import { productAssetKinds, safeProductAsset } from "./product-presentation-contract.js";

export const mobileNumber = z.string({ error: issue => issue.input === undefined ? "Mobile number is required" : undefined }).trim().transform(value => /^\d{10}$/.test(value) ? `+91${value}` : value).pipe(z.string().regex(/^\+91[6-9]\d{9}$/, "Enter a valid 10-digit Indian mobile number"));
export const mobileOtpRequestSchema = z.object({ mobile: mobileNumber });
export const mobileOtpVerifySchema = mobileOtpRequestSchema.extend({
  code: z.string({ error: issue => issue.input === undefined ? "Verification code is required" : undefined }).trim().regex(/^\d{6}$/, "Verification code must contain 6 digits"),
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(100, "Name must be 100 characters or fewer").optional(),
});
export const googleLoginSchema = z.object({
  credential: z.string().min(100).max(10000),
}).strict();
export const mobileCredentialSchema = googleLoginSchema;
const variant = z
  .object({
    id: z.string().uuid().optional(),
    sku: z.string().trim().min(3).max(80),
    title: z.string().trim().min(1).max(120),
    active: z.boolean().default(true),
    price: z.number().positive().max(100000000),
    mrp: z.number().positive().max(100000000),
    stock: z.number().int().min(0).max(1000000),
    reserved: z.number().int().min(0).default(0),
    attributes: z.record(z.string(), z.string().max(100)),
    weightGrams: z.number().int().positive().max(100000),
    barcode: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/).nullable().optional(),
    dimensions: z.object({ lengthMm: z.number().int().min(1).max(10_000), widthMm: z.number().int().min(1).max(10_000), heightMm: z.number().int().min(1).max(10_000) }).strict().nullable().optional(),
    unitCost: z.number().min(0).max(99_999_999.99).multipleOf(0.01).nullable().optional(),
  })
  .refine((x) => x.mrp >= x.price, {
    message: "MRP must be greater than or equal to price",
    path: ["mrp"],
  });
export const productSchema = z.object({
  maxPerOrder: z.number().int().min(1).max(100_000).nullable().optional(),
  maxPerCustomer: z.number().int().min(1).max(100_000).nullable().optional(),
  name: z.string().trim().min(2).max(200),
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  description: z.string().min(10).max(20000),
  category: z.string().min(2).max(100),
  brand: z.string().max(100).optional(),
  status: z.enum(["DRAFT", "ACTIVE", "ARCHIVED"]).default("DRAFT"),
  taxRate: z.number().min(0).max(100),
  hsnCode: z
    .string()
    .regex(/^\d{4,8}$/)
    .optional(),
  specifications: z.record(z.string(), z.string().max(500)).default({}),
  seoTitle: z.string().trim().max(70).optional(),
  seoDescription: z.string().trim().max(170).optional(),
  presentation: productPresentationSchema.optional(),
  storefrontEnabled: z.boolean().optional(),
  publishAt: z.iso.datetime({ offset: true }).nullable().optional(),
  expectedUpdatedAt: z.iso.datetime({ precision: 3 }).optional(),
  media: z.array(z.object({
    id: z.string().uuid().optional(),
    url: z.string().trim().max(2000),
    alt: z.string().trim().min(1).max(200),
    type: z.enum(productAssetKinds).default("IMAGE"),
    position: z.number().int().min(0).max(1000).default(0),
    colour: z.string().trim().min(1).max(100).nullable().optional(),
    variantId: z.string().uuid().optional(),
  }).refine(item => !isManagedHeroMedia(item.url) && safeProductAsset(item.url, item.type), { path: ["url"], message: "Use a product media URL or path. 3D models must be same-origin OBJ files." })).max(30).optional(),
  variants: z.array(variant).min(1).max(200),
}).superRefine(({ presentation, variants }, ctx) => {
  if (!presentation?.colourSwatches) return;
  const labels = new Set(variants.flatMap(({ attributes }) => Object.entries(attributes)
    .filter(([key]) => /^(colou?r|shade)$/i.test(key.trim()))
    .map(([, value]) => value.trim().toLowerCase())));
  for (const label of Object.keys(presentation.colourSwatches)) {
    if (!labels.has(label.toLowerCase())) ctx.addIssue({
      code: "custom", path: ["presentation", "colourSwatches", label],
      message: "Choose a colour used by a product variant.",
    });
  }
});
export const productMediaOrderSchema = z.object({
  mediaIds: z.array(z.string().uuid()).max(30),
});
export const productMediaUpdateSchema = z
  .object({
    alt: z.string().trim().min(1).max(200).optional(),
    colour: z.string().trim().min(1).max(100).nullable().optional(),
    variantId: z.string().uuid().nullable().optional(),
  })
  .refine((value) => value.alt !== undefined || value.variantId !== undefined || value.colour !== undefined, {
    message: "Provide alt text, a colour or a variant assignment",
  });
const checkoutLinesSchema = z
  .array(
    z.object({
      variantId: z.string().uuid(),
      quantity: z.number().int().min(1).max(100_000),
    }),
  )
  .min(1)
  .max(100);
export const checkoutSchema = z.object({
  lines: checkoutLinesSchema,
  postalCode: z.string().regex(/^[1-9]\d{5}$/),
  contact: z.object({
    name: z.string().trim().min(2).max(100),
    email: z.string().email().max(254),
    phone: mobileNumber,
  }).strict(),
  shippingAddress: z.object({
    line1: z.string().trim().min(3).max(200),
    line2: z.string().trim().max(200).optional(),
    city: z.string().trim().min(2).max(100),
    state: z.string().trim().min(2).max(100),
    country: z.string().trim().length(2).default("IN"),
  }),
  billingAddress: z.object({
    line1: z.string().trim().min(3).max(200),
    line2: z.string().trim().max(200).optional(),
    city: z.string().trim().min(2).max(100),
    state: z.string().trim().min(2).max(100),
    postalCode: z.string().regex(/^[1-9]\d{5}$/),
    country: z.string().trim().length(2).default("IN"),
  }).optional(),
  gstin: z.string().trim().regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/).optional(),
  deliveryInstructions: z.string().trim().max(500).optional(),
  acceptedTerms: z.literal("2026-12-07").optional(),
  campaignToken: z.string().max(400).regex(/^[A-Za-z0-9._-]+$/).optional(),
  couponCode: z.string().max(40).optional(),
  giftCardId: z.string().uuid().optional(),
  retailBackorderId: z.uuid().optional(),
  paymentProvider: z.string().min(2).max(40),
  shippingService: z.string().trim().min(1).max(120).optional(),
  expectedTotal: z.number().finite().min(0).max(100000000).optional(),
}).strict();
export const manualShipmentSchema = z.object({
  courier: z.string().trim().min(2).max(100),
  awb: z.string().trim().regex(/^[a-zA-Z0-9_-]{3,80}$/).optional(),
  trackingUrl: z.string().url().max(1000).refine(value => value.startsWith("https://"), "Use an HTTPS courier tracking URL").optional(),
  service: z.string().max(120).optional(),
}).strict();
export const trackingSchema = z.object({ orderNumber: z.string().trim().min(3).max(40), contact: z.string().trim().min(3).max(254) }).strict();
export const accountTrackingSchema = trackingSchema.pick({ orderNumber: true });
export const checkoutQuoteSchema = checkoutSchema.pick({
  retailBackorderId: true,
  giftCardId: true,
  gstin: true,
  lines: true,
  postalCode: true,
  couponCode: true,
  paymentProvider: true,
  shippingService: true,
}).extend({
  contact: checkoutSchema.shape.contact.pick({ email: true }).optional(),
  shippingAddress: checkoutSchema.shape.shippingAddress.pick({ city: true, state: true, country: true }).optional(),
  billingAddress: checkoutSchema.shape.shippingAddress.pick({ state: true }).optional(),
});
export const integrationSchema = z.object({
  kind: z.enum([
    "PAYMENT",
    "SHIPPING",
    "EMAIL",
    "SMS",
    "WHATSAPP",
    "STORAGE",
    "ANALYTICS",
    "AUTH",
  ]),
  provider: z.string().trim().min(2).max(80),
  enabled: z.boolean(),
  priority: z.number().int().min(1).max(1000),
  environment: z.enum(["TEST", "LIVE"]),
  credentials: z
    .record(z.string(), z.string().max(2000))
    .refine((value) => Object.keys(value).length <= 20, {
      message: "Too many credential fields",
    })
    .optional(),
  publicConfig: z
    .record(z.string(), z.unknown())
    .refine((value) => Object.keys(value).length <= 50, {
      message: "Too many public configuration fields",
    })
    .optional(),
});
export const integrationDisconnectSchema = z.object({
  confirmation: z.literal("DISCONNECT"),
});
export const orderStatusSchema = z.object({
  status: z.enum([
    "PENDING",
    "PAYMENT_PENDING",
    "PAID",
    "CONFIRMED",
    "PROCESSING",
    "PACKED",
    "SHIPPED",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "CANCELLED",
    "RETURN_REQUESTED",
    "RETURN_APPROVED",
    "RETURNED",
    "REFUND_PENDING",
    "REFUNDED",
    "FAILED",
  ]),
  approvalId: z.string().uuid().optional(),
});
export const cartItemSchema = z.object({
  variantId: z.string().uuid(),
  quantity: z.number().int().min(0).max(100_000),
});
const couponCode = z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,40}$/);
const couponFields = z.object({
    type: z.enum(["PERCENTAGE", "FIXED_AMOUNT", "FREE_SHIPPING", "BUY_X_GET_Y"]),
    value: z.number().min(0).max(10000000),
    minimumSpend: z.number().min(0).default(0),
    minimumQuantity: z.number().int().min(0).max(2000).default(0),
    maximumDiscount: z.number().positive().optional(),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date(),
    enabled: z.boolean().default(true),
    usageLimit: z.number().int().positive().optional(),
    perUserLimit: z.number().int().positive().max(100).default(1),
    appliesTo: z.enum(["ALL_PRODUCTS", "SELECTED_PRODUCTS", "SELECTED_COLLECTIONS"]).default("ALL_PRODUCTS"),
    productIds: z.array(z.string().uuid().toLowerCase()).max(500).default([]).transform(ids => [...new Set(ids)]),
    collectionIds: z.array(z.uuid().toLowerCase()).max(50).default([]).transform(ids => [...new Set(ids)]),
    customerIds: z.array(z.uuid().toLowerCase()).max(200).default([]).transform(ids => [...new Set(ids)]),
    customerTags: z.array(z.string().trim().min(1).max(40).transform(tag => tag.replace(/\s+/g, " ").toLowerCase())).max(40).default([]).transform(tags => [...new Set(tags)]),
    firstOrderOnly: z.boolean().default(false),
    combinesWithOnlineOffer: z.boolean().default(true),
    buyQuantity: z.number().int().min(1).max(100).optional(),
    rewardQuantity: z.number().int().min(1).max(100).optional(),
    rewardCycleLimit: z.number().int().min(1).max(100).optional(),
  });
const withCouponRules = <T extends typeof couponFields>(schema: T) => schema
  .refine((value) => value.endsAt > value.startsAt, {
    message: "Coupon end date must be after start date",
    path: ["endsAt"],
  })
  .refine((value) => value.type !== "PERCENTAGE" || value.value <= 100, {
    message: "Percentage cannot exceed 100",
    path: ["value"],
  })
  .refine(value => value.type !== "BUY_X_GET_Y" || (value.value >= 0.01 && value.value <= 100 && Math.abs(Math.round(value.value * 100) - value.value * 100) < 0.00001 && value.buyQuantity !== undefined && value.rewardQuantity !== undefined), {
    message: "Buy X Get Y requires buy and reward quantities and a reward percentage from 0.01 to 100.",
    path: ["buyQuantity"],
  })
  .refine((value) => value.appliesTo !== "SELECTED_PRODUCTS" || value.productIds.length > 0, {
    message: "Select at least one product",
    path: ["productIds"],
  })
  .refine(value => value.appliesTo !== "SELECTED_COLLECTIONS" || value.collectionIds.length > 0, {
    message: "Select at least one collection", path: ["collectionIds"],
  });
export const couponSchema = withCouponRules(couponFields.extend({ code: couponCode }));
export const bulkCouponSchema = z.object({
  prefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{1,20}$/),
  count: z.number().int().min(1).max(100),
  requestId: z.uuid().toLowerCase(),
  rule: withCouponRules(couponFields.strict()),
}).strict();
export const couponValidationSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,40}$/),
  lines: checkoutLinesSchema,
}).strict();
export const returnSchema = z.object({
  orderId: z.string().uuid(),
  reason: z.string().trim().min(5).max(1000),
  reasonCode: returnReasonCode.optional(),
  items: z.array(z.object({
    variantId: z.string().uuid(),
    quantity: z.number().int().min(1).max(1000),
  }).strict()).min(1).max(100).optional(),
  replacementVariantId: z.string().uuid().optional(),
});
export const returnDecisionSchema = z.object({
  status: z.enum(["APPROVED", "REJECTED", "RECEIVED"]),
  notes: z.string().trim().max(1000).optional(),
  replacementShippingCostMinor: z.number().int().min(0).max(10_000_000).optional(),
});
export const refundSchema = z.object({
  amount: z.number().finite().min(0.01).max(100000000).multipleOf(0.01),
  reason: z.string().trim().min(3).max(500),
  returnRequestId: z.string().uuid().optional(),
  approvalId: z.string().uuid().optional(),
});
export const inventoryAdjustmentSchema = z.object({
  quantity: z.number().int().min(-1000000).max(1000000).refine(value => value !== 0),
  reason: z.string().trim().min(3).max(200),
});
export const addressSchema = z.object({
  phone: mobileNumber.optional(),
  label: z.string().trim().min(2).max(40), line1: z.string().trim().min(3).max(200), line2: z.string().trim().max(200).optional(), city: z.string().trim().min(2).max(100), state: z.string().trim().min(2).max(100), postalCode: z.string().regex(/^[1-9]\d{5}$/), country: z.string().length(2).default("IN"), isDefault: z.boolean().default(false), isBillingDefault: z.boolean().optional(),
});
export const supportTicketSchema = z.object({ subject: z.string().trim().min(3).max(160), message: z.string().trim().min(5).max(5000), priority: z.enum(["LOW", "NORMAL", "HIGH"]).default("NORMAL"), category: z.enum(["GENERAL", "ORDER", "PAYMENT", "RETURN", "COMPLAINT"]).optional(), orderId: z.string().uuid().optional() }).strict();
export const supportReplySchema = z.object({ message: z.string().trim().min(1).max(5000), status: z.enum(["OPEN", "WAITING_CUSTOMER", "RESOLVED", "CLOSED"]).optional(), testDelivery: z.object({ channel: z.enum(["EMAIL", "WHATSAPP"]), requestKey: z.uuid() }).strict().optional() });
export const customerSupportReplySchema = z.object({
  message: z.string().trim().min(1).max(5000),
}).strict();
const pageQuery = {
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
};
export const adminCustomerQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  status: z.enum(["ACTIVE", "DISABLED"]).optional(),
  marketing: z.enum(["SUBSCRIBED", "NOT_SUBSCRIBED"]).optional(),
  segment: z.enum(["NEW", "REPEAT", "HIGH_VALUE", "AT_RISK", "INACTIVE", "ABANDONED_CART"]).optional(),
  tag: z.string().trim().min(1).max(40).optional(),
  sortBy: z.enum(["createdAt", "name", "orders", "spent", "lastOrderAt"]).default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
  ...pageQuery,
}).strict();
export const customerMetafieldsSchema = z.record(
  z.string().regex(/^[a-z][a-z0-9_.-]{0,47}$/).refine(key => !["constructor", "prototype"].includes(key)),
  z.string().trim().min(1).max(250).refine(value => !/[\u0000-\u001f\u007f]/.test(value), "Use a single line for each custom field."),
).refine(values => Object.keys(values).length <= 20, "Use at most 20 custom fields.");
export const adminCustomerUpdateSchema = z.object({
  name: z.string().trim().min(2).max(100).refine(value => !/[\u0000-\u001f\u007f]/.test(value)).optional(),
  contactMobile: mobileNumber.nullable().optional(),
  customerMetafields: customerMetafieldsSchema.optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  note: z.string().trim().max(2000).nullable().optional(),
  marketingConsent: z.boolean().optional(),
  accountStatus: z.enum(["ACTIVE", "DISABLED"]).optional(),
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: "Provide at least one customer field to update",
});
export const adminReturnQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  status: z.enum(["REQUESTED", "APPROVED", "REJECTED", "RECEIVED", "REFUNDED", "COMPLETED"]).optional(),
  ...pageQuery,
}).strict();
export const adminSupportQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  status: z.enum(["OPEN", "WAITING_CUSTOMER", "RESOLVED", "CLOSED"]).optional(),
  priority: z.enum(["LOW", "NORMAL", "HIGH"]).optional(),
  ...pageQuery,
}).strict();
export const supportInternalNoteSchema = z.object({
  message: z.string().trim().min(1).max(5000),
}).strict();
export const supportUpdateSchema = z.object({
  status: z.enum(["OPEN", "WAITING_CUSTOMER", "RESOLVED", "CLOSED"]).optional(),
  priority: z.enum(["LOW", "NORMAL", "HIGH"]).optional(),
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: "Provide a status or priority",
});
export const accountDeletionSchema = z.object({
  confirmation: z.literal("DELETE"),
  googleCredential: z.string().min(100).max(10000).optional(),
  mobileCredential: z.string().min(100).max(10000).optional(),
  microsoftCredential: z.string().min(100).max(10000).optional(),
  facebookCredential: z.string().min(100).max(10000).optional(),
  appleCredential: z.string().min(100).max(10000).optional(),
}).strict().refine(value => [value.googleCredential, value.mobileCredential, value.appleCredential, value.microsoftCredential, value.facebookCredential].filter(Boolean).length === 1, { message: "Supply exactly one fresh sign-in credential" });
export { storefrontConfigSchema } from "./storefront-config.js";
export { promotionConfigSchema, recommendationRequestSchema } from "./promotions.js";
export { paymentClientEventSchema, paymentRetrySchema, paymentReconcileSchema } from "./payment-lifecycle.js";
