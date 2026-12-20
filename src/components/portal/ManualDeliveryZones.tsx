import { Plus, Trash2 } from "lucide-react";
import type { StorefrontConfig } from "@/lib/storefront-config";
import "./manual-delivery-zones.css";

type Zone = StorefrontConfig["manualDeliveryZones"][number];

export function ManualDeliveryZones({ config, change, disabled }: {
  config: StorefrontConfig;
  change: (values: Partial<StorefrontConfig>) => void;
  disabled: boolean;
}) {
  if (!config.manualDeliveryEnabled) return null;
  const zones = config.manualDeliveryZones ?? [];
  const update = (index: number, patch: Partial<Zone>) => change({
    manualDeliveryZones: zones.map((zone, position) => position === index ? { ...zone, ...patch } : zone),
  });
  return <fieldset className="manual-delivery-zones" disabled={disabled}>
    <legend>Delivery zones by PIN code</legend>
    <p>Use 2–6 starting digits. The longest matching prefix sets the price, delivery estimate and cash-on-delivery availability.</p>
    <label className="website-setting-switch">
      <input type="checkbox" checked={config.manualDeliveryZonesOnly} onChange={event => change({ manualDeliveryZonesOnly: event.target.checked })} />
      <span><b>Deliver only to configured PIN codes</b><small>When off, other PIN codes use the default delivery settings.</small></span>
    </label>
    {zones.map((zone, index) => <fieldset className="manual-delivery-zone" key={index}>
      <legend>Zone {index + 1}</legend>
      <div className="form-row">
        <label>Delivery label<input value={zone.name} onChange={event => update(index, { name: event.target.value })} maxLength={60} placeholder="Hyderabad standard delivery" /></label>
        <label>PIN prefix<input value={zone.postalPrefix} onChange={event => update(index, { postalPrefix: event.target.value.replace(/\D/g, "") })} inputMode="numeric" maxLength={6} placeholder="500" /></label>
      </div>
      <div className="form-row">
        <label>Delivery charge (₹)<input type="number" min="0" max="100000" step="0.01" value={zone.deliveryCharge} onChange={event => update(index, { deliveryCharge: Number(event.target.value) })} /></label>
        <label>Earliest day<input type="number" min="1" max="60" value={zone.deliveryMinDays} onChange={event => update(index, { deliveryMinDays: Number(event.target.value) })} /></label>
        <label>Latest day<input type="number" min="1" max="60" value={zone.deliveryMaxDays} onChange={event => update(index, { deliveryMaxDays: Number(event.target.value) })} /></label>
      </div>
      <div className="manual-delivery-zone-actions">
        <label><input type="checkbox" checked={zone.acceptsCod} onChange={event => update(index, { acceptsCod: event.target.checked })} /> Allow cash on delivery</label>
        <button className="secondary" type="button" aria-label={`Remove delivery zone ${index + 1}`} onClick={() => change({ manualDeliveryZones: zones.filter((_, position) => position !== index) })}><Trash2 /> Remove</button>
      </div>
    </fieldset>)}
    <button className="secondary" type="button" disabled={zones.length >= 30} onClick={() => change({ manualDeliveryZones: [...zones, {
      name: "", postalPrefix: "", deliveryCharge: config.deliveryCharge, deliveryMinDays: config.deliveryMinDays,
      deliveryMaxDays: config.deliveryMaxDays, acceptsCod: config.codEnabled,
    }] })}><Plus /> Add delivery zone</button>
  </fieldset>;
}
