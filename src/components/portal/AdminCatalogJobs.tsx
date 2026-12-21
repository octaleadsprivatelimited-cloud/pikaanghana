import { useCallback, useEffect, useState } from "react";
import { commerceApi, CommerceApiError, saveCommerceDownload } from "@/lib/commerce-api";

const path = "/api/v1/admin/catalog-jobs";
type Job = { id: string; kind: "IMPORT" | "EXPORT"; status: string; result?: { count: number }; errorCode?: string; createdAt: string };
type Input = { kind: "IMPORT"; input: { csv: string; previewToken: string } } | {
  kind: "EXPORT"; input: { search: string; status: string; category: string };
};

export function queueCatalogJob(operation: Input) {
  return commerceApi<Job>(path, { method: "POST", body: JSON.stringify({ ...operation, id: crypto.randomUUID() }) });
}

export function AdminCatalogJobs({ reload, onImported }: { reload: number; onImported: () => void }) {
  const [jobs, setJobs] = useState<Job[]>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [cursor, setCursor] = useState<string>();
  const [next, setNext] = useState<string>();
  const load = useCallback(async (signal?: AbortSignal) => {
    const result = await commerceApi<{ items: Job[]; next: string | null }>(cursor ? `${path}?after=${encodeURIComponent(cursor)}` : path, { signal });
    if (!signal?.aborted) { setJobs(result.items); setNext(result.next ?? undefined); }
  }, [cursor]);

  useEffect(() => {
    const controller = new AbortController();
    const check = () => void load(controller.signal).catch(reason => {
      if (!controller.signal.aborted && !(reason instanceof CommerceApiError && reason.status === 404))
        setError(reason instanceof Error ? reason.message : "Unable to load catalog jobs.");
    });
    check();
    const interval = setInterval(check, 6000);
    return () => { controller.abort(); clearInterval(interval); };
  }, [load, reload]);
  if (!jobs && !error) return null;

  async function act(operation: () => Promise<unknown>) {
    setPending(true); setError("");
    try { await operation(); await load(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to run that job."); }
    finally { setPending(false); }
  }
  return <section aria-label="Local catalog job history">
    <h3>Catalog background jobs</h3>
    {error && <p role="alert">{error}</p>}
    {!jobs?.length && <p>No catalog jobs on this page.</p>}
    {jobs?.some(job => job.status === "QUEUED") && <button type="button" className="secondary" disabled={pending}
      onClick={() => void act(() => commerceApi(`${path}/run`, { method: "POST" }))}>Process queued jobs</button>}
    <ul>{jobs?.map(job => <li key={job.id}>
      <strong>{job.kind === "IMPORT" ? "Import" : "Export"}</strong>{" · "}{job.status.toLowerCase()} · {new Date(job.createdAt).toLocaleString()}
      {job.result && ` · ${job.result.count} products`}
      {job.errorCode && ` · ${job.errorCode.toLowerCase().replaceAll("_", " ")}`}
      {job.status === "QUEUED" && <button type="button" className="secondary" disabled={pending}
        onClick={() => void act(() => commerceApi(`${path}/${job.id}`, { method: "DELETE" }))}>Cancel job</button>}
      {job.status === "DONE" && (job.kind === "EXPORT" ? <button type="button" className="secondary" disabled={pending}
        onClick={() => void act(() => saveCommerceDownload(`${path}/${job.id}/download`, "pikaanghana-catalog.csv"))}>Download CSV</button>
        : <button type="button" className="secondary" onClick={onImported}>Refresh product list</button>)}
    </li>)}</ul>
    {cursor && <button type="button" className="secondary" onClick={() => setCursor(undefined)}>Newest jobs</button>}
    {next && <button type="button" className="secondary" onClick={() => setCursor(next)}>Older jobs</button>}
  </section>;
}
