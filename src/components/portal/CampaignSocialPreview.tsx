import { useState } from "react";
import { commerceApi } from "@/lib/commerce-api";
import type { SocialCampaignPreview } from "../../../commerce-api/src/local-campaigns-contract";
import { campaignChannelLabels, socialShareUrl, socialCampaignChannels, type SocialCampaignChannel } from "../../../commerce-api/src/social-sharing-contract";

export function CampaignSocialPreview({ campaignId }: { campaignId: string }) {
  const [channel, setChannel] = useState<SocialCampaignChannel>("whatsapp");
  const [preview, setPreview] = useState<SocialCampaignPreview>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const link = preview ? new URL(preview.link, window.location.origin).href : "";
  const draft = preview ? `${preview.title}\n${preview.message}\n${link}` : "";
  const target = preview ? channel === "instagram" ? link : socialShareUrl(channel, link, preview.title) : "";
  async function generate() {
    setBusy(true); setError(""); setNotice(""); setPreview(undefined);
    try {
      setPreview(await commerceApi<SocialCampaignPreview>(`/api/v1/admin/campaigns/${campaignId}/social-preview`, {
        method: "POST", body: JSON.stringify({ channel }),
      }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The share preview could not be prepared.");
    } finally { setBusy(false); }
  }
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); setNotice("Copied to clipboard."); }
    catch { setNotice("Select and copy the preview text manually."); }
  }
  return <details className="local-campaign-sample">
    <summary>Social share preview</summary>
    <p>Preview a platform-specific campaign link for this local store.</p>
    <label>Share platform<select value={channel} disabled={busy} onChange={event => {
      setChannel(event.target.value as SocialCampaignChannel); setPreview(undefined); setNotice(""); setError("");
    }}>{socialCampaignChannels.map(value => <option key={value} value={value}>{campaignChannelLabels[value]}</option>)}</select></label>
    <button type="button" className="secondary" disabled={busy} onClick={() => void generate()}>Generate share preview</button>
    {!!error && <p role="alert">{error}</p>}
    {!!notice && <p role="status">{notice}</p>}
    {preview && <>
      <label>Post preview<textarea rows={5} readOnly value={draft} /></label>
      <label>{channel === "instagram" ? "Link for Instagram bio or story" : "Platform share URL"}<input readOnly value={target} onFocus={event => event.currentTarget.select()} /></label>
      <small>Link expires <time dateTime={preview.expiresAt}>{new Date(preview.expiresAt).toLocaleString()}</time>.</small>
      <div className="local-campaign-actions">
        <button type="button" className="secondary" onClick={() => void copy(draft)}>Copy post</button>
        <button type="button" className="secondary" onClick={() => void copy(link)}>Copy campaign link</button>
        <a className="secondary" href={link} target="_blank" rel="noopener noreferrer">Preview store landing page</a>
      </div>
    </>}
  </details>;
}
