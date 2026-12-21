import { useEffect, useState } from "react";
import { commerceApi } from "@/lib/commerce-api";
import { localJournalAvailable } from "@/lib/content-page";

type Cursor = { before: string; beforeId: string };
type Evidence = { id: string; provider: string; status: string; signatureValid: boolean; receivedAt: string; processedAt: string | null };
type Report = { items: Evidence[]; next: Cursor | null };
export function AdminWebhookEvidence() {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Evidence[]>([]);
  const [next, setNext] = useState<Cursor | null>(null);
  const [cursor, setCursor] = useState<Cursor | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    const request = new AbortController();
    const search = cursor ? "?" + new URLSearchParams(cursor) : "";
    void commerceApi<Report>("/api/v1/admin/local-webhooks" + search, { signal: request.signal }).then(data => {
      if (request.signal.aborted) return;
      setRows(current => cursor ? [...current, ...data.items] : data.items);
      setNext(data.next);
      setError("");
    }).catch(reason => { if (!request.signal.aborted) setError(reason instanceof Error ? reason.message : "Webhook evidence could not be loaded."); });
    return () => request.abort();
  }, [open, cursor]);
  if (!localJournalAvailable()) return null;
  return <details className="panel admin-commerce-evidence" onToggle={event => {
    setOpen(event.currentTarget.open);
    if (!event.currentTarget.open) setCursor(null);
  }}>
    <summary>Local webhook receipts</summary>
    {error && <p role="alert">{error}</p>}
    {rows.length ? <ul>{rows.map(row => <li key={row.id}>{row.provider} · {row.status.toLowerCase()} · {row.signatureValid ? "Verified" : "Unverified"} · {new Date(row.receivedAt).toLocaleString()}</li>)}</ul> : <p>No recorded receipts.</p>}
    {next && <button className="secondary" type="button" onClick={() => setCursor(next)}>Load older receipts</button>}
  </details>;
}
