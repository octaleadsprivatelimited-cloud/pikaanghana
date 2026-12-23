import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Plus, Save, X, Zap } from "lucide-react";
import { toast } from "sonner";
import { commerceApi } from "@/lib/commerce-api";
import { emptyPromotions, type Announcement, type Banner, type CampaignBase, type Popup, type PromotionConfig } from "@/lib/promotions";

import "./popup-settings.css";

const popupPages = [
  ["HOME", "Home"], ["SHOP", "Shop"], ["PRODUCT", "Product pages"],
  ["SALE", "Sale"], ["LANDING", "Landing pages"], ["CART", "Bag"],
] as const;

function PopupSettings({ item, update }: { item: Popup; update: (patch: Partial<Popup>) => void }) {
  const pages = item.pages?.includes("ALL") || !item.pages?.length
    ? popupPages.map(([key]) => key).filter(key => key !== "CART")
    : item.pages;
  return <div className="popup-settings">
    <fieldset>
      <legend>Show on</legend>
      {popupPages.map(([key, label]) => (
        <label key={key}>
          <input type="checkbox" checked={pages.some(page => page === key)}
            disabled={pages.length === 1 && pages[0] === key}
            onChange={event => update({ pages: event.target.checked ? [...pages, key] : pages.filter(page => page !== key) })} />
          {label}
        </label>
      ))}
    </fieldset>
    <div className="form-row">
      <label>Screen position
        <select value={item.position ?? "CENTER"} onChange={event => update({ position: event.target.value as Popup["position"] })}>
          <option value="CENTER">Centre</option>
          <option value="TOP_LEFT">Top left</option>
          <option value="TOP_RIGHT">Top right</option>
          <option value="BOTTOM_LEFT">Bottom left</option>
          <option value="BOTTOM_RIGHT">Bottom right</option>
        </select>
      </label>
      <label>Button label<input maxLength={40} value={item.buttonLabel} onChange={event => update({ buttonLabel: event.target.value })} /></label>
    </div>
    <label>Button URL
      <input maxLength={300} inputMode="url" autoCapitalize="none" spellCheck={false} placeholder="/sale" value={item.buttonUrl}
        onChange={event => update({ buttonUrl: event.target.value })} />
      <small>Use a store path such as /shop, /sale or /lp/summer, or an external HTTPS link.</small>
    </label>
    <label className="popup-new-tab">
      <input type="checkbox" checked={item.openInNewTab ?? false} onChange={event => update({ openInNewTab: event.target.checked })} />
      Open link in a new tab
    </label>
  </div>;
}

const couponLabel = (coupon: Record<string, unknown>) => !coupon.enabled ? "Paused"
  : new Date(coupon.startsAt as string | number).getTime() > Date.now() ? "Scheduled"
  : new Date(coupon.endsAt as string | number).getTime() < Date.now() ? "Expired"
  : typeof coupon.usageLimit === "number" && Number(coupon.used) >= coupon.usageLimit ? "Exhausted" : "Active";

const localDateTime = (value: string) => {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

function CampaignSchedule({ item, onChange }: { item: CampaignBase; onChange: (patch: Partial<CampaignBase>) => void }) {
  return <div className="form-row">
    <label>Starts at (local time)<input type="datetime-local" value={localDateTime(item.startsAt)} onChange={event => onChange({ startsAt: event.target.value ? new Date(event.target.value).toISOString() : "" })} /></label>
    <label>Ends at (local time)<input type="datetime-local" value={localDateTime(item.endsAt)} onChange={event => onChange({ endsAt: event.target.value ? new Date(event.target.value).toISOString() : "" })} /></label>
    <label>Audience<select value={item.audience} onChange={event => onChange({ audience: event.target.value as CampaignBase["audience"] })}>
      <option value="ALL">All visitors</option><option value="NEW_VISITORS">New visitors</option><option value="RETURNING_VISITORS">Returning visitors</option>
    </select></label>
  </div>;
}

export function AdminPromotionsWorkspace() {
  const [config, setConfig] = useState<PromotionConfig>(emptyPromotions);
  const [coupons, setCoupons] = useState<Record<string, unknown>[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [mutationError, setMutationError] = useState("");
  const mutation = useRef(false);
  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [campaigns, offers] = await Promise.all([
        commerceApi<PromotionConfig>("/api/v1/admin/promotions"),
        commerceApi<Record<string, unknown>[]>("/api/v1/admin/coupons"),
      ]);
      setConfig(campaigns);
      setCoupons(offers);
      setDirty(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Promotions could not be loaded");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const update = (change: (current: PromotionConfig) => PromotionConfig) => {
    if (mutation.current) return;
    setConfig(change);
    setDirty(true);
  };
  const save = async () => {
    if (mutation.current) return;
    const invalidSchedule = [...config.announcementBars, ...config.banners, ...config.popups]
      .find(item => item.startsAt && item.endsAt && Date.parse(item.endsAt) <= Date.parse(item.startsAt));
    if (invalidSchedule) {
      setMutationError(`Set an end time after the start for ${invalidSchedule.name}.`);
      return;
    }
    mutation.current = true; setSaving(true); setMutationError("");
    try {
      setConfig(await commerceApi<PromotionConfig>("/api/v1/admin/promotions", { method: "PUT", body: JSON.stringify(config) }));
      setDirty(false);
      window.dispatchEvent(new Event("pikaanghana_commerce:promotions-updated"));
      toast.success("Campaigns published");
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Campaigns could not be saved";
      setMutationError(message); toast.error(message);
    } finally { mutation.current = false; setSaving(false); }
  };
  const addBanner = () => update(current => ({ ...current, banners: [...current.banners, { id: crypto.randomUUID(), name: "New banner", enabled: true, startsAt: "", endsAt: "", audience: "ALL", eyebrow: "Featured", headline: "A new offer for your customers", body: "Describe the collection or offer here.", buttonLabel: "Shop now", buttonUrl: "/shop", imageUrl: "", placement: "HOME_HERO", backgroundColor: "#ded1bf" }] }));
  const addPopup = () => update(current => ({ ...current, popups: [...current.popups, { id: crypto.randomUUID(), name: "New popup", enabled: false, startsAt: "", endsAt: "", audience: "ALL", headline: "Welcome offer", body: "", couponCode: "", buttonLabel: "Shop now", buttonUrl: "/shop", position: "CENTER", pages: ["ALL"], openInNewTab: false, delaySeconds: 4, frequency: "ONCE" }] }));
  const addAnnouncement = () => update(current => ({ ...current, announcementBars: [...current.announcementBars, { id: crypto.randomUUID(), name: "New announcement", enabled: false, startsAt: "", endsAt: "", audience: "ALL", message: "New collection", buttonLabel: "Shop now", buttonUrl: "/shop", backgroundColor: "#622f2e", textColor: "#f4f0e8" }] }));
  const banner = (id: string, patch: Partial<Banner>) => update(current => ({ ...current, banners: current.banners.map(item => item.id === id ? { ...item, ...patch } : item) }));
  const popup = (id: string, patch: Partial<Popup>) => update(current => ({ ...current, popups: current.popups.map(item => item.id === id ? { ...item, ...patch } : item) }));
  const announcement = (id: string, patch: Partial<Announcement>) => update(current => ({ ...current, announcementBars: current.announcementBars.map(item => item.id === id ? { ...item, ...patch } : item) }));
  const createCoupon = async () => {
    if (mutation.current) return;
    mutation.current = true; setSaving(true); setMutationError("");
    try {
      const code = `OFFER${crypto.randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`;
      const saved = await commerceApi<Record<string, unknown>>("/api/v1/admin/coupons", { method: "PUT", headers: { "If-None-Match": "*" }, body: JSON.stringify({ code, type: "PERCENTAGE", value: 10, minimumSpend: 1000, maximumDiscount: 1500, startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 30 * 86400000).toISOString(), enabled: true, usageLimit: 1000, perUserLimit: 1 }) });
      setCoupons(items => [saved, ...items.filter(item => item.code !== saved.code)]);
      toast.success(`Coupon ${code} created`);
    } catch (reason) { const message = reason instanceof Error ? reason.message : "Coupon could not be created"; setMutationError(message); toast.error(message); }
    finally { mutation.current = false; setSaving(false); }
  };
  if (loading) return <div className="module-empty" role="status"><h3>Loading promotion settings…</h3></div>;
  if (error) return <div className="module-empty"><AlertTriangle /><h3>Promotions could not be loaded</h3><p>{error}</p><button className="primary" onClick={() => void load()}>Try again</button></div>;
  return <div>
    {mutationError && <p className="settings-error" role="alert"><AlertTriangle />{mutationError}</p>}
    <div className="editor-top"><div><p className="portal-eyebrow">Promotion studio</p><h2>Offers, coupons &amp; campaigns</h2><span>Create banners and popup offers with buttons, targeting and frequency rules.</span></div><div><button className="secondary" onClick={addPopup} disabled={saving || config.popups.length >= 8}><Plus /> Popup</button><button className="secondary" onClick={addBanner} disabled={saving || config.banners.length >= 12}><Plus /> Banner</button><button className="primary" onClick={() => void save()} disabled={saving || !dirty}><Save />{saving ? "Publishing…" : "Publish all"}</button></div></div>
    <section className="panel campaign-editor"><div className="panel-head"><div><h2>Welcome popup</h2><p>Control all welcome and coupon popups without deleting their content.</p></div></div><div className="campaign-form"><label className="welcome-popup-toggle"><input type="checkbox" role="switch" checked={config.welcomePopupEnabled} disabled={saving} onChange={event => update(current => ({ ...current, welcomePopupEnabled: event.target.checked }))} /> Show welcome and offer popups</label><p>{config.welcomePopupEnabled ? "Popups can appear while customers browse the shop. They stay hidden on sign-in, cart, checkout, customer account and admin pages." : "All popup offers are off. In-page banners remain available and your saved campaigns are retained."}</p><p role="status">{dirty ? "Unsaved changes. Select Publish all to apply them to the website." : "These settings are published."}</p></div></section>
    <fieldset className="campaign-edit-fields" disabled={saving}>
      <section className="panel"><div className="panel-head"><div><h2>Coupon offers</h2><p>Discounts validated securely during checkout</p></div><button className="primary" onClick={() => void createCoupon()}><Plus /> Quick coupon</button></div><div className="campaign-list">{coupons.map(item => <article key={String(item.code)}><div><Zap /><span><b>{String(item.code)}</b><small>{String(item.type).replaceAll("_", " ")} · {String(item.value)}</small></span></div><em>{couponLabel(item)}</em></article>)}</div></section>
      <section className="panel campaign-editor">
        <div className="panel-head"><div><h2>Storefront announcement</h2><p>The first active announcement appears above the header on home and shop pages.</p></div><button className="primary" onClick={addAnnouncement} disabled={config.announcementBars.length >= 8}><Plus /> Announcement</button></div>
        {config.announcementBars.map(item => <div className="campaign-form" key={item.id}>
          <div className="campaign-form-head"><label><input type="checkbox" checked={item.enabled} onChange={event => announcement(item.id, { enabled: event.target.checked })} /> Active</label><button aria-label={`Delete announcement ${item.name}`} onClick={() => update(current => ({ ...current, announcementBars: current.announcementBars.filter(entry => entry.id !== item.id) }))}><X /></button></div>
          <label>Campaign name<input maxLength={100} value={item.name} onChange={event => announcement(item.id, { name: event.target.value })} /></label>
          <label>Message<input maxLength={180} value={item.message} onChange={event => announcement(item.id, { message: event.target.value })} /></label>
          <div className="form-row"><label>Button label<input maxLength={40} value={item.buttonLabel} onChange={event => announcement(item.id, { buttonLabel: event.target.value })} /></label><label>Button URL<input maxLength={300} value={item.buttonUrl} onChange={event => announcement(item.id, { buttonUrl: event.target.value })} /></label></div>
          <CampaignSchedule item={item} onChange={patch => announcement(item.id, patch)} />
        </div>)}
      </section>
      <section className="panel campaign-editor"><div className="panel-head"><div><h2>Clickable banners</h2><p>Welcome popups and in-page promotions</p></div></div>{config.banners.map(item => <div className="campaign-form" key={item.id}>
        <div className="campaign-form-head"><label><input type="checkbox" checked={item.enabled} onChange={event => banner(item.id, { enabled: event.target.checked })} /> Active</label><button aria-label={`Delete banner ${item.name}`} onClick={() => update(current => ({ ...current, banners: current.banners.filter(x => x.id !== item.id) }))}><X /></button></div>
        <div className="form-row"><label>Campaign name<input value={item.name} onChange={event => banner(item.id, { name: event.target.value })} /></label><label>Placement<select value={item.placement} onChange={event => banner(item.id, { placement: event.target.value as Banner["placement"] })}><option value="HOME_HERO">Home welcome popup</option><option value="HOME_INLINE">Home in-page banner</option><option value="SHOP_TOP">Shop in-page banner</option></select></label></div>
        <label>Headline<input value={item.headline} onChange={event => banner(item.id, { headline: event.target.value })} /></label><label>Message<textarea value={item.body} onChange={event => banner(item.id, { body: event.target.value })} /></label>
        <div className="form-row"><label>Button label<input value={item.buttonLabel} onChange={event => banner(item.id, { buttonLabel: event.target.value })} /></label><label>Button URL<input value={item.buttonUrl} onChange={event => banner(item.id, { buttonUrl: event.target.value })} /></label></div>
        <CampaignSchedule item={item} onChange={patch => banner(item.id, patch)} />
      </div>)}</section>
      <section className="panel campaign-editor"><div className="panel-head"><div><h2>Popup offers</h2><p>Choose where each offer appears and where its button takes shoppers.</p></div></div>{config.popups.map(item => <div className="campaign-form" key={item.id}>
        <div className="campaign-form-head"><label><input type="checkbox" checked={item.enabled} onChange={event => popup(item.id, { enabled: event.target.checked })} /> Active</label><button aria-label={`Delete popup ${item.name}`} onClick={() => update(current => ({ ...current, popups: current.popups.filter(x => x.id !== item.id) }))}><X /></button></div>
        <label>Campaign name<input maxLength={100} value={item.name} onChange={event => popup(item.id, { name: event.target.value })} /></label>
        <div className="form-row"><label>Headline<input value={item.headline} onChange={event => popup(item.id, { headline: event.target.value })} /></label><label>Coupon code<input value={item.couponCode} onChange={event => popup(item.id, { couponCode: event.target.value.toUpperCase() })} /></label></div>
        <label>Message<textarea value={item.body} onChange={event => popup(item.id, { body: event.target.value })} /></label>
        <PopupSettings item={item} update={patch => popup(item.id, patch)} />
        <div className="form-row"><label>Delay seconds<input type="number" min="0" max="120" value={item.delaySeconds} onChange={event => popup(item.id, { delaySeconds: Number(event.target.value) })} /></label><label>Frequency<select value={item.frequency} onChange={event => popup(item.id, { frequency: event.target.value as Popup["frequency"] })}><option value="ONCE">Once per browser</option><option value="DAILY">Once a day</option><option value="EVERY_VISIT">Each visit</option></select></label></div>
        <CampaignSchedule item={item} onChange={patch => popup(item.id, patch)} />
      </div>)}</section>
    </fieldset>
  </div>;
}
