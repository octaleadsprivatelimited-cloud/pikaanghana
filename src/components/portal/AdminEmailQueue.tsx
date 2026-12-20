import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { commerceApi } from "@/lib/commerce-api";
import { localCampaignHost } from "@/lib/local-campaign-tracking";
import "./admin-local-campaigns.css";

const states = {
  ALL: "All jobs", FAILED: "Failed", QUEUED: "Queued", PROCESSING: "Processing", SENT: "Sent", LOCAL_PREVIEW: "Local preview",
};
type Status = keyof typeof states;
type Job = {
  id: string; template: string; label: string; status: Exclude<Status, "ALL">;
  attempts: number; createdAt: string; retryDates: string[]; retryLimit: number;
};
type Queue = { jobs: Job[]; totals: Record<Job["status"], number> };
type Template = { label: string; subject: string; text: string };
const formatDate = (value: string) => new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(value));

export function AdminEmailQueue() {
  const [local, setLocal] = useState(false);
  const [status, setStatus] = useState<Status>("ALL");
  const [queue, setQueue] = useState<Queue>();
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<Template>();

  useEffect(() => { setLocal(localCampaignHost()); }, []);
  useEffect(() => {
    if (!local) return;
    let active = true;
    setLoading(true);
    void commerceApi<Queue>(`/api/v1/admin/email/jobs?status=${status}`).then(result => {
      if (active) setQueue(result);
    }).catch(reason => {
      if (active) setError(reason instanceof Error ? reason.message : "Email jobs could not be loaded.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [local, revision, status]);

  if (!local) return null;
  const retry = async (job: Job) => {
    setError("");
    setBusy(job.id);
    setPreview(undefined);
    try {
      const result = await commerceApi<{ template: Template }>(`/api/v1/admin/email/jobs/${job.id}/preview-retry`, {
        method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      setPreview(result.template);
      setRevision(current => current + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The email preview could not be created.");
    } finally { setBusy(""); }
  };
  return <section className="panel local-campaigns" aria-label="Email jobs">
    <div className="panel-head">
      <div><h2>Email jobs</h2><p>Review email job activity and replay a failed template locally with sample details.</p></div>
      <button className="secondary" type="button" disabled={loading} onClick={() => { setError(""); setRevision(current => current + 1); }}><RefreshCw /> Refresh</button>
    </div>
    <label>Filter by status <select value={status} onChange={event => { setError(""); setStatus(event.target.value as Status); }}>
      {Object.entries(states).map(([value, label]) => <option key={value} value={value}>
        {label}{value !== "ALL" && queue ? ` (${queue.totals[value as Job["status"]]})` : ""}
      </option>)}
    </select></label>
    {error && <p role="alert">{error}</p>}
    {loading ? <p role="status">Loading email jobs…</p> : !queue?.jobs.length ? <p>No email jobs match this filter.</p> : <ul className="local-campaign-list">
      {queue.jobs.map(job => <li key={job.id}>
        <div><strong>{job.label}</strong><br /><small>{states[job.status]} · {formatDate(job.createdAt)} · {job.attempts} delivery attempts</small>
          {job.retryDates.length > 0 && <p>{job.retryDates.length} local replays · Last {formatDate(job.retryDates.at(-1)!)}</p>}
        </div>
        {job.status === "FAILED" && <button className="secondary" type="button" disabled={!!busy || job.retryDates.length >= job.retryLimit} onClick={() => void retry(job)}>
          {job.retryDates.length >= job.retryLimit ? "Preview retry limit reached" : busy === job.id ? "Rendering…" : "Retry with sample data"}
        </button>}
      </li>)}
    </ul>}
    {preview && <section aria-label="Email job replay" role="status">
      <h3>{preview.label} preview</h3><p><strong>{preview.subject}</strong></p><p className="campaign-copy">{preview.text}</p>
    </section>}
  </section>;
}
