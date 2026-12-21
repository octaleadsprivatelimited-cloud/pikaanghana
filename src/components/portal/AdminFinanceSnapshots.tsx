import { useEffect, useState, type FormEvent } from "react";
import { CommerceApiError, commerceApi, saveCommerceDownload } from "@/lib/commerce-api";

const path = "/api/v1/admin/payments/local-snapshots";
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(new Date());
const names = { SETTLEMENTS: "Payout and settlement", OUTSTANDING: "Outstanding payment" } as const;
type Report = keyof typeof names;
type Snapshot = { id: string; report: Report; from: string; to: string; createdAt: string; rows: number };
const message = (reason: unknown) => reason instanceof Error ? reason.message : "The finance snapshot is unavailable.";

export function AdminFinanceSnapshots({ canExport }: { canExport: boolean }) {
  const [records, setRecords] = useState<Snapshot[]>();
  const [page, setPage] = useState(1);
  const [next, setHasNext] = useState(false);
  const [updated, setUpdated] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const task = new AbortController();
    void commerceApi<{ items: Snapshot[]; next: boolean }>(`${path}?page=${page}`, { signal: task.signal })
      .then(result => { if (!task.signal.aborted) { setRecords(result.items); setHasNext(result.next); } }).catch(reason => {
        if (!task.signal.aborted && !(reason instanceof CommerceApiError && reason.status === 404)) setError(message(reason));
      });
    return () => task.abort();
  }, [page, updated]);

  if (!records && !error) return null;
  async function run(op: () => Promise<void>) {
    setBusy(true); setError("");
    try { await op(); } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }
  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void run(async () => {
      await commerceApi(path, { method: "POST", body: JSON.stringify(Object.fromEntries(data)) });
      setPage(1); setUpdated(value => value + 1); setNotice("Snapshot saved");
    });
  }

  return <details className="panel admin-commerce-evidence">
    <summary>Historical payment snapshots</summary>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {canExport && <form onSubmit={create}>
      <label>Report <select name="report">{Object.entries(names).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <label>From <input type="date" name="from" required defaultValue={today().slice(0, 8) + "01"} max={today()} /></label>
      <label>Through <input type="date" name="to" required defaultValue={today()} max={today()} /></label>
      <button className="secondary" disabled={busy}>Save snapshot</button>
    </form>}
    {records?.length ? <ul>{records.map(row => <li key={row.id}>{names[row.report]} · {row.from} to {row.to} · {row.rows} rows · {new Date(row.createdAt).toLocaleString()}{" "}
      {canExport && <button type="button" className="secondary" disabled={busy} onClick={() => void run(() => saveCommerceDownload(
        `${path}/${row.id}/download`, `pikaanghana-${row.report.toLowerCase()}-${row.to}.csv`))}>Download snapshot</button>}
    </li>)}</ul> : <p>No snapshots saved.</p>}
    {(page > 1 || next) && <div className="theme-editor-buttons">
      <button className="secondary" type="button" disabled={busy || page === 1} onClick={() => setPage(value => value - 1)}>Previous snapshots</button>
      <button className="secondary" type="button" disabled={busy || !next} onClick={() => setPage(value => value + 1)}>Next snapshots</button>
    </div>}
  </details>;
}
