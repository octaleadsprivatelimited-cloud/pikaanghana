import { useEffect, useState } from "react";
import { AlertTriangle, Download, Mail, RefreshCw, Trash2 } from "lucide-react";
import { commerceApi, commerceDownload } from "@/lib/commerce-api";

type Subscriber = { id: string; email: string; source: string; consentedAt: string; createdAt: string };
type SubscriberPage = { items: Subscriber[]; pagination: { page: number; limit: number; total: number; totalPages: number } };

export function AdminNewsletterWorkspace() {
  const [data, setData] = useState<SubscriberPage | null>(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [removing, setRemoving] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError("");
    const params = new URLSearchParams({ page: String(page), limit: "25", search: query });
    void commerceApi<SubscriberPage>(`/api/v1/admin/newsletter/subscriptions?${params}`, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setData(result); })
      .catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Newsletter subscriptions could not be loaded."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [page, query, revision]);

  async function remove(subscriber: Subscriber) {
    if (!window.confirm(`Remove ${subscriber.email} from the newsletter list?`)) return;
    setRemoving(subscriber.id); setError("");
    try {
      await commerceApi(`/api/v1/admin/newsletter/subscriptions/${encodeURIComponent(subscriber.id)}`, { method: "DELETE" });
      if (data?.items.length === 1 && page > 1) setPage(page - 1);
      else setRevision(value => value + 1);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Subscription could not be removed."); }
    finally { setRemoving(""); }
  }

  async function exportSubscribers() {
    setExporting(true);
    setExportError("");
    try {
      const params = new URLSearchParams({ search: query });
      const blob = await commerceDownload(`/api/v1/admin/newsletter/export?${params}`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "pikaanghana-newsletter.csv";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setExportError(reason instanceof Error ? reason.message : "Subscribers could not be exported.");
    } finally {
      setExporting(false);
    }
  }

  return <section className="panel newsletter-admin" aria-busy={loading}>
    <div className="panel-head"><div><h2>Newsletter subscribers</h2><p>Emails and consent recorded through the storefront newsletter form.</p></div><button type="button" className="secondary" onClick={() => setRevision(value => value + 1)} disabled={loading || !!removing}><RefreshCw /> Refresh</button></div>
    <form className="newsletter-admin-search" onSubmit={event => { event.preventDefault(); setPage(1); setQuery(search.trim()); }}>
      <label>Email address<input type="search" value={search} maxLength={254} onChange={event => setSearch(event.target.value)} placeholder="Find a subscriber" /></label><button type="submit" className="secondary" disabled={loading || !!removing}>Search</button>
      <button type="button" className="secondary" disabled={loading || exporting || !!removing || !!error || !data?.pagination.total} onClick={() => void exportSubscribers()}><Download /> {exporting ? "Exporting…" : "Export subscribers"}</button>
    </form>
    {exportError && <p className="settings-error" role="alert"><AlertTriangle />{exportError}</p>}
    {error && <p className="settings-error" role="alert"><AlertTriangle />{error}</p>}
    {loading ? <p className="newsletter-admin-note" role="status">Loading subscriptions…</p> : !error && data && <>
      {data.items.length === 0 ? <div className="module-empty"><Mail /><h3>No subscriptions found</h3><p>Consented newsletter sign-ups will appear here.</p></div> : <div className="newsletter-admin-table"><table><thead><tr><th>Email</th><th>Consent recorded</th><th>Source</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>{data.items.map(subscriber => <tr key={subscriber.id}><td>{subscriber.email}</td><td>{new Date(subscriber.consentedAt).toLocaleString()}</td><td>{subscriber.source}</td><td><button type="button" className="secondary" disabled={!!removing} onClick={() => void remove(subscriber)} aria-label={`Remove ${subscriber.email} from newsletter`}><Trash2 />{removing === subscriber.id ? "Removing…" : "Remove"}</button></td></tr>)}</tbody></table></div>}
      <div className="newsletter-admin-pagination"><span>{data.pagination.total} subscriber{data.pagination.total === 1 ? "" : "s"}</span><button type="button" className="secondary" disabled={page <= 1 || !!removing} onClick={() => setPage(value => value - 1)}>Previous</button><span>Page {page} of {Math.max(1, data.pagination.totalPages)}</span><button type="button" className="secondary" disabled={page >= data.pagination.totalPages || !!removing} onClick={() => setPage(value => value + 1)}>Next</button></div>
    </>}
    <p className="newsletter-admin-note">Remove a subscription when the person withdraws consent. This list records sign-ups; it does not send emails.</p>
  </section>;
}
