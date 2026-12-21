import { useEffect, useState } from "react";
import { commerceApi, CommerceApiError } from "@/lib/commerce-api";
import { localCampaignHost } from "@/lib/local-campaign-tracking";
import type { ContentHistoryPage } from "../../../commerce-api/src/content-layout-contract";
import "./content-workspaces.css";

type History = ContentHistoryPage & { page: number; totalPages: number };
const describe = (error: unknown) => error instanceof Error ? error.message : "Version history is unavailable.";

export function AdminContentHistory<Workspace>({ path, revision, canEdit, dirty, disabled, restore }: {
  path: string; revision: number; canEdit: boolean; dirty: boolean; disabled: boolean; restore: (value: Workspace) => void;
}) {
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<History>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState(false);
  useEffect(() => { setLocal(localCampaignHost()); }, []);
  useEffect(() => {
    if (!open || !local) return;
    const controller = new AbortController();
    setError("");
    commerceApi<History>(`${path}/versions?page=${page}`, { signal: controller.signal }).then(value => { if (!controller.signal.aborted) setHistory(value); })
      .catch(reason => { if (!controller.signal.aborted && (!(reason instanceof CommerceApiError) || reason.status !== 404)) setError(describe(reason)); });
    return () => controller.abort();
  }, [path, revision, page, open, local]);
  if (!local) return null;
  async function apply(sourceRevision: number, copy: "draft" | "published") {
    if (dirty && !window.confirm("Replace these unsaved edits with the selected version?")) return;
    setBusy(true); setError("");
    try {
      restore(await commerceApi<Workspace>(`${path}/restore`, { method: "POST", body: JSON.stringify({ revision, sourceRevision, copy }) }));
      setPage(1);
    } catch (reason) { setError(describe(reason)); }
    finally { setBusy(false); }
  }
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Version history</summary>
    {error && <p role="alert">{error}</p>}
    {open && !history && !error && <p>Loading versions…</p>}
    {history && !history.versions.length && <p>No stored versions yet.</p>}
    <div className="local-content-list">{history?.versions.map(row => <article key={row.revision}>
      <strong>Version {row.revision}</strong> · {row.action.replaceAll(/[._]/g, " ")}<br />
      <time dateTime={row.createdAt}>{new Date(row.createdAt).toLocaleString()}</time>
      {canEdit && <div className="local-content-controls">
        <button type="button" className="secondary" disabled={busy || disabled || row.revision === revision} onClick={() => void apply(row.revision, "draft")}>Copy draft version</button>
        {row.wasPublished && <button type="button" className="secondary" disabled={busy || disabled} onClick={() => void apply(row.revision, "published")}>Restore published snapshot to draft</button>}
      </div>}
    </article>)}</div>
    {history && history.totalPages > 1 && <div className="local-content-controls"><button type="button" className="secondary" disabled={page === 1 || busy} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page} of {history.totalPages}</span><button type="button" className="secondary" disabled={page >= history.totalPages || busy} onClick={() => setPage(page + 1)}>Next</button></div>}
  </details>;
}
