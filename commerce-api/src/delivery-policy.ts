export type ManualDeliveryZone = {
  name: string;
  postalPrefix: string;
  deliveryCharge: number;
  deliveryMinDays: number;
  deliveryMaxDays: number;
  acceptsCod: boolean;
};

export type DeliveryPolicy = {
  freeShippingThreshold: number;
  manualDeliveryEnabled: boolean;
  deliveryCharge: number;
  deliveryMinDays: number;
  deliveryMaxDays: number;
  manualDeliveryZones?: ManualDeliveryZone[];
  manualDeliveryZonesOnly?: boolean;
  configuredDeliveryEnabled?: boolean;
  configuredDelivery?: { services: unknown[] };
  settingsLoaded?: boolean;
};

const rupees = (amount: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: Number.isInteger(amount) ? 0 : 2 }).format(amount);
export const hasManualDeliveryZones = (policy: DeliveryPolicy) => policy.manualDeliveryEnabled && Boolean(policy.manualDeliveryZones?.length || policy.configuredDeliveryEnabled || policy.configuredDelivery?.services.length);
export function matchManualDeliveryZone(policy: DeliveryPolicy, postalCode: string) {
  return policy.manualDeliveryZones?.reduce<ManualDeliveryZone | undefined>((best, zone) =>
    postalCode.startsWith(zone.postalPrefix) && (!best || zone.postalPrefix.length > best.postalPrefix.length) ? zone : best, undefined);
}
export const freeDeliveryQualifies = (policy: DeliveryPolicy, subtotal: number) => policy.freeShippingThreshold === 0 || (policy.manualDeliveryEnabled && !hasManualDeliveryZones(policy) && policy.deliveryCharge === 0) || subtotal >= policy.freeShippingThreshold;
export const deliveryEstimate = (policy: DeliveryPolicy) => `${policy.deliveryMinDays === policy.deliveryMaxDays ? policy.deliveryMaxDays : `${policy.deliveryMinDays}–${policy.deliveryMaxDays}`} business days`;
export function deliveryAnnouncement(policy: DeliveryPolicy) {
  if (policy.settingsLoaded === false) return "Delivery details at checkout";
  if (hasManualDeliveryZones(policy)) return policy.freeShippingThreshold === 0 ? "Free delivery to serviceable PIN codes" : "Delivery charges and dates by PIN code";
  if (policy.freeShippingThreshold === 0 || (policy.manualDeliveryEnabled && policy.deliveryCharge === 0)) return "Free delivery on every order";
  const free = `Free delivery on ${rupees(policy.freeShippingThreshold)}+ item subtotal`;
  return policy.manualDeliveryEnabled ? `${rupees(policy.deliveryCharge)} delivery · ${free}` : free;
}
/** Delivery prices have one source: the delivery settings, never custom copy. */
export const additionalAnnouncement = (value: string) => /\b(?:free\s+(?:delivery|shipping)|(?:delivery|shipping)\s+(?:fee|charges?))\b/i.test(value) ? "" : value;
