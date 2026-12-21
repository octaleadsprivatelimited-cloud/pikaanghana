import { useEffect, useState } from "react";
import { commerceApi } from "@/lib/commerce-api";
import { localCampaignHost } from "@/lib/local-campaign-tracking";
import "./content-workspaces.css";

const path = "/api/v1/admin/content/comments";
type Comment = { id: string; body: string; createdAt: string; revision: number; status: string; page: { slug: string; title: string } };
type CommentList = { items: Comment[]; page: number; next: boolean };
const explain = (reason: unknown) => reason instanceof Error ? reason.message : "The comment request could not be completed.";
export function AdminBlogComments({ canPublish }: { canPublish: boolean }) {
  const [local, setLocal] = useState(false);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState("PENDING");
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [rows, setRows] = useState<CommentList>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { setLocal(localCampaignHost()); }, []);
  useEffect(() => {
    if (!local || !open) return;
    const controller = new AbortController();
    commerceApi<CommentList>(`${path}?status=${status}&page=${page}`, { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) { setRows(result); setError(""); }
    }).catch(reason => { if (!controller.signal.aborted) setError(explain(reason)); });
    return () => controller.abort();
  }, [local, open, status, page, retry]);
  if (!local) return null;
  async function moderate(row: Comment, action: "APPROVED" | "REJECTED") {
    setBusy(true); setError("");
    try {
      await commerceApi(`${path}/${row.id}`, { method: "PATCH", body: JSON.stringify({ revision: row.revision, action }) });
      setRetry(value => value + 1);
    } catch (reason) { setError(explain(reason)); }
    finally { setBusy(false); }
  }
  return <details className="panel" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Journal comments</summary>
    <label>Moderation status<select value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}>
      <option value="PENDING">Awaiting review</option><option value="APPROVED">Published</option><option value="REJECTED">Rejected</option>
    </select></label>
    {error && <p role="alert">{error}</p>}
    {open && rows && !rows.items.length && <p>No comments match this filter.</p>}
    <div className="local-content-list">{rows?.items.map(row => <article key={row.id}>
      <a href={`/pages/${row.page.slug}`}>{row.page.title}</a>
      <p>{row.body}</p>
      <time dateTime={row.createdAt}>{new Date(row.createdAt).toLocaleDateString()}</time>
      {canPublish && <div className="local-content-controls">
        {row.status !== "APPROVED" && <button type="button" className="secondary" disabled={busy} onClick={() => void moderate(row, "APPROVED")}>Publish comment</button>}
        {row.status !== "REJECTED" && <button type="button" className="secondary" disabled={busy} onClick={() => void moderate(row, "REJECTED")}>Reject comment</button>}
      </div>}
    </article>)}</div>
    {(page > 1 || rows?.next) && <div className="local-content-controls">
      <button type="button" className="secondary" disabled={page <= 1 || busy} onClick={() => setPage(page - 1)}>Previous</button>
      <button type="button" className="secondary" disabled={!rows?.next || busy} onClick={() => setPage(page + 1)}>Next</button>
    </div>}
  </details>;
}
