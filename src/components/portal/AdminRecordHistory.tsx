import { useEffect, useState } from "react";
import { commerceApi, CommerceApiError } from "@/lib/commerce-api";
import { localCampaignHost } from "@/lib/local-campaign-tracking";

type Event = { id: string; date: string; action: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null };
type Cursor = { before: string; beforeId: string };
type History = { label: string; items: Event[]; next?: Cursor | null };
const words = (word: string) => word.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_.]/g, " ").toLowerCase();
const fields = (data: Record<string, unknown> | null) => data && Object.entries(data).map(([key, value]) => <li key={key}>
  {words(key)} · {Array.isArray(value) ? value.map(entry => words(String(entry))).join(", ") : typeof value === "boolean" ? (value ? "Yes" : "No") : typeof value === "string" || typeof value === "number" ? String(value) : ""}
</li>);

export function AdminRecordHistory({ kind, id }: { kind: "product" | "order" | "payment"; id: string }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<History>();
  const [previous, setPrevious] = useState<Cursor>();
  const [error, setError] = useState("");
  const [canRead, setCanRead] = useState(true);
  useEffect(() => {
    if (!open || !localCampaignHost()) return;
    const controller = new AbortController();
    const query = previous ? "?" + new URLSearchParams(previous) : "";
    void commerceApi<History>(`/api/v1/admin/record-history/${kind}/${encodeURIComponent(id)}${query}`, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) { setData(result); setError(""); } })
      .catch(reason => {
        if (controller.signal.aborted) return;
        if (reason instanceof CommerceApiError && [403, 404].includes(reason.status)) setCanRead(false);
        else setError(reason instanceof Error ? reason.message : "Unable to load change history.");
      });
    return () => controller.abort();
  }, [kind, id, open, previous]);
  if (!import.meta.env.DEV || !canRead) return null;
  return <details className="panel admin-commerce-evidence" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{kind === "product" ? "Product change history" : kind === "order" ? "Order change history" : "Payment change history"}</summary>
    {error && <p role="alert">{error}</p>}
    {open && !error && (!data ? <p role="status">Loading change history…</p> : <>
      {data.items.length ? <ol>{data.items.map(event => <li key={event.id}>
        <strong>{words(event.action)}</strong>{" · "}<time dateTime={event.date}>{new Date(event.date).toLocaleString()}</time>
        {event.before && <div><small>Before</small><ul>{fields(event.before)}</ul></div>}
        {event.after && <div><small>After</small><ul>{fields(event.after)}</ul></div>}
      </li>)}</ol> : <p>No changes were recorded.</p>}
      {previous && <button type="button" className="secondary" onClick={() => setPrevious(undefined)}>Newest changes</button>}
      {data.next && <button type="button" className="secondary" onClick={() => setPrevious(data.next ?? undefined)}>Older changes</button>}
    </>)}
  </details>;
}
