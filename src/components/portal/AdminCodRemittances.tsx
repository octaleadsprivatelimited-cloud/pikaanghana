import { useEffect, useId, useState } from "react";
import { RefreshCw, Truck } from "lucide-react";
import { money } from "@/data/commerce";
import { commerceApi } from "@/lib/commerce-api";
import { localCampaignHost } from "@/lib/local-campaign-tracking";
import { codRemittanceMatchLabels, type CodRemittanceDetail, type CodRemittancePage, type CodRemittanceSummary } from "../../../commerce-api/src/cod-remittance-contract";
import "./admin-payment-settlements.css";

const path = "/api/v1/admin/payments/cod-remittances";
const formatMoney = (minor: number) => money(minor / 100);
const statusLabel = (status: CodRemittanceSummary["status"]) => status === "RECONCILED" ? "Reconciled" : "Needs review";
const bankStatus = (item: CodRemittanceSummary) => item.bankMatch ? "Bank matched" : item.requiresBankMatch ? "Awaiting bank match" : "Historical";
type BankGroup = { reference: string; bookedDate: string; amountMinor: string; allocatedMinor: string; differenceMinor: string; matched: boolean;
  statements: { id: string; reference: string; courier: string; remittedDate: string; amountMinor: string; revision: number }[] };

function GroupedBankDeposit({ canUpdate, onMatched }: { canUpdate: boolean; onMatched: () => void }) {
  const [local, setLocal] = useState(false);
  const [reference, setReference] = useState("");
  const [group, setGroup] = useState<BankGroup>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => { setLocal(localCampaignHost()); }, []);
  const load = async () => {
    setBusy(true); setGroup(undefined); setError(""); setConfirmed(false);
    try { setGroup(await commerceApi<BankGroup>(`/api/v1/admin/payments/cod-bank-groups?${new URLSearchParams({ reference: reference.trim() })}`)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "The grouped COD deposit could not be loaded."); }
    finally { setBusy(false); }
  };
  const match = async () => {
    if (!group || !confirmed || busy || !canUpdate || group.matched) return;
    setBusy(true); setError("");
    try {
      setGroup(await commerceApi<BankGroup>("/api/v1/admin/payments/cod-bank-groups", { method: "POST", body: JSON.stringify({ reference: group.reference, confirmed,
        remittances: group.statements.map(({ id, revision }) => ({ id, revision })) }) }));
      onMatched();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "The grouped COD evidence could not be matched."); }
    finally { setBusy(false); }
  };
  if (!local) return null;
  return <details className="settlement-review"><summary>Match one bank deposit to multiple COD statements</summary>
    <form className="settlement-actions" onSubmit={event => { event.preventDefault(); if (!busy) void load(); }}>
      <label>Shared bank reference<input value={reference} minLength={2} maxLength={100} required disabled={busy} onChange={event => { setReference(event.target.value); setGroup(undefined); setError(""); }} /></label>
      <button type="submit" className="secondary" disabled={busy}>Review bank deposit</button>
    </form>
    {error && <p role="alert" className="settlement-error">{error}</p>}
    {group && <div aria-busy={busy}>
      <p role="status">{group.matched ? "Bank allocations matched. Review each statement to reconcile its shipments." : `Deposit ${group.reference}, ${formatMoney(Number(group.amountMinor))}, booked ${group.bookedDate}.`}</p>
      <ul>{group.statements.map(statement => <li key={statement.id}>{statement.courier} · {statement.reference} · {statement.remittedDate} · {formatMoney(Number(statement.amountMinor))}</li>)}</ul>
      <p>Total allocations {formatMoney(Number(group.allocatedMinor))} · Difference {formatMoney(Number(group.differenceMinor))}</p>
      {!group.matched && canUpdate && <div className="settlement-actions">
        <label><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} /> I verified the deposit and these statements</label>
        <button type="button" className="primary" disabled={busy || !confirmed || group.differenceMinor !== "0"} onClick={() => void match()}>Allocate deposit</button>
      </div>}
    </div>}
  </details>;
}

export function AdminCodRemittances({ canUpdate }: { canUpdate: boolean }) {
  const title = useId();
  const [opened, setOpened] = useState(false);
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<"" | CodRemittanceSummary["status"]>("");
  const [version, setVersion] = useState(0);
  const [list, setList] = useState<CodRemittancePage>();
  const [preview, setPreview] = useState<CodRemittanceDetail>();
  const [action, setAction] = useState<"read" | "reconcile">();
  const [listError, setListError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function refreshList() {
    setList(undefined);
    setListError("");
    setVersion(current => current + 1);
  }

  useEffect(() => {
    if (!opened) return;
    window.addEventListener("pikaanghana:settlement-feeds-synced", refreshList);
    return () => window.removeEventListener("pikaanghana:settlement-feeds-synced", refreshList);
  }, [opened]);

  useEffect(() => {
    if (!opened) return;
    let current = true;
    const query = new URLSearchParams({ page: String(page), ...(filter ? { status: filter } : {}) });
    void commerceApi<CodRemittancePage>(`${path}?${query}`).then(result => {
      if (!current) return;
      if (page > result.pages) setPage(result.pages);
      else setList(result);
    }).catch(reason => {
      if (current) setListError(reason instanceof Error ? reason.message : "COD remittances could not be loaded.");
    });
    return () => { current = false; };
  }, [opened, page, filter, version]);

  async function review(id: string) {
    if (action) return;
    setAction("read");
    if (preview?.id !== id) setPreview(undefined);
    setError("");
    setNotice("");
    try {
      setPreview(await commerceApi<CodRemittanceDetail>(`${path}/${encodeURIComponent(id)}`));
    } catch (reason) {
      setPreview(current => current ? { ...current, canReconcile: false } : current);
      setError(reason instanceof Error ? reason.message : "The COD remittance could not be loaded.");
    } finally { setAction(undefined); }
  }

  async function reconcile() {
    if (!canUpdate || action || !preview?.canReconcile) return;
    setAction("reconcile");
    setError("");
    setNotice("");
    try {
      const result = await commerceApi<CodRemittanceDetail>(`${path}/${encodeURIComponent(preview.id)}/reconcile`, {
        method: "POST", body: JSON.stringify({ revision: preview.revision }),
      });
      setPreview(result);
      refreshList();
      setNotice("COD remittance reconciled.");
    } catch (reason) {
      setPreview({ ...preview, canReconcile: false });
      setError(reason instanceof Error ? reason.message : "The COD remittance could not be reconciled.");
    } finally { setAction(undefined); }
  }

  return <section className="panel admin-commerce-report admin-payment-settlements" aria-labelledby={title}>
    <details onToggle={event => setOpened(event.currentTarget.open)}>
      <summary id={title}><Truck aria-hidden="true" />COD remittances</summary>
      <div className="admin-commerce-report-body">
        <p>Review cash collected for delivered orders and parcels. Reconciliation requires matching shipment amounts, courier fees and a separate bank transaction.</p>
        {opened && <GroupedBankDeposit canUpdate={canUpdate} onMatched={() => { refreshList(); setPreview(undefined); }} />}
        <div className="settlement-actions settlement-list-controls">
          <label>Remittance status<select value={filter} disabled={Boolean(action)} onChange={event => {
            setFilter(event.target.value as typeof filter);
            setPage(1);
            refreshList();
          }}><option value="">All remittances</option><option value="REVIEW">Needs review</option><option value="RECONCILED">Reconciled</option></select></label>
          <button className="secondary" type="button" disabled={Boolean(action)} onClick={refreshList}><RefreshCw aria-hidden="true" /> Refresh remittances</button>
        </div>
        {listError && <p role="alert" className="settlement-error">{listError}</p>}
        {opened && !list && !listError && <p role="status">Loading COD remittances…</p>}
        {list && list.items.length > 0 && <div className="table-wrap settlement-table" role="region" aria-label="Imported COD remittances" tabIndex={0}>
          <table><thead><tr><th scope="col">Reference</th><th scope="col">Courier</th><th scope="col">Remitted date</th><th scope="col">Received</th><th scope="col">Status</th><th scope="col">Bank evidence</th><th scope="col">Action</th></tr></thead>
            <tbody>{list.items.map(item => <tr key={item.id}>
              <th scope="row">{item.reference}</th><td>{item.courier}</td><td>{item.remittedDate}</td><td>{formatMoney(item.receivedMinor)}</td><td>{statusLabel(item.status)}</td><td>{bankStatus(item)}</td>
              <td><button className="secondary" type="button" disabled={Boolean(action)} aria-label={`Review COD remittance ${item.reference}`} onClick={() => void review(item.id)}>Review</button></td>
            </tr>)}</tbody>
          </table>
        </div>}
        {list && !list.items.length && <p role="status">No COD remittances match this view.</p>}
        {list && list.pages > 1 && <div className="settlement-actions" aria-label="Remittance pages">
          <button className="secondary" type="button" disabled={page <= 1 || Boolean(action)} onClick={() => { setPage(page - 1); refreshList(); }}>Previous</button>
          <span>Page {list.page} of {list.pages}</span>
          <button className="secondary" type="button" disabled={page >= list.pages || Boolean(action)} onClick={() => { setPage(page + 1); refreshList(); }}>Next</button>
        </div>}
        {action === "read" && <p role="status">Checking COD remittance matches…</p>}
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert" className="settlement-error">{error}</p>}
        {preview && <div className="settlement-review" aria-busy={Boolean(action)}>
          <h3>{preview.reference} · {statusLabel(preview.status)}</h3>
          <p>Statement ID <code>{preview.id}</code></p>
          {preview.bankMatch ? <p role="status">{preview.bankMatch.grouped ? "Grouped bank deposit" : "Bank transaction"} {preview.bankMatch.reference} allocated {formatMoney(preview.bankMatch.amountMinor)} on {preview.bankMatch.bookedDate}.</p>
            : preview.requiresBankMatch ? <p role="status">Awaiting bank transaction {preview.expectedBankReference}.</p> : <p>Historical reconciliation.</p>}
          <dl className="admin-commerce-report-metrics">
            <div><dt>Reported collections</dt><dd>{formatMoney(preview.collectedMinor)}</dd></div>
            <div><dt>Courier fees</dt><dd>{formatMoney(preview.feeMinor)}</dd></div>
            <div><dt>Reported collections less fees</dt><dd>{formatMoney(preview.expectedMinor)}</dd></div>
            <div><dt>Received</dt><dd>{formatMoney(preview.receivedMinor)}</dd></div>
            <div><dt>Difference</dt><dd>{formatMoney(preview.differenceMinor)}</dd></div>
          </dl>
          <div className="table-wrap settlement-table" role="region" aria-label="COD shipment matches" tabIndex={0}>
            <table><thead><tr><th scope="col">AWB</th><th scope="col">Order</th><th scope="col">Collection for</th><th scope="col">Expected collection</th><th scope="col">Reported collection</th><th scope="col">Fee</th><th scope="col">Match</th></tr></thead>
              <tbody>{preview.entries.map(entry => <tr key={entry.awb}>
                <th scope="row">{entry.awb}</th><td>{entry.orderNumber ?? "—"}</td><td>{entry.scope === "PARCEL" ? "Parcel" : entry.orderNumber ? "Whole order" : "—"}</td>
                <td>{entry.shipmentExpectedMinor === undefined ? "—" : formatMoney(entry.shipmentExpectedMinor)}</td>
                <td>{formatMoney(entry.collectedMinor)}</td><td>{formatMoney(entry.feeMinor)}</td><td>{codRemittanceMatchLabels[entry.match]}</td>
              </tr>)}</tbody>
            </table>
          </div>
          {preview.status === "REVIEW" && <div className="settlement-actions">
            <button className="secondary" type="button" disabled={Boolean(action)} onClick={() => void review(preview.id)}><RefreshCw aria-hidden="true" /> Recheck matches</button>
            {canUpdate && <button className="primary" type="button" disabled={!preview.canReconcile || Boolean(action)} onClick={() => void reconcile()}>{action === "reconcile" ? "Reconciling…" : "Reconcile remittance"}</button>}
          </div>}
          {preview.status === "REVIEW" && !preview.canReconcile && <p>Review shipment exceptions and any amount difference before reconciling.</p>}
        </div>}
      </div>
    </details>
  </section>;
}
