import { z } from "zod";
import type { ShippingInput, ShippingRate } from "./contracts.js";
import { deliveryKinds, emptyDeliveryConfig, type ConfiguredDelivery, type DeliveryRateExtras } from "./delivery-service-contract.js";
import { matchManualDeliveryZone, type DeliveryPolicy } from "./delivery-policy.js";
import { AppError } from "./errors.js";

const id = z.string().trim().regex(/^[A-Z][A-Z0-9_-]{1,35}$/);
const display = z.string().trim().min(2).max(100);
const emptyId = z.union([id, z.literal("")]);
const amount = z.number().min(0).max(100_000).multipleOf(0.01);
const integer = (max: number) => z.number().int().nonnegative().max(max);
const dims = z.number().int().min(5).max(3000);
const pickup = z.object({ label: z.string().trim().max(100), address: z.string().trim().max(300), hours: z.string().trim().max(160) }).strict();

export const configuredDeliverySchema = z.object({
  assignment: z.enum(["PRIORITY", "LOWEST_COST", "FASTEST"]),
  legacyFallback: z.boolean(),
  zones: z.array(z.object({
    id, label: display, country: z.literal("IN"), state: z.string().trim().max(100), city: z.string().trim().max(100),
    pinPrefixes: z.array(z.string().trim().regex(/^[1-9]\d{1,5}$/)).max(50),
  }).strict()).max(25),
  profiles: z.array(z.object({
    id, label: display, variantIds: z.array(z.string().uuid()).max(50), productIds: z.array(z.string().uuid()).max(50),
    perUnitAmount: amount, packageId: emptyId,
  }).strict()).max(16),
  packages: z.array(z.object({
    id, label: display, type: z.enum(["BOX", "MAILER", "ENVELOPE"]), weightGrams: integer(100_000),
    lengthMm: dims, widthMm: dims, heightMm: dims,
  }).strict()).max(16),
  services: z.array(z.object({
    id, label: display, courier: z.string().trim().max(100), kind: z.enum(deliveryKinds), zoneId: emptyId,
    profileIds: z.array(id).max(16), chargeType: z.enum(["FLAT", "FREE", "WEIGHT", "PRICE", "PRODUCT"]),
    baseAmount: amount, stepGrams: integer(100_000), stepAmount: amount,
    minimumSubtotal: amount, maximumSubtotal: amount, maximumWeightGrams: integer(1_000_000),
    etaMinDays: integer(60), etaDays: integer(60), acceptsCod: z.boolean(), eligibleForFreeDelivery: z.boolean(),
    packageId: emptyId, volumetricDivisor: integer(10_000), priority: integer(1000), pickup,
  }).strict()).max(30),
}).strict().superRefine((value, ctx) => {
  const issue = (path: (number | string)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  for (const key of ["zones", "profiles", "packages", "services"] as const)
    if (new Set(value[key].map(row => row.id)).size !== value[key].length) issue([key], "Use a different ID for each entry.");
  const zones = new Map(value.zones.map(row => [row.id, row]));
  const packages = new Set(value.packages.map(row => row.id));
  const profileIds = new Set(value.profiles.map(row => row.id));
  const productIds = new Set<string>(), variantIds = new Set<string>();
  for (const [index, zone] of value.zones.entries())
    if ((zone.state || zone.city) && !zone.pinPrefixes.length)
      issue(["zones", index, "pinPrefixes"], "Bind a state or city zone to at least one Indian PIN prefix.");
  for (const [index, profile] of value.profiles.entries()) {
    if (!profile.productIds.length && !profile.variantIds.length) issue(["profiles", index], "Assign at least one product or variant.");
    if (profile.packageId && !packages.has(profile.packageId)) issue(["profiles", index, "packageId"], "Choose an existing package.");
    for (const [key, assigned] of [["productIds", productIds], ["variantIds", variantIds]] as const) for (const assignedId of profile[key]) {
      if (assigned.has(assignedId)) issue(["profiles", index, key], "Assign each product or variant to one profile.");
      assigned.add(assignedId);
    }
  }
  for (const [index, service] of value.services.entries()) {
    const path = ["services", index];
    const zone = zones.get(service.zoneId);
    if (service.id === "MANUAL") issue(path, "MANUAL is reserved for the legacy rate.");
    if (service.zoneId && !zone) issue(path, "Choose an existing delivery zone.");
    if (service.packageId && !packages.has(service.packageId)) issue(path, "Choose an existing package.");
    if (service.profileIds.some(prof => !profileIds.has(prof))) issue(path, "Choose existing profiles.");
    if (service.etaDays < service.etaMinDays || service.maximumSubtotal && service.maximumSubtotal < service.minimumSubtotal)
      issue(path, "Maximums must be greater than or equal to minimums.");
    if (service.chargeType === "WEIGHT" && !service.stepGrams) issue(path, "Enter the weight increment in grams.");
    if (service.volumetricDivisor && service.volumetricDivisor < 1000) issue(path, "Use a volumetric divisor between 1000 and 10000.");
    if (["SAME_DAY", "NEXT_DAY", "LOCAL"].includes(service.kind) && !zone?.pinPrefixes.length)
      issue(path, "Local and priority delivery require a PIN zone.");
    if (service.kind === "SAME_DAY" && service.etaDays !== 0 || service.kind === "NEXT_DAY" && (service.etaMinDays !== 1 || service.etaDays !== 1))
      issue(path, "Same-day service needs 0 days and next-day needs 1 day.");
    if (service.kind === "PICKUP" && ![service.pickup.label, service.pickup.address, service.pickup.hours].every(Boolean))
      issue(path, "Pickup requires a location, address and collection hours.");
    if (service.kind !== "PICKUP" && !service.courier) issue(path, "Enter a courier for this service.");
  }
});

type ExtendedPolicy = DeliveryPolicy & { configuredDelivery?: ConfiguredDelivery };
export function configuredDeliveryHasRegionalServices(config?: ConfiguredDelivery) {
  return Boolean(config?.zones.some(zone => zone.city || zone.state));
}
export type DeliveryLine = {
  productId: string;
  variantId: string;
  quantity: number;
  weightGrams: number;
  packageLengthMm?: number | null;
  packageWidthMm?: number | null;
  packageHeightMm?: number | null;
};
export type ManualDeliveryInput = Pick<ShippingInput, "destination" | "weightGrams" | "cod"> & {
  subtotal?: number; country?: string; state?: string; city?: string; lines?: DeliveryLine[];
};

const normalizedPlace = (value = "") => value.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-IN");

export function getManualDeliveryRates(policy: ExtendedPolicy, input: ManualDeliveryInput): ShippingRate[] {
  if (!/^[1-9]\d{5}$/.test(input.destination)) throw new AppError(422, "INVALID_PIN_CODE", "Enter a valid Indian PIN code");
  if (input.country && input.country.toUpperCase() !== "IN") throw new AppError(422, "DELIVERY_COUNTRY_NOT_SUPPORTED", "Delivery is available within India");
  const config = policy.configuredDelivery ?? emptyDeliveryConfig;
  const zones = new Map(config.zones.map(row => [row.id, row]));
  const packages = new Map(config.packages.map(row => [row.id, row]));
  const variantProfiles = new Map(config.profiles.flatMap(profile => profile.variantIds.map(variantId => [variantId, profile] as const)));
  const productProfiles = new Map(config.profiles.flatMap(profile => profile.productIds.map(productId => [productId, profile] as const)));
  const lines = (input.lines ?? []).map(line => ({ line, profile: variantProfiles.get(line.variantId) ?? productProfiles.get(line.productId) }));
  const zone = matchManualDeliveryZone(policy, input.destination);
  const zoneRatesAvailable = config.services.flatMap((service) => {
    const area = zones.get(service.zoneId);
    if (area && (
      (area.country !== (input.country?.toUpperCase() || "IN")) ||
      (area.state && normalizedPlace(area.state) !== normalizedPlace(input.state)) ||
      (area.city && normalizedPlace(area.city) !== normalizedPlace(input.city)) ||
      (area.pinPrefixes.length && !area.pinPrefixes.some(prefix => input.destination.startsWith(prefix)))
    )) return [];
    if (service.profileIds.length && (!lines.length || lines.some(({ profile }) => !profile || !service.profileIds.includes(profile.id)))) return [];
    if (service.minimumSubtotal > (input.subtotal ?? 0) || (service.maximumSubtotal && service.maximumSubtotal < (input.subtotal ?? 0))) return [];
    const linePresets = new Set(lines.map(({ profile }) => profile?.packageId).filter((entry): entry is string => Boolean(entry)));
    const packageId = service.packageId || (linePresets.size === 1 ? [...linePresets][0] : undefined);
    const preset = packageId ? packages.get(packageId) : undefined;
    const volumetric = service.volumetricDivisor === 0 ? 0 : Math.ceil(Math.max(
      preset ? preset.lengthMm * preset.widthMm * preset.heightMm : 0,
      lines.reduce((sum, { line }) => sum + (line.packageLengthMm ?? 0) * (line.packageWidthMm ?? 0) * (line.packageHeightMm ?? 0) * line.quantity, 0),
    ) / service.volumetricDivisor);
    // Cubic millimetres divided by the cm³/kg divisor equals grams.
    const weightGrams = Math.max(input.weightGrams + (preset?.weightGrams ?? 0), volumetric);
    if (service.maximumWeightGrams && service.maximumWeightGrams < weightGrams) return [];
    let charge = service.chargeType === "FREE" ? 0 : service.baseAmount;
    if (service.chargeType === "WEIGHT") charge += Math.ceil(weightGrams / service.stepGrams) * service.stepAmount;
    if (service.chargeType === "PRODUCT") charge += lines.reduce((sum, { line, profile }) => sum + line.quantity * (profile?.perUnitAmount ?? service.stepAmount), 0);
    if (!Number.isFinite(charge) || charge > 100_000) return [];
    const rate: ShippingRate = {
      service: service.id, label: service.label, amount: { amount: Math.round(charge * 100) / 100, currency: "INR" },
      etaDays: service.etaDays, etaMinDays: service.etaMinDays,
      fulfillment: service.kind, courier: service.courier || undefined, package: preset, chargeableWeightGrams: weightGrams,
      pickup: service.kind === "PICKUP" ? service.pickup : undefined,
      eligibleForFreeDelivery: service.eligibleForFreeDelivery,
    };
    return [{ rate, acceptsCod: service.acceptsCod, priority: service.priority }];
  });
  const compared = zoneRatesAvailable.filter(option => !input.cod || option.acceptsCod);
  if (config.legacyFallback && (!policy.manualDeliveryZonesOnly || zone) && (!input.cod || !zone || zone.acceptsCod)) {
    const rate = zone || policy;
    compared.push({ rate: { service: "MANUAL", label: zone?.name || "Standard delivery", amount: { amount: rate.deliveryCharge, currency: "INR" }, etaDays: rate.deliveryMaxDays, etaMinDays: rate.deliveryMinDays }, priority: 1000, acceptsCod: !zone || zone.acceptsCod });
  }
  if (input.cod && !compared.length && (zoneRatesAvailable.length || config.legacyFallback && zone && !zone.acceptsCod))
    throw new AppError(422, "COD_PINCODE_UNAVAILABLE", "Cash on delivery is unavailable for this PIN code. Choose online payment if available.");
  return compared.sort((left,right) => {
    const amount = left.rate.amount.amount - right.rate.amount.amount;
    const speed = left.rate.etaDays - right.rate.etaDays;
    const order = config.assignment === "LOWEST_COST" ? amount || speed : config.assignment === "FASTEST" ? speed || amount : 0;
    return order || left.priority - right.priority || left.rate.service.localeCompare(right.rate.service);
  }).map(({ rate }) => rate);
}

export function deliveryRateExtras(rate: ShippingRate): DeliveryRateExtras {
  return {
    ...(rate.fulfillment && { fulfillment: rate.fulfillment }),
    ...(rate.courier && { courier: rate.courier }),
    ...(rate.pickup && { pickup: rate.pickup }),
    ...(rate.package && { package: rate.package }),
    ...(rate.chargeableWeightGrams !== undefined && { chargeableWeightGrams: rate.chargeableWeightGrams }),
    ...(rate.eligibleForFreeDelivery !== undefined && { eligibleForFreeDelivery: rate.eligibleForFreeDelivery }),
  };
}
