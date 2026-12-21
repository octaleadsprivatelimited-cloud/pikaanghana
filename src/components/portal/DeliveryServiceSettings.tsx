import { useEffect, useState, type ReactNode } from "react";
import "./delivery-services.css";
import { commerceApi } from "@/lib/commerce-api";
import { useStorefrontConfig } from "@/lib/storefront-config";
import { gramsPerUnit, millimetersPerUnit, type StoreLengthUnit } from "../../../commerce-api/src/locale-presentation";
import {
  deliveryKinds, emptyDeliveryConfig, type ConfiguredDelivery, type DeliveryService, type DeliveryZone, type PackagePreset, type ShippingProfile,
} from "../../../commerce-api/src/delivery-service-contract";

type Props = { value?: ConfiguredDelivery; disabled?: boolean; weightUnit?: "g" | "kg"; lengthUnit?: StoreLengthUnit; onChange: (value: ConfiguredDelivery) => void };
const labels = ["Standard", "Express", "Same day", "Next day", "Local delivery", "Store pickup"];
const serviceKinds = deliveryKinds.map((id, index) => ({ id, label: labels[index]! }));
const packageKinds = [{ id: "BOX", label: "Box" }, { id: "MAILER", label: "Mailer" }, { id: "ENVELOPE", label: "Envelope" }];
const chargeKinds = [
  { id: "FLAT", label: "Flat rate" }, { id: "FREE", label: "Free" }, { id: "WEIGHT", label: "Weight based" },
  { id: "PRICE", label: "Order subtotal band" }, { id: "PRODUCT", label: "Per product unit" },
];
const assignmentKinds = [{ id: "PRIORITY", label: "Merchant priority" }, { id: "LOWEST_COST", label: "Lowest quoted price" }, { id: "FASTEST", label: "Earliest quoted delivery" }];
const emptyPickup = { label: "", address: "", hours: "" };
const permittedCode = (value: string) => value.toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 36);
const csvValues = (value: string) => value.split(",").map(part => part.trim()).filter(Boolean);
const catalogUuid = "Use comma-separated IDs from each product or variant in the admin catalog.";

type ProductChoice = { id: string; name: string };
function ProfileCatalogPicker({ profile, change }: { profile: ShippingProfile; change: (patch: Partial<ShippingProfile>) => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ProductChoice[]>([]);
  const [selected, setSelected] = useState<ProductChoice>();
  const [variants, setVariants] = useState<Array<{ id: string; sku: string; title: string }>>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    if (query.trim().length < 2) return;
    let active = true;
    const timer = window.setTimeout(() => {
      const search = new URLSearchParams({ search: query.trim(), limit: "8" });
      void commerceApi<{ items: ProductChoice[] }>(`/api/v1/admin/products?${search}`).then(result => {
        if (active) setResults(result.items || []);
      }).catch(() => { if (active) setError("Products could not be loaded. Use the catalog IDs or retry the search."); });
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [query]);
  useEffect(() => {
    if (!selected) return;
    let active = true;
    void commerceApi<{ variants: Array<{ id: string; sku: string; title: string }> }>(`/api/v1/admin/products/${encodeURIComponent(selected.id)}`).then(result => {
      if (active) setVariants(Array.isArray(result.variants) ? result.variants : []);
    }).catch(() => { if (active) setError("Product options could not be loaded."); });
    return () => { active = false; };
  }, [selected]);
  const toggle = (ids: string[], id: string) => ids.includes(id) ? ids.filter(value => value !== id) : [...ids, id];
  return <details><summary>Choose products or variants</summary>
    {error && <p role="alert">{error}</p>}
    <label>Search products<input value={query} onChange={event => { setResults([]); setError(""); setQuery(event.target.value); }} maxLength={100} /></label>
    {results.map(product => <button className="secondary" type="button" key={product.id} onClick={() => { setVariants([]); setError(""); setSelected(product); }}>{product.name}</button>)}
    {selected && <fieldset><legend>{selected.name}</legend>
      <label><input type="checkbox" checked={profile.productIds.includes(selected.id)} disabled={!profile.productIds.includes(selected.id) && profile.productIds.length >= 50}
        onChange={() => change({ productIds: toggle(profile.productIds, selected.id) })} /> Apply to all product variants</label>
      {variants.map(variant => <label key={variant.id}><input type="checkbox" checked={profile.variantIds.includes(variant.id)} disabled={!profile.variantIds.includes(variant.id) && profile.variantIds.length >= 50}
        onChange={() => change({ variantIds: toggle(profile.variantIds, variant.id) })} /> {variant.title} · {variant.sku}</label>)}
    </fieldset>}
  </details>;
}

function Text({ name, value, change, maxLength = 100, code }: { name: string; value: string; change: (value: string) => void; maxLength?: number; code?: boolean }) {
  return <label>{name}<input value={value} maxLength={maxLength} onChange={event => change(code ? permittedCode(event.target.value) : event.target.value)} /></label>;
}
function List({ name, values, change }: { name: string; values: string[]; change: (value: string[]) => void }) {
  return <label>{name}<input key={values.join(",")} defaultValue={values.join(", ")} onBlur={event => change(csvValues(event.target.value))} /></label>;
}
function NumberField({ name, value, change, max = 100000, step = 1 }: { name: string; value: number; change: (value: number) => void; max?: number; step?: number }) {
  return <label>{name}<input type="number" min="0" max={max} step={step} value={value} onChange={event => change(Number(event.target.value))} /></label>;
}
function Select({ name, value, change, items, empty }: { name: string; value: string; change: (value: string) => void; items: { id: string; label: string }[]; empty?: string }) {
  return <label>{name}<select value={value} onChange={event => change(event.target.value)}>
    {empty && <option value="">{empty}</option>}
    {items.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
  </select></label>;
}
function Remove({ label, remove }: { label: string; remove: () => void }) {
  return <button className="secondary danger" type="button" onClick={remove}>Remove {label}</button>;
}
function Group({ label, children, add, remaining }: { label: string; children: ReactNode; add: () => void; remaining: boolean }) {
  return <details className="delivery-config-group"><summary>{label}</summary>
    {children}
    <button className="secondary" type="button" disabled={!remaining} onClick={add}>Add {label.toLowerCase().replace(/s$/, "")}</button>
  </details>;
}
const generatedId = (prefix: string, rows: { id: string }[]) => {
  let n = 1;
  while (rows.some(row => row.id === `${prefix}_${n}`)) n++;
  return `${prefix}_${n}`;
};

export function DeliveryServiceSettings({ value = emptyDeliveryConfig, disabled, lengthUnit: lengthOverride, weightUnit: weightOverride, onChange }: Props) {
  const config = useStorefrontConfig();
  const lengthUnit = lengthOverride ?? config.lengthUnit ?? "mm", weightUnit = weightOverride ?? config.weightUnit ?? "g";
  const weightFactor = gramsPerUnit(weightUnit), lengthFactor = millimetersPerUnit(lengthUnit);
  const set = <K extends keyof ConfiguredDelivery>(key: K, next: ConfiguredDelivery[K]) => onChange({ ...value, [key]: next });
  const replace = <K extends "zones" | "services" | "profiles" | "packages">(key: K, index: number, next: ConfiguredDelivery[K][number] | null) =>
    set(key, value[key].flatMap((item, position) => position === index ? next ? [next] : [] : [item]) as ConfiguredDelivery[K]);
  return <details className="delivery-config"><summary>Delivery services, rates and pickup</summary>
    <p>These services are offered when manual delivery is enabled. Checkout matches the delivery address, products and payment method before offering rates.</p>
    <fieldset disabled={disabled}>
      <Select name="Default rate selection" value={value.assignment} items={assignmentKinds} change={entry => set("assignment", entry as ConfiguredDelivery["assignment"])} />
      <label><input type="checkbox" checked={value.legacyFallback} onChange={event => set("legacyFallback", event.target.checked)} /> Keep the legacy standard rate where available</label>
      <Group label="Zones" remaining={value.zones.length < 25} add={() => set("zones", [...value.zones, { id: generatedId("ZONE", value.zones), label: "New zone", country: "IN", state: "", city: "", pinPrefixes: [] }])}>
        {value.zones.map((zone, index) => {
          const save = (patch: Partial<DeliveryZone>) => replace("zones", index, { ...zone, ...patch });
          return <section key={index}><h4>{zone.label}</h4><div className="form-row">
            <Text name="Zone name" value={zone.label} change={label => save({ label })} />
            <label>Country<input value="India" readOnly /></label>
            <Text name="State or union territory (optional)" value={zone.state} change={state => save({ state })} />
            <Text name="City (optional)" value={zone.city} change={city => save({ city })} />
            <List name="PIN prefixes, comma-separated (optional)" values={zone.pinPrefixes} change={pinPrefixes => save({ pinPrefixes })} />
          </div><Remove label="zone" remove={() => replace("zones", index, null)} /></section>;
        })}
      </Group>
      <Group label="Packages" remaining={value.packages.length < 16} add={() => set("packages", [...value.packages, { id: generatedId("PACKAGE", value.packages), label: "New package", type: "BOX", weightGrams: 100, lengthMm: 300, widthMm: 220, heightMm: 90 }])}>
        {value.packages.map((item, index) => {
          const save = (patch: Partial<PackagePreset>) => replace("packages", index, { ...item, ...patch });
          return <section key={index}><h4>{item.label}</h4><div className="form-row">
            <Text name="Package name" value={item.label} change={label => save({ label })} />
            <Select name="Type" value={item.type} items={packageKinds} change={type => save({ type: type as PackagePreset["type"] })} />
            <NumberField name={`Empty package weight (${weightUnit})`} value={item.weightGrams / weightFactor} max={100000 / weightFactor} step={1 / weightFactor} change={weight => save({ weightGrams: Math.round(weight * weightFactor) })} />
            <NumberField name={`Length (${lengthUnit})`} value={item.lengthMm / lengthFactor} max={3000 / lengthFactor} step={1 / lengthFactor} change={length => save({ lengthMm: Math.round(length * lengthFactor) })} />
            <NumberField name={`Width (${lengthUnit})`} value={item.widthMm / lengthFactor} max={3000 / lengthFactor} step={1 / lengthFactor} change={width => save({ widthMm: Math.round(width * lengthFactor) })} />
            <NumberField name={`Height (${lengthUnit})`} value={item.heightMm / lengthFactor} max={3000 / lengthFactor} step={1 / lengthFactor} change={height => save({ heightMm: Math.round(height * lengthFactor) })} />
          </div><Remove label="package" remove={() => replace("packages", index, null)} /></section>;
        })}
      </Group>
      <Group label="Shipping profiles" remaining={value.profiles.length < 16} add={() => set("profiles", [...value.profiles, { id: generatedId("PROFILE", value.profiles), label: "New profile", packageId: "", productIds: [], variantIds: [], perUnitAmount: 0 }])}>
        <p>{catalogUuid}</p>
        {value.profiles.map((profile, index) => {
          const save = (patch: Partial<ShippingProfile>) => replace("profiles", index, { ...profile, ...patch });
          return <section key={index}><h4>{profile.label}</h4><div className="form-row">
            <Text name="Profile name" value={profile.label} change={label => save({ label })} />
            <List name="Product IDs" values={profile.productIds} change={productIds => save({ productIds })} />
            <List name="Variant IDs" values={profile.variantIds} change={variantIds => save({ variantIds })} />
            <Select name="Default package" value={profile.packageId} items={value.packages} empty="No default" change={packageId => save({ packageId })} />
            <NumberField name="Per-unit surcharge (₹)" value={profile.perUnitAmount} step={0.01} change={perUnitAmount => save({ perUnitAmount })} />
          </div><ProfileCatalogPicker profile={profile} change={save} /><Remove label="profile" remove={() => replace("profiles", index, null)} /></section>;
        })}
      </Group>
      <Group label="Services" remaining={value.services.length < 30} add={() => set("services", [...value.services, {
        id: generatedId("SERVICE", value.services), label: "New service", courier: "", kind: "STANDARD", zoneId: "",
        profileIds: [], chargeType: "FLAT", baseAmount: 0, stepGrams: 500, stepAmount: 0, minimumSubtotal: 0, maximumSubtotal: 0,
        maximumWeightGrams: 0, etaMinDays: 3, etaDays: 5, acceptsCod: false, eligibleForFreeDelivery: true, packageId: "", volumetricDivisor: 0,
        priority: value.services.length * 10, pickup: emptyPickup,
      }])}>
        {value.services.map((service, index) => {
          const save = (patch: Partial<DeliveryService>) => replace("services", index, { ...service, ...patch });
          return <section key={index}><h4>{service.label}</h4><div className="form-row">
            <Text name="Service label" value={service.label} change={label => save({ label })} />
            <Select name="Delivery method" value={service.kind} items={serviceKinds} change={kind => save({ kind: kind as DeliveryService["kind"], ...(kind === "SAME_DAY" ? { etaMinDays: 0, etaDays: 0 } : kind === "NEXT_DAY" ? { etaMinDays: 1, etaDays: 1 } : {}) })} />
            <Select name="Zone" value={service.zoneId} items={value.zones} empty="All India" change={zoneId => save({ zoneId })} />
            {service.kind === "PICKUP" ? <>
              <Text name="Pickup location" value={service.pickup.label} change={label => save({ pickup: { ...service.pickup, label } })} />
              <Text name="Pickup address" value={service.pickup.address} maxLength={300} change={address => save({ pickup: { ...service.pickup, address } })} />
              <Text name="Collection hours" value={service.pickup.hours} maxLength={160} change={hours => save({ pickup: { ...service.pickup, hours } })} />
            </> : <Text name="Courier" value={service.courier} change={courier => save({ courier })} />}
            <Select name="Rate type" value={service.chargeType} items={chargeKinds} change={chargeType => save({ chargeType: chargeType as DeliveryService["chargeType"] })} />
            {service.chargeType !== "FREE" && <NumberField name="Base charge (₹)" value={service.baseAmount} step={0.01} change={baseAmount => save({ baseAmount })} />}
            {service.chargeType === "WEIGHT" && <NumberField name="Weight increment (g)" value={service.stepGrams} change={stepGrams => save({ stepGrams })} />}
            {["WEIGHT", "PRODUCT"].includes(service.chargeType) && <NumberField name={service.chargeType === "WEIGHT" ? "Charge per increment (₹)" : "Default per unit (₹)"} value={service.stepAmount} step={0.01} change={stepAmount => save({ stepAmount })} />}
            <NumberField name="Minimum subtotal (₹)" value={service.minimumSubtotal} step={0.01} change={minimumSubtotal => save({ minimumSubtotal })} />
            <NumberField name="Maximum subtotal (₹), 0 for no limit" value={service.maximumSubtotal} step={0.01} change={maximumSubtotal => save({ maximumSubtotal })} />
            <NumberField name="Maximum chargeable parcel weight (g), 0 for no limit" value={service.maximumWeightGrams} max={1000000} change={maximumWeightGrams => save({ maximumWeightGrams })} />
            <NumberField name="Earliest business day" value={service.etaMinDays} max={60} change={etaMinDays => save({ etaMinDays })} />
            <NumberField name="Latest business day" value={service.etaDays} max={60} change={etaDays => save({ etaDays })} />
            <Select name="Package override" value={service.packageId} items={value.packages} empty="Use profile package" change={packageId => save({ packageId })} />
            <NumberField name="Volumetric divisor, 0 to disable" value={service.volumetricDivisor} max={10000} change={volumetricDivisor => save({ volumetricDivisor })} />
            <NumberField name="Priority (lower appears first)" value={service.priority} max={1000} change={priority => save({ priority })} />
          </div>
          {value.profiles.length > 0 && <div role="group" aria-label={`Eligible profiles for ${service.label}`}>
            {value.profiles.map(profile => <label key={profile.id}><input type="checkbox" checked={service.profileIds.includes(profile.id)} onChange={event => save({ profileIds: event.target.checked ? [...service.profileIds, profile.id] : service.profileIds.filter(id => id !== profile.id) })} /> {profile.label}</label>)}
          </div>}
          <label><input type="checkbox" checked={service.acceptsCod} onChange={event => save({ acceptsCod: event.target.checked })} /> {service.kind === "PICKUP" ? "Accept payment on collection" : "Accept cash on delivery"}</label>
          <label><input type="checkbox" checked={service.eligibleForFreeDelivery} onChange={event => save({ eligibleForFreeDelivery: event.target.checked })} /> Can qualify for cart-wide free delivery</label>
          <Remove label="service" remove={() => replace("services", index, null)} /></section>;
        })}
      </Group>
    </fieldset>
  </details>;
}
