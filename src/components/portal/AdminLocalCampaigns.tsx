import { useCallback, useEffect, useState, type FormEvent } from "react";
import { commerceApi } from "@/lib/commerce-api";
import { localCampaignHost } from "@/lib/local-campaign-tracking";
import { money } from "@/data/commerce";
import { campaignAudiences, campaignKinds, fixtureCampaignChannels, type CampaignKind, type CampaignPreviewDto, type CampaignRow, type CampaignSpec } from "../../../commerce-api/src/local-campaigns-contract";
import { CampaignSocialPreview } from "./CampaignSocialPreview";
import "./admin-local-campaigns.css";

const readable = (value: string) => value.toLowerCase().replaceAll("_", " ").replace(/^./, letter => letter.toUpperCase());
const localDateTime = (date: string | Date) => {
  const value = new Date(date);
  return new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
function blankCampaign(): CampaignSpec {
  return { name: "", kind: "PROMOTION", audience: "ALL_OPTED_IN", subject: "", body: "", callToAction: "Browse the shop",
    destination: "/shop", source: "newsletter", medium: "email", tag: "", partner: "",
    startsAt: localDateTime(new Date()), endsAt: localDateTime(new Date(Date.now() + 7 * 86_400_000)) };
}

export function AdminLocalCampaigns({ analyticsOnly = false }: { analyticsOnly?: boolean }) {
  const [available, setAvailable] = useState(false);
  const [rows, setRows] = useState<CampaignRow[]>();
  const [active, setActive] = useState<{ id: string; revision: number }>();
  const [form, setForm] = useState<CampaignSpec>(blankCampaign);
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const [previews, setPreviews] = useState<CampaignPreviewDto[]>();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const refresh = useCallback(async () => {
    if (!localCampaignHost()) return;
    setError("");
    try {
      const q = new URLSearchParams();
      if (from) q.set("from", from);
      if (to) q.set("to", to);
      const path = analyticsOnly ? "/api/v1/admin/analytics/campaigns" : "/api/v1/admin/campaigns";
      setRows(await commerceApi<CampaignRow[]>(`${path}?${q}`));
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not load campaigns."); }
  }, [analyticsOnly, from, to]);
  useEffect(() => { setAvailable(localCampaignHost()); }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  const change = <K extends keyof CampaignSpec,>(key: K, value: CampaignSpec[K]) => setForm(current => ({ ...current, [key]: value }));
  const startForm = (row?: CampaignRow) => {
    setShowForm(true); setPreviews(undefined);
    if (!row) { setActive(undefined); setForm(blankCampaign()); return; }
    setActive({ id: row.id, revision: row.revision });
    const { name, kind, audience, subject, body, callToAction, destination, source, medium, tag, partner, startsAt, endsAt, channels } = row;
    setForm({ name, kind, audience, subject, body, callToAction, destination, source, medium, tag, partner, channels, startsAt: localDateTime(startsAt), endsAt: localDateTime(endsAt) });
  };
  const run = async (work: () => Promise<void>) => {
    setBusy(true); setError(""); setResult("");
    try { await work(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "The campaign could not be updated."); }
    finally { setBusy(false); }
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run(async () => {
      const spec = { ...form, startsAt: new Date(form.startsAt).toISOString(), endsAt: new Date(form.endsAt).toISOString() };
      await commerceApi(active ? `/api/v1/admin/campaigns/${active.id}` : "/api/v1/admin/campaigns", { method: active ? "PUT" : "POST",
        body: JSON.stringify(active ? { revision: active.revision, spec } : spec) });
      setShowForm(false); await refresh(); setResult("Campaign draft saved.");
    });
  };
  const changeKind = (kind: CampaignKind) => setForm(current => ({ ...current, kind, destination: kind === "BAG_RECOVERY" ? "/cart" : kind === "CHECKOUT_RECOVERY" ? "/checkout" : current.destination }));
  if (!available) return null;
  return <section className="panel local-campaigns" aria-label={analyticsOnly ? "Campaign attribution" : "Local marketing campaigns"}>
    <header><h2>{analyticsOnly ? "Campaign attribution" : "Local campaigns"}</h2>
      <p>Preview channel messages, consented visits and verified orders. Preview messages stay in the local inbox.</p></header>
    <div className="local-campaign-filters">
      <label>From <input type="date" value={from} onChange={event => setFrom(event.target.value)} /></label>
      <label>Through <input type="date" value={to} min={from || undefined} onChange={event => setTo(event.target.value)} /></label>
      {!analyticsOnly && <>
        <button type="button" className="secondary" disabled={busy} onClick={() => startForm()}>Create campaign</button>
        <button type="button" className="secondary" disabled={busy} onClick={() => void run(async () => {
          const run = await commerceApi<{ planned: number; previews: number; triggeredAlerts: number; failed: number }>("/api/v1/admin/campaigns/scan", { method: "POST" });
          await refresh(); setResult(`${run.previews} local previews and ${run.triggeredAlerts} product alerts created.${run.failed ? ` ${run.failed} campaigns exceeded the audience limit.` : ""}`);
        })}>Run due tasks</button>
      </>}
    </div>
    {error && <p role="alert">{error}</p>}
    {result && <p role="status">{result}</p>}
    {showForm && <form className="local-campaign-form" onSubmit={submit}>
      <label>Campaign name<input value={form.name} onChange={event => change("name", event.target.value)} maxLength={100} required /></label>
      <label>Type<select value={form.kind} onChange={event => changeKind(event.target.value as CampaignKind)}>
        {campaignKinds.map(kind => <option key={kind} value={kind}>{readable(kind)}</option>)}</select></label>
      <label>Audience<select value={form.audience} onChange={event => change("audience", event.target.value as CampaignSpec["audience"])}>
        {campaignAudiences.map(audience => <option key={audience} value={audience}>{readable(audience)}</option>)}</select></label>
      <label>Start<input type="datetime-local" value={form.startsAt} onChange={event => change("startsAt", event.target.value)} required /></label>
      <label>End<input type="datetime-local" value={form.endsAt} onChange={event => change("endsAt", event.target.value)} required /></label>
      <fieldset className="wide"><legend>Local preview channels</legend>{fixtureCampaignChannels.map(channel => {
        const selected = form.channels ?? ["EMAIL"];
        return <label key={channel}><input type="checkbox" checked={selected.includes(channel)} disabled={selected.length === 1 && selected.includes(channel)} onChange={event => change("channels", event.target.checked ? [...selected, channel] : selected.filter(item => item !== channel))} /> {channel}</label>;
      })}</fieldset>
      <label>Subject<input value={form.subject} onChange={event => change("subject", event.target.value)} maxLength={form.channels?.includes("PUSH") ? 55 : 160} required /></label>
      <label className="wide">Message<textarea value={form.body} onChange={event => change("body", event.target.value)} rows={5} maxLength={form.channels?.includes("SMS") ? 160 : form.channels?.includes("PUSH") ? 170 : 3000} required /></label>
      <label>Link label<input value={form.callToAction} onChange={event => change("callToAction", event.target.value)} maxLength={60} required /></label>
      <label>Store path<input value={form.destination} onChange={event => change("destination", event.target.value)} placeholder="/shop" maxLength={140} required /></label>
      <label>UTM source<input value={form.source} onChange={event => change("source", event.target.value)} pattern="[A-Za-z0-9][A-Za-z0-9_\\-]{0,39}" required /></label>
      <label>UTM medium<input value={form.medium} onChange={event => change("medium", event.target.value)} pattern="[A-Za-z0-9][A-Za-z0-9_\\-]{0,39}" required /></label>
      <label>UTM campaign<input value={form.tag} onChange={event => change("tag", event.target.value)} pattern="[A-Za-z0-9][A-Za-z0-9_\\-]{0,39}" required /></label>
      {["REFERRAL", "AFFILIATE", "INFLUENCER"].includes(form.kind) && <label>Partner label or code<input value={form.partner} onChange={event => change("partner", event.target.value)} maxLength={100} required /></label>}
      <div className="wide local-campaign-sample"><h3>Message preview</h3><b>{form.subject || "Subject"}</b><p>{form.body || "Campaign content appears here."}</p><span>{form.callToAction}</span></div>
      <div className="wide"><button className="primary" type="submit" disabled={busy}>Save draft</button>{" "}
        <button className="secondary" type="button" onClick={() => setShowForm(false)}>Cancel</button></div>
    </form>}
    {rows?.length === 0 && <p>No local campaigns yet.</p>}
    {rows?.map(row => <article key={row.id} className="local-campaign-card">
      <h3>{row.name}</h3><p>{readable(row.kind)} · {readable(row.state)}{row.partner ? ` · ${row.partner}` : ""}</p>
      <dl>{Object.entries({ Previews: row.previews, Viewed: row.viewed, Visits: row.visits, Orders: row.orders, "Order value": money(row.sales) }).map(([label, value]) =>
        <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {!analyticsOnly && <>
        <label>Campaign link<input value={new URL(row.link, window.location.origin).href} readOnly onFocus={event => event.target.select()} /></label>
        {row.state === "ACTIVE" && !["/checkout", "/cart"].includes(row.destination) && <CampaignSocialPreview key={`${row.id}:${row.revision}`} campaignId={row.id} />}
        <div className="local-campaign-actions">
          {row.state === "DRAFT" && <button className="secondary" type="button" disabled={busy} onClick={() => startForm(row)}>Edit draft</button>}
          {["DRAFT", "SCHEDULED", "ACTIVE", "PAUSED"].includes(row.state) && <button className="secondary" type="button" disabled={busy}
            onClick={() => void run(async () => {
              await commerceApi(`/api/v1/admin/campaigns/${row.id}/state`, { method: "POST", body: JSON.stringify({ revision: row.revision,
                action: row.state === "DRAFT" ? "SCHEDULE" : row.state === "PAUSED" ? "RESUME" : "PAUSE" }) }); await refresh();
            })}>{row.state === "DRAFT" ? "Schedule" : row.state === "PAUSED" ? "Resume" : "Pause"}</button>}
          {row.previews > 0 && <button className="secondary" type="button" disabled={busy} onClick={() => void run(async () =>
            setPreviews(await commerceApi<CampaignPreviewDto[]>(`/api/v1/admin/campaigns/${row.id}/previews`)))}>Inspect previews</button>}
        </div>
      </>}
    </article>)}
    {previews && <section aria-label="Latest local campaign previews">
      <h3>Latest local campaign previews</h3>{previews.map(preview => <article className="local-campaign-sample" key={preview.id}>
        <small>{preview.channel} preview</small>{" "}
        <b>{preview.subject}</b><p>{preview.body}</p><small>{preview.callToAction}</small>
      </article>)}
    </section>}
  </section>;
}
