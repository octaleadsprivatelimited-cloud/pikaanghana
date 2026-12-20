import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Banknote, RefreshCw } from "lucide-react";
import { money } from "@/data/commerce";
import { CommerceApiError, commerceApi } from "@/lib/commerce-api";
import {
  parseSettlementMoney, settlementEntryKinds, settlementMatchLabels, settlementMaxEntries,
  settlementMaxMoneyMinor, settlementProviders, settlementReferencePattern, settlementTotals, type SettlementDetail,
  type SettlementPage, type SettlementProvider, type SettlementStatement,
} from "../../../commerce-api/src/payment-settlement-contract";
import "./admin-payment-settlements.css";

const path = "/api/v1/admin/payments/settlements";
const formatMoney = (minor: number) => money(minor / 100);
const dateInIndia = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const referenceHelp = "Use a reference from your statement with letters, digits, underscores, periods, slashes, colons or hyphens.";

type Fields = { provider: SettlementProvider; reference: string; payoutDate: string; bank: string; fees: string; lines: string };

function statementFields(statement?: SettlementDetail): Fields {
  if (!statement) return { provider: "cashfree", reference: "", payoutDate: dateInIndia(), bank: "", fees: "0.00", lines: "" };
  return {
    provider: statement.provider, reference: statement.reference, payoutDate: statement.payoutDate,
    bank: (statement.bankMinor / 100).toFixed(2), fees: (statement.feeMinor / 100).toFixed(2),
    lines: statement.entries.map(entry => `${entry.kind},${entry.reference},${(entry.amountMinor / 100).toFixed(2)}`).join("\n"),
  };
}

function parseStatement(fields: Fields): SettlementStatement {
  const bankMinor = parseSettlementMoney(fields.bank);
  const feeMinor = parseSettlementMoney(fields.fees);
  if (bankMinor === null || Math.abs(bankMinor) > settlementMaxMoneyMinor || feeMinor === null || feeMinor < 0 || feeMinor > settlementMaxMoneyMinor)
    throw new Error("Enter the bank amount and fees in rupees with up to two decimal places. Fees cannot be negative.");
  if (!settlementReferencePattern.test(fields.reference.trim())) throw new Error(referenceHelp);
  const lines = fields.lines.trim().split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
  if (!lines.length || lines.length > settlementMaxEntries) throw new Error(`Enter 1 to ${settlementMaxEntries} statement lines.`);
  const seen = new Set<string>();
  const entries = lines.map<SettlementStatement["entries"][number]>((line, index) => {
    const [rawKind, reference = "", value = "", extra] = line.split(",").map(part => part.trim());
    const kind = rawKind?.toUpperCase();
    const amountMinor = parseSettlementMoney(value);
    if ((kind !== "CAPTURE" && kind !== "REFUND") || extra !== undefined || !settlementReferencePattern.test(reference) || amountMinor === null || amountMinor <= 0 || amountMinor > settlementMaxMoneyMinor)
      throw new Error(`Line ${index + 1} needs a capture or refund, its reference and a positive amount.`);
    const key = `${kind}:${reference.toLowerCase()}`;
    if (seen.has(key)) throw new Error(`Line ${index + 1} repeats a reference in this statement.`);
    seen.add(key);
    return { kind, reference, amountMinor };
  });
  return { provider: fields.provider, reference: fields.reference.trim(), payoutDate: fields.payoutDate, bankMinor, feeMinor, entries };
}

function SettlementEditor({ statement, disabled, onSave, onClose }: {
  statement?: SettlementDetail;
  disabled: boolean;
  onSave: (input: SettlementStatement) => Promise<void>;
  onClose: () => void;
}) {
  const hintId = useId();
  const [fields, setFields] = useState(() => statementFields(statement));
  const [error, setError] = useState("");
  const fixedPayout = Boolean(statement?.importedFromFeed || statement?.bankMatch);
  const update = (field: keyof Fields, value: string) => {
    setFields(current => ({ ...current, [field]: value }));
    setError("");
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabled) return;
    setError("");
    try { await onSave(parseStatement(fields)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "The statement could not be saved."); }
  };
  return <form className="settlement-form" onSubmit={event => void submit(event)}>
    <h3>{statement ? "Correct statement" : "Record a payout statement"}</h3>
    <fieldset className="settlement-fields" disabled={disabled}>
      <label>Payment provider<select value={fields.provider} onChange={event => update("provider", event.target.value)} disabled={fixedPayout}>
        {Object.entries(settlementProviders).map(([provider, label]) => <option key={provider} value={provider}>{label}</option>)}
      </select></label>
      <label>Payout reference<input value={fields.reference} onChange={event => update("reference", event.target.value)} maxLength={100} required readOnly={fixedPayout} /></label>
      <label>Bank payout date<input type="date" value={fields.payoutDate} onChange={event => update("payoutDate", event.target.value)} min="2000-01-01" max={dateInIndia()} required readOnly={fixedPayout} /></label>
      <label>Bank amount (₹)<input inputMode="decimal" maxLength={15} value={fields.bank} onChange={event => update("bank", event.target.value)} required readOnly={fixedPayout} /></label>
      <label>Fees and taxes (₹)<input inputMode="decimal" maxLength={14} value={fields.fees} onChange={event => update("fees", event.target.value)} required /></label>
      <label className="settlement-form-lines">Statement lines
        <textarea value={fields.lines} onChange={event => update("lines", event.target.value)} aria-describedby={hintId} rows={5} maxLength={28_000} spellCheck={false} required />
      </label>
      <p id={hintId} className="settlement-form-lines">Enter or paste one line per capture or refund in the format <code>CAPTURE,reference,amount</code> or <code>REFUND,reference,amount</code>. Use gateway payment or refund references, positive amounts, and no header. A negative bank amount represents a debit.</p>
    </fieldset>
    {error && <p role="alert" className="settlement-error">{error}</p>}
    <div className="settlement-actions">
      <button className="primary" type="submit" disabled={disabled}>{disabled ? "Saving…" : "Save for review"}</button>
      <button className="secondary" type="button" onClick={onClose} disabled={disabled}>Cancel</button>
    </div>
  </form>;
}

export function AdminPaymentSettlements({ canUpdate }: { canUpdate: boolean }) {
  const title = useId();
  const [opened, setOpened] = useState(false);
  const [page, setPage] = useState(1);
  const [list, setList] = useState<SettlementPage | null>(null);
  const [preview, setPreview] = useState<SettlementDetail | null>(null);
  const [editor, setEditor] = useState<"new" | "edit" | null>(null);
  const [filter, setFilter] = useState<"" | SettlementDetail["status"]>("");
  const [version, setVersion] = useState(0);
  const [action, setAction] = useState<"read" | "save" | "reconcile" | null>(null);
  const [error, setError] = useState("");
  const [listError, setListError] = useState("");
  const [notice, setNotice] = useState("");
  const saveRetry = useRef<{ key: string; payload: string } | null>(null);

  useEffect(() => {
    const refresh = () => setVersion(value => value + 1);
    window.addEventListener("pikaanghana:settlement-feeds-synced", refresh);
    return () => window.removeEventListener("pikaanghana:settlement-feeds-synced", refresh);
  }, []);

  useEffect(() => {
    if (!opened) return;
    let current = true;
    const query = new URLSearchParams({ page: String(page), ...(filter ? { status: filter } : {}) });
    setListError("");
    void commerceApi<SettlementPage>(`${path}?${query}`).then(result => {
      if (!current) return;
      if (page > result.pages) setPage(result.pages);
      else setList(result);
    }).catch(reason => {
      if (current) setListError(reason instanceof Error ? reason.message : "The settlements could not be loaded.");
    });
    return () => { current = false; };
  }, [opened, page, filter, version]);

  async function review(id: string) {
    if (action) return;
    setAction("read");
    setError("");
    setNotice("");
    try {
      setPreview(await commerceApi<SettlementDetail>(`${path}/${encodeURIComponent(id)}`));
      setEditor(null);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "The statement could not be loaded."); }
    finally { setAction(null); }
  }

  async function save(statement: SettlementStatement) {
    if (action) return;
    setAction("save");
    setError("");
    setNotice("");
    try {
      let saved: SettlementDetail;
      if (editor === "edit" && preview) {
        saved = await commerceApi<SettlementDetail>(`${path}/${encodeURIComponent(preview.id)}`, {
          method: "PUT", body: JSON.stringify({ revision: preview.revision, statement }),
        });
      } else {
        const payload = JSON.stringify(statement);
        if (saveRetry.current?.payload !== payload) saveRetry.current = { key: crypto.randomUUID(), payload };
        saved = await commerceApi<SettlementDetail>(path, { method: "POST", body: payload, headers: { "Idempotency-Key": saveRetry.current.key } });
        saveRetry.current = null;
      }
      setPreview(saved);
      setEditor(null);
      setVersion(value => value + 1);
      setNotice("Statement saved for review.");
    } finally { setAction(null); }
  }

  async function reconcile() {
    if (action || !preview?.canReconcile) return;
    setAction("reconcile");
    setError("");
    setNotice("");
    try {
      const result = await commerceApi<SettlementDetail>(`${path}/${encodeURIComponent(preview.id)}/reconcile`, {
        method: "POST", body: JSON.stringify({ revision: preview.revision }),
      });
      setPreview(result);
      setVersion(value => value + 1);
      setNotice("Statement reconciled.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The statement could not be reconciled.");
      if (reason instanceof CommerceApiError && reason.status === 409) setPreview(current => current ? { ...current, canReconcile: false } : current);
    } finally { setAction(null); }
  }

  const totals = preview ? settlementTotals(preview) : null;
  return <section className="panel admin-commerce-report admin-payment-settlements" aria-labelledby={title}>
    <details onToggle={event => setOpened(event.currentTarget.open)}>
      <summary id={title}><Banknote aria-hidden="true" />Payment settlements</summary>
      <div className="admin-commerce-report-body">
        <p>Record Cashfree or Razorpay INR payouts already shown by your provider. Reconciliation links confirmed store records to the statement and checks the net bank amount.</p>
        <div className="settlement-actions settlement-list-controls">
          <label>Settlement status<select value={filter} disabled={Boolean(action) || Boolean(editor)} onChange={event => {
            setFilter(event.target.value as typeof filter); setPage(1); setList(null);
          }}><option value="">All settlements</option><option value="REVIEW">Needs review</option><option value="RECONCILED">Reconciled</option></select></label>
          {canUpdate && editor === null && <button className="primary" type="button" disabled={Boolean(action)} onClick={() => { setEditor("new"); setError(""); setNotice(""); }}>Record settlement</button>}
        </div>
        {listError && <div className="settlement-actions"><p role="alert" className="settlement-error">{listError}</p><button type="button" className="secondary" onClick={() => setVersion(value => value + 1)}>Retry list</button></div>}
        {opened && !list && !listError && <p role="status">Loading settlements…</p>}
        {list && list.items.length > 0 && <div className="table-wrap settlement-table" role="region" aria-label="Recorded settlements" tabIndex={0}>
          <table><thead><tr><th scope="col">Payout reference</th><th scope="col">Provider</th><th scope="col">Date</th><th scope="col">Bank amount</th><th scope="col">Status</th><th scope="col">Action</th></tr></thead>
            <tbody>{list.items.map(item => <tr key={item.id}>
              <th scope="row">{item.reference}</th><td>{settlementProviders[item.provider]}</td><td>{item.payoutDate}</td><td>{formatMoney(item.bankMinor)}</td><td>{item.status === "RECONCILED" ? "Reconciled" : "Needs review"}</td>
              <td><button className="secondary" type="button" disabled={Boolean(action) || Boolean(editor)} aria-label={`Review settlement ${item.reference}`} onClick={() => void review(item.id)}>Review</button></td>
            </tr>)}</tbody>
          </table>
        </div>}
        {list && !list.items.length && <p role="status">No settlements on this page.</p>}
        {list && list.pages > 1 && <div className="settlement-actions" aria-label="Settlement pages">
          <button className="secondary" type="button" disabled={page <= 1 || Boolean(editor) || Boolean(action)} onClick={() => setPage(current => current - 1)}>Previous</button>
          <span>Page {list.page} of {list.pages}</span>
          <button className="secondary" type="button" disabled={page >= list.pages || Boolean(editor) || Boolean(action)} onClick={() => setPage(current => current + 1)}>Next</button>
        </div>}
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert" className="settlement-error">{error}</p>}
        {editor && <SettlementEditor key={editor === "edit" ? preview?.id : "new"} statement={editor === "edit" ? preview ?? undefined : undefined} disabled={action === "save"} onSave={save} onClose={() => setEditor(null)} />}
        {editor === null && preview && totals && <div className="settlement-review" aria-busy={Boolean(action)}>
          <h3>{preview.reference} · {preview.status === "RECONCILED" ? "Reconciled" : "Needs review"}</h3>
          <p>Statement ID <code>{preview.id}</code></p>
          {preview.bankMatch && <p>Bank feed matched {preview.bankMatch.reference} on {preview.bankMatch.bookedDate}.</p>}
          {preview.importedFromFeed && !preview.bankMatch && <p>Waiting for bank transaction {preview.feedBankReference || preview.reference}. The payout can be reconciled after its independent bank match.</p>}
          <dl className="admin-commerce-report-metrics">
            <div><dt>Statement captures</dt><dd>{formatMoney(totals.captureMinor)}</dd></div>
            <div><dt>Statement refunds</dt><dd>{formatMoney(totals.refundMinor)}</dd></div>
            <div><dt>Fees and taxes</dt><dd>{formatMoney(preview.feeMinor)}</dd></div>
            <div><dt>Expected bank amount</dt><dd>{formatMoney(totals.expectedBankMinor)}</dd></div>
            <div><dt>Recorded bank amount</dt><dd>{formatMoney(preview.bankMinor)}</dd></div>
            <div><dt>Bank difference</dt><dd>{formatMoney(totals.differenceMinor)}</dd></div>
          </dl>
          <div className="table-wrap settlement-table" role="region" aria-label="Statement matches" tabIndex={0}>
            <table><thead><tr><th scope="col">Type</th><th scope="col">Gateway reference</th><th scope="col">Order</th><th scope="col">Statement amount</th><th scope="col">Store amount</th><th scope="col">Match</th></tr></thead>
              <tbody>{preview.entries.map(entry => <tr key={`${entry.kind}:${entry.reference}`}>
                <td>{settlementEntryKinds[entry.kind]}</td><th scope="row">{entry.reference}</th><td>{entry.orderNumber || "—"}</td>
                <td>{formatMoney(entry.amountMinor)}</td><td>{entry.recordedAmountMinor === undefined ? "—" : formatMoney(entry.recordedAmountMinor)}</td><td>{settlementMatchLabels[entry.match]}</td>
              </tr>)}</tbody>
            </table>
          </div>
          {preview.status === "REVIEW" && <div className="settlement-actions">
            <button className="secondary" type="button" disabled={Boolean(action)} onClick={() => void review(preview.id)}><RefreshCw /> Recheck matches</button>
            {canUpdate && <><button className="secondary" type="button" disabled={Boolean(action)} onClick={() => { setEditor("edit"); setError(""); setNotice(""); }}>Correct statement</button>
              <button className="primary" type="button" disabled={!preview.canReconcile || Boolean(action)} onClick={() => void reconcile()}>{action === "reconcile" ? "Reconciling…" : "Reconcile statement"}</button></>}
          </div>}
          {preview.status === "REVIEW" && !preview.canReconcile && <p>Resolve unmatched lines and bank differences before reconciling.</p>}
        </div>}
      </div>
    </details>
  </section>;
}
