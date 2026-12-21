import { useEffect, useState } from "react";
import { commerceApi, CommerceApiError } from "@/lib/commerce-api";

const labels: Record<string, string> = {
  DATABASE_FAILED: "MySQL could not be reached",
  DATABASE_SLOW: "MySQL response is slow",
  CATALOG_JOBS_FAILED: "One or more catalog jobs need review",
  NOTIFICATIONS_FAILED: "One or more notification jobs need review",
  RECENT_API_FAILURE: "An API route returned an error in the last five minutes",
};
type Report = { health: { checkedAt?: string; lastHealthyAt?: string; latencyMs?: number };
  alerts: string[]; recent: { at: string; route: string; method: string; status: number }[];
  routes: { route: string; method: string; count: number; slow: number; serverErrors: number }[];
  jobs: { status: string; _count: { _all: number } }[]; webhooks: { state: string; _count: { _all: number } }[];
  messages: { status: string; _count: { _all: number } }[];
};

export function AdminLocalOperations() {
  const [open, setOpen] = useState(false);
  const [report, setReport] = useState<Report>();
  const [failed, setFailed] = useState("");
  const [available, setAvailable] = useState(true);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!open) return;
    const request = new AbortController();
    void commerceApi<Report>("/api/v1/admin/local-operations", { signal: request.signal }).then(data => {
      if (!request.signal.aborted) { setReport(data); setFailed(""); }
    }).catch(reason => {
      if (request.signal.aborted) return;
      if (reason instanceof CommerceApiError && reason.status === 404) setAvailable(false);
      else setFailed(reason instanceof Error ? reason.message : "Unable to load the operations report.");
    });
    return () => request.abort();
  }, [open, revision]);
  if (!available || !import.meta.env.DEV) return null;
  return <details className="panel admin-commerce-evidence" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Local operations monitoring</summary>
    <button className="secondary" type="button" onClick={() => setRevision(value => value + 1)}>Refresh report</button>
    {failed && <p role="alert">{failed}</p>}
    {open && !report && !failed && <p role="status">Loading operations report…</p>}
    {report && <>
      <p>Database check {report.health.checkedAt ? new Date(report.health.checkedAt).toLocaleString() : "pending"}{report.health.latencyMs != null && ` · ${report.health.latencyMs} ms`}</p>
      {report.alerts.length ? <ul role="status">{report.alerts.map(alert => <li key={alert}>{labels[alert] || alert}</li>)}</ul> : <p>No current alerts.</p>}
      <h3>Background work</h3>
      <ul>{report.jobs.map(row => <li key={"job-" + row.status}>Catalog jobs · {row.status.toLowerCase()} · {row._count._all}</li>)}
        {report.webhooks.map(row => <li key={"hook-" + row.state}>Webhooks · {row.state.toLowerCase()} · {row._count._all}</li>)}
        {report.messages.map(row => <li key={"message-" + row.status}>Notifications · {row.status.toLowerCase()} · {row._count._all}</li>)}</ul>
      <h3>API route activity</h3><p>Counts since the current API started.</p>
      <ul>{report.routes.map(row => <li key={row.method + row.route}>{row.method} {row.route} · {row.count} requests · {row.serverErrors} errors · {row.slow} slow</li>)}</ul>
      <h3>Recent server errors</h3><ul>{report.recent.map((row, index) => <li key={row.at + index}>{new Date(row.at).toLocaleTimeString()} · {row.method} {row.route} · HTTP {row.status}</li>)}</ul>
    </>}
  </details>;
}
