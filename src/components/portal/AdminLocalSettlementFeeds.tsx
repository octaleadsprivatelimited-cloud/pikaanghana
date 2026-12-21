import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowDownToLine, RefreshCw } from "lucide-react";
import { money } from "@/data/commerce";
import { commerceApi } from "@/lib/commerce-api";
import "./admin-payment-settlements.css";

type FeedCounts = { files: number; imported: number; replayed: number; conflicts: number; rejected: number; failed: number; hasMore: boolean; matched?: number; matchedGateway?: number; matchedCod?: number };
type FeedRun = {
  startedAt: string; completedAt: string; gateway: FeedCounts; bank: FeedCounts; cod: FeedCounts;
};
type FeedStatus = { enabled: boolean; running: boolean; intervalSeconds: number; lastRun: FeedRun | null; lastActivity: FeedRun | null };
type BankRow = { id: string; reference: string; amountMinor: number; bookedDate: string; status: "MATCHED" | "REVIEW"; reason: keyof typeof bankReasons;
  payout?: { provider: string; reference: string }; remittance?: { courier: string; reference: string }; orderNumber?: string;
  affiliatePayout?: { id: string }; groupedRemittances?: { reference: string }[] };
type BankList = { items: BankRow[]; page: number; pages: number; total: number };

const bankReasons = {
  MATCHED: "Matched",
  MANUAL_ORDER_RECEIPT: "Manual order payment",
  AFFILIATE_PAYOUT: "Affiliate payout",
  REFERENCE_MISMATCH: "Reference differs",
  AMOUNT_MISMATCH: "Amount differs",
  DATE_MISMATCH: "Outside booking date range",
  AMBIGUOUS_REFERENCE: "Multiple statements share this reference",
  PAYOUT_NOT_FOUND: "Statement reference not found",
  PAYOUT_ALREADY_MATCHED: "Statement already linked",
  AWAITING_SYNC: "Awaiting next sync",
} as const;
const endpoint = "/api/v1/admin/payments/local-feeds";
const displayDate = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const errorText = (error: unknown) => error instanceof Error ? error.message : "The local feed status is unavailable";

export function AdminLocalSettlementFeeds({ canUpdate }: { canUpdate: boolean }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState("");
  const [version, setVersion] = useState(0);
  const [status, setStatus] = useState<FeedStatus | null>(null);
  const [banks, setBanks] = useState<BankList | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [matching, setMatching] = useState<BankRow>();
  const activity = useRef<string | undefined>(undefined);
  const countsRun = status?.lastActivity || status?.lastRun;

  useEffect(() => {
    if (!open) return;
    let active = true;
    let querying = false;
    const load = async () => {
      if (querying) return;
      querying = true;
      try {
        const query = new URLSearchParams({ page: String(page), ...(filter ? { status: filter } : {}) });
        const [settings, records] = await Promise.all([
          commerceApi<FeedStatus>(endpoint), commerceApi<BankList>(`/api/v1/admin/payments/bank-payouts?${query}`),
        ]);
        if (active) {
          const completedAt = settings.lastActivity?.completedAt ?? "";
          const changed = activity.current !== undefined && activity.current !== completedAt;
          activity.current = completedAt;
          if (changed) window.dispatchEvent(new Event("pikaanghana:settlement-feeds-synced"));
          setStatus(settings); setBanks(records); setError("");
        }
      } catch (reason) { if (active) setError(errorText(reason)); }
      finally { querying = false; }
    };
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 15_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [open, filter, page, version]);

  const run = async () => {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await commerceApi(`${endpoint}/sync`, { method: "POST" });
      window.dispatchEvent(new Event("pikaanghana:settlement-feeds-synced"));
      setVersion(value => value + 1);
    } catch (reason) { setError(errorText(reason)); }
    finally { setPending(false); }
  };
  async function match(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!matching) return;
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setPending(true); setError("");
    try {
      await commerceApi(`/api/v1/admin/payments/bank-payouts/${matching.id}/match`, { method: "POST", body: JSON.stringify({ ...values, confirmed: true }) });
      setMatching(undefined); setVersion(value => value + 1);
      window.dispatchEvent(new Event("pikaanghana:settlement-feeds-synced"));
    } catch (reason) { setError(errorText(reason)); }
    finally { setPending(false); }
  }

  return <section className="panel admin-commerce-report admin-payment-settlements">
    <details onToggle={event => setOpen(event.currentTarget.open)}>
      <summary><ArrowDownToLine aria-hidden="true" />Local settlement feeds</summary>
      <div className="admin-commerce-report-body">
        <p>Bank records match gateway payouts or COD remittances by exact reference, amount, and a booking date up to three days after the statement date.</p>
        {status && <p role="status">{status.enabled ? `Automatic sync every ${status.intervalSeconds} seconds in local development.` : "Automatic test feeds are disabled on this server."}</p>}
        <div className="settlement-actions">
          {canUpdate && status?.enabled && <button className="primary" type="button" disabled={pending || status.running} onClick={() => void run()}>{pending || status.running ? "Syncing…" : "Sync local feeds"}</button>}
          <button className="secondary" type="button" onClick={() => setVersion(value => value + 1)} disabled={pending}><RefreshCw /> Refresh feed status</button>
        </div>
        {error && <p className="settlement-error" role="alert">{error}</p>}
        {matching && <form className="settlement-fields" onSubmit={event => void match(event)}>
          <p>Link {matching.reference} · {money(matching.amountMinor / 100)} · {matching.bookedDate}</p>
          <label>Statement type<select name="kind"><option value="GATEWAY">Gateway payout</option><option value="COD">COD remittance</option></select></label>
          <label>Statement ID<input name="statementId" required minLength={36} maxLength={36} /></label>
          <label>Reference difference<select name="reasonCode"><option value="REFERENCE_CHANGED_IN_BANK">Reference changed by bank</option><option value="REFERENCE_TRUNCATED">Bank reference truncated</option></select></label>
          <label><input type="checkbox" required /> Confirm the different reference belongs to this statement</label>
          <button className="primary" type="submit" disabled={pending}>Link bank record</button>
          <button className="secondary" type="button" disabled={pending} onClick={() => setMatching(undefined)}>Cancel</button>
        </form>}
        {status?.lastRun && <p>Last sync {displayDate.format(new Date(status.lastRun.completedAt))} (India time)</p>}
        {countsRun && <>
          {status?.lastActivity && <p>Last feed activity {displayDate.format(new Date(status.lastActivity.completedAt))} (India time)</p>}
          <dl className="admin-commerce-report-metrics">
            {(["gateway", "bank", "cod"] as const).map(kind => {
              const counts = countsRun[kind];
              return <div key={kind}><dt>{kind === "gateway" ? "Gateway payouts" : kind === "bank" ? "Bank records" : "COD remittances"}</dt>
                <dd>{counts.imported} imported</dd>
                <small>{counts.replayed} replays · {counts.conflicts} conflicts · {counts.rejected} rejected · {counts.failed} retrying{typeof counts.matched === "number" && (counts.matchedCod === undefined ? ` · ${counts.matched} bank matches` : ` · ${counts.matchedGateway} gateway and ${counts.matchedCod} COD matches`)}{counts.hasMore && " · More files pending"}</small>
              </div>;
            })}
          </dl>
        </>}
        <h3>Bank transactions</h3>
        <div className="settlement-actions settlement-list-controls">
          <label>Bank match status<select value={filter} onChange={event => { setFilter(event.target.value); setPage(1); }}><option value="">All bank transactions</option><option value="REVIEW">Needs review</option><option value="MATCHED">Matched</option></select></label>
        </div>
        {open && !banks && !error && <p role="status">Loading bank feed…</p>}
        {banks && !banks.items.length && <p>No bank transactions on this page.</p>}
        {banks && banks.items.length > 0 && <div className="table-wrap settlement-table" role="region" aria-label="Bank transactions" tabIndex={0}>
          <table><thead><tr><th scope="col">Reference</th><th scope="col">Booked date</th><th scope="col">Bank amount</th><th scope="col">Result</th><th scope="col">Statement</th></tr></thead>
            <tbody>{banks.items.map(transaction => <tr key={transaction.id}>
              <th scope="row">{transaction.reference}</th><td>{transaction.bookedDate}</td><td>{money(transaction.amountMinor / 100)}</td><td>{bankReasons[transaction.reason]}</td><td>{transaction.orderNumber ||
                (transaction.groupedRemittances ? `COD · ${transaction.groupedRemittances.map(item => item.reference).join(", ")}` : transaction.remittance ? `COD · ${transaction.remittance.reference}` :
                  transaction.affiliatePayout ? `Affiliate payout ${transaction.affiliatePayout.id}` : transaction.payout?.reference || "—")}
                {canUpdate && status?.enabled && transaction.status === "REVIEW" && <button className="secondary" type="button" disabled={pending} onClick={() => { setMatching(transaction); setError(""); }}>Review alternate reference</button>}</td>
            </tr>)}</tbody>
          </table>
        </div>}
        {banks && banks.pages > 1 && <div className="settlement-actions">
          <button className="secondary" type="button" disabled={page <= 1} onClick={() => setPage(value => value - 1)}>Previous</button>
          <span>Page {banks.page} of {banks.pages}</span>
          <button className="secondary" type="button" disabled={page >= banks.pages} onClick={() => setPage(value => value + 1)}>Next</button>
        </div>}
      </div>
    </details>
  </section>;
}
