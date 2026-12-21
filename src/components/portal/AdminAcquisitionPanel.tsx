import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ExternalLink, RefreshCw } from "lucide-react";
import { commerceApi } from "@/lib/commerce-api";
import { clearAnalyticsPreview, readAnalyticsPreview } from "@/lib/analytics-preview";
import { previewProviderLabels, type AnalyticsPreviewRecord } from "../../../commerce-api/src/analytics-preview-contract";
import { localAdProviderNames, type LocalAdProvider } from "../../../commerce-api/src/local-ad-preview-contract";

type FeedReadiness = {
  activeProducts: number;
  eligibleItems: number;
  excludedItems: number;
  issues: Array<{ productId: string; variantId?: string; message: string; severity: "error" | "warning" }>;
};
type Readiness = {
  analytics: { ga4MeasurementId?: string; metaPixelId?: string; clarityProjectId?: string; tagManagerContainerId?: string; localPreview?: true; localAdProviders?: LocalAdProvider[] };
  feed: FeedReadiness;
  metaFeed?: FeedReadiness;
  businessMissing: string[];
};

export function AdminAcquisitionPanel({ onNavigate }: { onNavigate: (tab: string) => void }) {
  const [data, setData] = useState<Readiness>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<AnalyticsPreviewRecord[]>([]);
  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await commerceApi<Readiness>("/api/v1/admin/analytics/marketing"));
      setPreview(readAnalyticsPreview());
    }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not check marketing setup"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  return <section className="panel form-panel acquisition-panel">
    <div className="panel-head">
      <div><h2>Website tracking and product listings</h2><p>Review tracking and catalog readiness for Google and Meta.</p></div>
      <button type="button" onClick={() => void load()} disabled={loading} aria-label="Refresh marketing readiness"><RefreshCw className={loading ? "spin" : undefined} /></button>
    </div>
    {error && <p className="settings-error" role="alert"><AlertTriangle />{error}</p>}
    {!data && loading && <p>Checking setup…</p>}
    {data && <>
      <dl className="acquisition-status">
        <div><dt>Google Analytics 4</dt><dd>{data.analytics.ga4MeasurementId || "Not configured"}</dd></div>
        <div><dt>Meta Pixel</dt><dd>{data.analytics.metaPixelId || "Not configured"}</dd></div>
        <div><dt>Google Tag Manager</dt><dd>{data.analytics.tagManagerContainerId || "Not configured"}</dd></div>
        <div><dt>Microsoft Clarity</dt><dd>{data.analytics.clarityProjectId || "Not configured"}</dd></div>
        {import.meta.env.DEV && localAdProviderNames.map(provider => <div key={provider}><dt>{previewProviderLabels[provider]}</dt>
          <dd>{data.analytics.localAdProviders?.includes(provider) ? "Local preview ready" : "Test setup needed"}</dd></div>)}
      </dl>
      <p>Optional trackers run after the visitor’s consent. Saved IDs do not prove that a provider has received data.</p>
      {data.analytics.localPreview && <section aria-label="Local analytics samples">
        <h3>Local analytics samples</h3>
        <p>With test settings saved, opt in on the storefront and browse in this tab, then return here to inspect the sample events. No provider receives these samples.</p>
        <div className="acquisition-actions">
          <button type="button" className="secondary" onClick={() => setPreview(readAnalyticsPreview())}>Refresh samples</button>
          <button type="button" className="secondary" onClick={() => { clearAnalyticsPreview(); setPreview([]); }}>Clear samples</button>
        </div>
        {preview.length === 0 ? <p>No samples in this tab.</p> : <ul className="acquisition-issues">{[...preview].reverse().map((row, index) =>
          <li key={`${row.provider}:${row.event}:${row.at}:${index}`}><strong>{previewProviderLabels[row.provider]}</strong> · {row.providerEvent || row.event} · {row.surface}{row.itemCount !== undefined && ` · ${row.itemCount} items`}</li>,
        )}</ul>}
      </section>}
      <button type="button" className="secondary" onClick={() => onNavigate("Integrations")}>Configure tracking IDs</button>
      <h3>Merchant Center feed</h3>
      <p>{data.feed.activeProducts} published products · {data.feed.eligibleItems} eligible variants · {data.feed.excludedItems} excluded variants</p>
      {data.feed.activeProducts === 0 && <p className="acquisition-warning">Publish real products with descriptions, images, prices and inventory before submitting the feed.</p>}
      <p>Google reviews your account and products separately. This feed does not automatically create listings or guarantee approval.</p>
      <div className="acquisition-links">
        <a href="/merchant-feed.xml" target="_blank" rel="noreferrer">Google product feed <ExternalLink size={14} /></a>
        <a href="/sitemap.xml" target="_blank" rel="noreferrer">Sitemap <ExternalLink size={14} /></a>
        <a href="/robots.txt" target="_blank" rel="noreferrer">Crawler rules <ExternalLink size={14} /></a>
      </div>
      {data.businessMissing.length > 0 && <p className="acquisition-warning">Complete your business settings: {data.businessMissing.join(", ")}.</p>}
      {data.feed.issues.length > 0 && <ul className="acquisition-issues">{data.feed.issues.slice(0, 30).map((issue, index) => <li key={`${issue.productId}:${issue.variantId}:${index}`}><strong>{issue.severity === "error" ? "Needs correction" : "Check"}:</strong> {issue.message} <small>({issue.variantId || issue.productId})</small></li>)}</ul>}
      {data.feed.issues.length > 30 && <p>{data.feed.issues.length - 30} additional issues. Correct the listed products and refresh.</p>}
      {data.metaFeed && <section aria-label="Meta product catalog">
        <h3>Facebook and Instagram catalog</h3>
        <p>{data.metaFeed.eligibleItems} eligible variants · {data.metaFeed.excludedItems} excluded variants</p>
        <div className="acquisition-links"><a href="/meta-catalog.tsv" download="pikaanghana-meta-catalog.tsv">Download Meta catalog <ExternalLink size={14} /></a></div>
        {data.metaFeed.issues.length > 0 && <ul className="acquisition-issues">{data.metaFeed.issues.slice(0, 30).map((issue, index) =>
          <li key={`${issue.productId}:${issue.variantId}:${index}`}>{issue.message} <small>({issue.variantId || issue.productId})</small></li>)}</ul>}
        {data.metaFeed.issues.length > 30 && <p>{data.metaFeed.issues.length - 30} additional issues.</p>}
      </section>}
      <div className="acquisition-actions"><button type="button" className="secondary" onClick={() => onNavigate("Products")}>Manage products</button><button type="button" className="secondary" onClick={() => onNavigate("Settings")}>Business settings</button></div>
    </>}
  </section>;
}
