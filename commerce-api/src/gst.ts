import { allocateMinor } from "./allocate-minor.js";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { gstStates, type FiscalIdentity, type GstComponent, type GstLine, type GstPolicy, type GstPublicQuote, type GstSnapshot, type GstState } from "./gst-contract.js";

type Db = Prisma.TransactionClient;
type Business = { storeName: string; legalName: string; businessGstin: string; businessAddress: string; supportEmail: string; supportPhone: string; invoiceEmail?: string; invoicePhone?: string; invoiceLogoUrl?: string };
type TaxProduct = { taxRate: number; hsnCode?: string | null };
type LineInput = { variantId: string; quantity: number; unitPrice: number; product: TaxProduct };
const taxRate = z.number().min(0).max(100).multipleOf(0.01);
const serialPrefix = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,3}$/);
const state = z.custom<GstState>(v => typeof v === "string" && Object.hasOwn(gstStates, v));
export const gstPolicySchema = z.object({
  enabled: z.boolean(), origin: state, pricing: z.enum(["EXCLUSIVE", "INCLUSIVE"]),
  categoryRules: z.array(z.object({ hsn: z.string().trim().regex(/^\d{2,8}$/), label: z.string().trim().min(1).max(80), rate: taxRate }).strict()).max(40)
    .refine(value => new Set(value.map(rule => rule.hsn)).size === value.length, "Each HSN prefix may be configured once."),
  shippingRate: taxRate, codRate: taxRate, invoicePrefix: serialPrefix, creditPrefix: serialPrefix, orderPrefix: serialPrefix,
}).strict().refine(policy => policy.invoicePrefix !== policy.creditPrefix, "Invoice and credit-note prefixes must differ.");

export const gstExemptionSchema = z.object({ userId: z.string().uuid(), enabled: z.boolean(), reference: z.string().trim().min(3).max(100), expiresOn: z.iso.date() }).strict();
type Exemption = z.infer<typeof gstExemptionSchema>;
const defaultPolicy: GstPolicy = { enabled: false, origin: "36", pricing: "EXCLUSIVE", categoryRules: [], shippingRate: 0, codRate: 0, invoicePrefix: "INV", creditPrefix: "CR", orderPrefix: "PG" };
export type ConfiguredGst = { key: string; revision: number; policy: GstPolicy };
const gstKey = (hostname: string) => `gst-policy:${hostname}`;
const exemptionKey = (userId: string) => `gst-exemption:${userId}`;
const policyRecord = z.object({ revision: z.number().int().nonnegative(), policy: gstPolicySchema });
export const gstSetupSchema = z.object({ revision: z.number().int().nonnegative(), policy: gstPolicySchema }).strict();

const alias = (value: string) => value.normalize("NFKD").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]/g, "");
const stateAliases = new Map<string, GstState>(Object.entries(gstStates).flatMap(([code, name]) => [[code, code as GstState], [alias(name), code as GstState]]));
for (const [name, code] of Object.entries({ newdelhi: "07", nctofdelhi: "07", delhincr: "07", orissa: "21", pondicherry: "34", uttaranchal: "05", telengana: "36", andamanandnicobarisland: "35", dadraandnagarhaveli: "26", damananddiu: "26" })) stateAliases.set(name, code as GstState);
const unionTerritories = new Set<GstState>(["04", "26", "31", "35", "38"]);

export function assertGstSeller(policy: GstPolicy, business: Business) {
  if (!policy.enabled) return;
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/.test(business.businessGstin) || !business.businessGstin.startsWith(policy.origin) || !business.businessAddress.trim() || !business.legalName.trim())
    throw new AppError(422, "GST_SELLER_DETAILS_REQUIRED", "Save a legal seller name, address and GSTIN with the matching state code before enabling GST.");
}

export async function loadGst(db: Db | undefined, hostname: string): Promise<ConfiguredGst> {
  const key = gstKey(hostname);
  const exact = await db?.setting?.findUnique({ where: { key }, select: { value: true } });
  const fallback = !exact && hostname !== "localhost" && await db?.setting?.findUnique({ where: { key: gstKey("localhost") }, select: { value: true } });
  const row = exact || fallback;
  return row ? { key: exact ? key : gstKey("localhost"), ...policyRecord.parse(row.value) } : { key, revision: 0, policy: defaultPolicy };
}

export async function saveGst(db: Db, hostname: string, input: z.infer<typeof gstSetupSchema>, seller: Business, actor: string) {
  assertGstSeller(input.policy, seller);
  const key = gstKey(hostname);
  await db.$executeRaw`INSERT INTO \`Setting\` (\`key\`, \`value\`, \`encrypted\`, \`updatedAt\`) VALUES (${key}, '{"revision":0}', false, NOW(3)) ON DUPLICATE KEY UPDATE \`key\` = \`key\``;
  await db.$queryRaw`SELECT \`key\` FROM \`Setting\` WHERE \`key\` = ${key} FOR UPDATE`;
  const result = await db.setting.findUniqueOrThrow({ where: { key }, select: { value: true } });
  const previous = policyRecord.safeParse(result.value).data;
  const revision = previous?.revision ?? 0;
  if (revision !== input.revision) throw new AppError(409, "GST_CONFIG_CHANGED", "GST settings changed. Reload the editor and try again.");
  const value = { revision: revision + 1, policy: input.policy };
  await db.setting.update({ where: { key }, data: { value } });
  await db.auditLog.create({ data: { userId: actor, action: "tax.gst_settings_saved", resource: "Setting", resourceId: key, after: { enabled: input.policy.enabled, revision: value.revision, categoryCount: input.policy.categoryRules.length } } });
  return value;
}
export function indiaDay(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric" }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}
export async function loadGstExemption(db?: Db, userId?: string) {
  if (!db || !userId) return undefined;
  const row = await db.setting.findUnique({ where: { key: exemptionKey(userId) }, select: { value: true } });
  const result = gstExemptionSchema.safeParse(row?.value);
  return result.success && result.data.enabled && result.data.expiresOn >= indiaDay() ? result.data : undefined;
}
export async function saveGstExemption(db: Db, value: Exemption, actor: string) {
  const user = await db.user.findUnique({ where: { id: value.userId }, select: { role: true, disabledAt: true } });
  if (!user || user.role !== "CUSTOMER" || user.disabledAt) throw new AppError(404, "GST_CUSTOMER_NOT_FOUND", "No active customer matches this account ID.");
  await db.setting.upsert({ where: { key: exemptionKey(value.userId) }, create: { key: exemptionKey(value.userId), value }, update: { value } });
  await db.auditLog.create({ data: { userId: actor, action: "tax.exemption_saved", resource: "User", resourceId: value.userId,
    after: { enabled: value.enabled, expiresOn: value.expiresOn } } });
  return value;
}
export async function getStoredGstExemption(db: Db, userId: string) {
  return gstExemptionSchema.safeParse((await db.setting.findUnique({ where: { key: exemptionKey(userId) } }))?.value).data ?? null;
}
export function productGst(policy: GstPolicy, product: TaxProduct) {
  const hsn = (product.hsnCode || "").trim();
  const category = policy.categoryRules.filter(rule => hsn.startsWith(rule.hsn)).sort((left, right) => right.hsn.length - left.hsn.length)[0];
  return { rate: category?.rate ?? product.taxRate, category: category?.label ?? "Catalog rate", hsn };
}
export function publicCatalogGst(policy: GstPolicy | undefined, product: TaxProduct) {
  return policy?.enabled ? { ...productGst(policy, product), priceIncludesTax: policy.pricing === "INCLUSIVE" } : { rate: product.taxRate, priceIncludesTax: false };
}
const toMinor = (amount: number) => Math.round(amount * 100);
function splitGst(origin: GstState, destination: GstState) {
  // Alternate rounding of odd paise so the jurisdiction totals reconcile.
  let roundCentralUp = false;
  return (amount: number): GstComponent => {
    if (origin !== destination) return { cgst: 0, sgst: 0, utgst: 0, igst: amount };
    const cgst = roundCentralUp ? Math.ceil(amount / 2) : Math.floor(amount / 2);
    if (amount % 2) roundCentralUp = !roundCentralUp;
    const local = amount - cgst;
    return { cgst, sgst: unionTerritories.has(origin) ? 0 : local, utgst: unionTerritories.has(origin) ? local : 0, igst: 0 };
  };
}

function gstMinor(taxable: number, rate: number, inclusive: boolean) {
  const basis = BigInt(toMinor(rate));
  const denominator = 10000n + (inclusive ? basis : 0n);
  return Number((BigInt(taxable) * basis + denominator / 2n) / denominator);
}

export function applyCheckoutTax(config: ConfiguredGst, business: Business,
  input: { lines: LineInput[]; discount: number; merchandiseDiscounts?: number[]; shipping: number; codFee: number; country?: string; state?: string; pickup?: boolean; gstin?: string; billingState?: string; exemption?: Exemption },
): GstSnapshot | undefined {
  const { policy } = config;
  if (!policy.enabled) return undefined;
  assertGstSeller(policy, business);
  if (input.country && input.country.toUpperCase() !== "IN") throw new AppError(422, "GST_COUNTRY_UNSUPPORTED", "This store calculates GST for domestic orders only.");
  const deliveryState = stateAliases.get(alias(input.state ?? ""));
  const destination = input.pickup ? policy.origin : deliveryState;
  if (!destination) throw new AppError(422, "GST_DESTINATION_REQUIRED", "Select the delivery state for a GST quote.");
  if (input.gstin) {
    const billingState = stateAliases.get(alias(input.billingState ?? input.state ?? ""));
    if (!billingState || !input.gstin.startsWith(billingState))
      throw new AppError(422, "GST_BILLING_STATE_MISMATCH", "Use a customer GSTIN registered in the billing state.");
    if (deliveryState && billingState !== deliveryState)
      throw new AppError(422, "GST_REGISTERED_DELIVERY_REVIEW", "Contact the store for a GST invoice when the registered billing and delivery states differ.");
  }
  const inclusive = policy.pricing === "INCLUSIVE";
  const split = splitGst(policy.origin, destination);
  const amounts = input.lines.map(line => toMinor(line.unitPrice) * line.quantity);
  const remaining = amounts.map((amount, index) => amount - (input.merchandiseDiscounts?.[index] ?? 0));
  const rest = allocateMinor(remaining, toMinor(input.discount) - amounts.reduce((sum, amount, index) => sum + amount - remaining[index]!, 0));
  const discounts = rest.map((amount, index) => amount + (input.merchandiseDiscounts?.[index] ?? 0));
  const lines: GstLine[] = input.lines.map((line, index) => {
    const product = productGst(policy, line.product), rate = input.exemption ? 0 : product.rate;
    const listedMinor = amounts[index]!, discountMinor = discounts[index]!, amount = listedMinor - discountMinor;
    const taxMinor = gstMinor(amount, rate, inclusive);
    return { variantId: line.variantId, quantity: line.quantity, hsn: product.hsn, category: product.category, rate, sourceRate: product.rate, listedMinor, discountMinor,
      taxableMinor: inclusive ? amount - taxMinor : amount, taxMinor, includedTaxMinor: inclusive ? taxMinor : 0, addedTaxMinor: inclusive ? 0 : taxMinor,
      ...split(taxMinor) };
  });
  const fees = ([["DELIVERY", input.shipping, policy.shippingRate], ["COD", input.codFee, policy.codRate]] as const).map(([name, value, rate]) => {
    const taxableMinor = toMinor(value);
    const taxMinor = gstMinor(taxableMinor, rate, false);
    return { name, taxableMinor, rate, taxMinor, ...split(taxMinor) };
  }).filter(fee => fee.taxableMinor > 0);
  const combined = [...lines, ...fees];
  const sum = (key: keyof GstComponent | "taxMinor" | "taxableMinor") => combined.reduce((total, item) => total + item[key], 0);
  return {
    version: 1, configKey: config.key, configRevision: config.revision, origin: policy.origin, destination, pricing: policy.pricing,
    supply: destination === policy.origin ? "INTRASTATE" : "INTERSTATE",
    ...(input.exemption && { exemption: { scope: "MERCHANDISE", reference: input.exemption.reference } }),
    lines, fees, taxableMinor: sum("taxableMinor"), taxMinor: sum("taxMinor"),
    includedTaxMinor: lines.reduce((sum, line) => sum + line.includedTaxMinor, 0),
    addedTaxMinor: lines.reduce((sum, line) => sum + line.addedTaxMinor, fees.reduce((sum, fee) => sum + fee.taxMinor, 0)),
    cgst: sum("cgst"), sgst: sum("sgst"), utgst: sum("utgst"), igst: sum("igst"),
    seller: { name: business.storeName, legalName: business.legalName, gstin: business.businessGstin, address: business.businessAddress,
      email: business.invoiceEmail ?? business.supportEmail, phone: business.invoicePhone ?? business.supportPhone,
      ...(business.invoiceLogoUrl && { logoUrl: business.invoiceLogoUrl }) },
    invoicePrefix: policy.invoicePrefix, creditPrefix: policy.creditPrefix,
  };
}

export function publicGstQuote(value?: GstSnapshot): GstPublicQuote | undefined {
  if (!value) return undefined;
  const { origin, destination, pricing, supply, cgst, sgst, igst, utgst, taxableMinor, taxMinor, addedTaxMinor, includedTaxMinor } = value;
  return { origin, destination, pricing, supply, cgst, sgst, igst, utgst, taxableMinor, taxMinor, addedTaxMinor, includedTaxMinor };
}

export async function verifyGstRevision(db: Db, gst: GstSnapshot, userId?: string) {
  await db.$queryRaw`SELECT \`key\` FROM \`Setting\` WHERE \`key\` = ${gst.configKey} LOCK IN SHARE MODE`;
  const current = await db.setting.findUnique({ where: { key: gst.configKey }, select: { value: true } });
  const record = policyRecord.safeParse(current?.value).data;
  if (record?.revision !== gst.configRevision)
    throw new AppError(409, "CHECKOUT_PRICE_CHANGED", "GST configuration changed. Review the updated total.");
  const key = userId && exemptionKey(userId);
  if (key) await db.$queryRaw`SELECT \`key\` FROM \`Setting\` WHERE \`key\` = ${key} LOCK IN SHARE MODE`;
  const exemption = await loadGstExemption(db, userId);
  if ((exemption?.reference ?? null) !== (gst.exemption?.reference ?? null))
    throw new AppError(409, "CHECKOUT_PRICE_CHANGED", "GST eligibility changed. Review the updated total.");
  return record.policy;
}

export async function reserveFiscalNumber(db: Db, gstin: string, prefix: string, now = new Date()): Promise<FiscalIdentity> {
  const day = indiaDay(now);
  const year = Number(day.slice(0, 4)) - (Number(day.slice(5, 7)) < 4 ? 1 : 0);
  const key = `fiscal-sequence:${gstin}:${year}:${prefix}`;
  await db.$executeRaw`INSERT INTO \`Setting\` (\`key\`, \`value\`, \`encrypted\`, \`updatedAt\`) VALUES (${key}, '{"next":1}', false, NOW(3)) ON DUPLICATE KEY UPDATE \`key\` = \`key\``;
  await db.$queryRaw`SELECT \`key\` FROM \`Setting\` WHERE \`key\` = ${key} FOR UPDATE`;
  const row = await db.setting.findUniqueOrThrow({ where: { key }, select: { value: true } });
  const { next } = z.object({ next: z.number().int().min(1).max(1_000_000) }).parse(row.value);
  if (next > 999999) throw new AppError(409, "FISCAL_SEQUENCE_EXHAUSTED", "Change the configured prefix before issuing another document.");
  await db.setting.update({ where: { key }, data: { value: { next: next + 1 } } });
  const fy = `${String(year).slice(-2)}${String(year + 1).slice(-2)}`;
  return { number: `${prefix}-${fy}-${String(next).padStart(6, "0")}`, issuedAt: now.toISOString() };
}

/** Caller holds the existing order row lock or has just inserted the order. */
export async function ensureGstInvoice(db: Db, orderId: string) {
  const order = await db.order.findUnique({ where: { id: orderId }, select: { status: true, addressSnapshot: true } });
  const snapshot = order?.addressSnapshot as (Prisma.InputJsonObject & { gst?: GstSnapshot; redacted?: boolean; invoiceIdentity?: FiscalIdentity }) | null;
  if (!snapshot?.gst || snapshot.redacted || !order || ["PENDING", "PAYMENT_PENDING", "FAILED", "CANCELLED"].includes(order.status)) return undefined;
  if (snapshot.invoiceIdentity) return snapshot.invoiceIdentity;
  const identity = await reserveFiscalNumber(db, snapshot.gst.seller.gstin, snapshot.gst.invoicePrefix);
  await db.order.update({ where: { id: orderId }, data: { addressSnapshot: { ...snapshot, invoiceIdentity: identity } } });
  return identity;
}
