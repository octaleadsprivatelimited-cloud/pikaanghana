import { AdminPanelSummary } from "./AdminPanelSummary";
import { useEffect, useState } from "react";
import { commerceApi } from "@/lib/commerce-api";
import { localCampaignHost } from "@/lib/local-campaign-tracking";
import { money } from "@/data/commerce";
import "./trade-workspace.css";

const api = "/api/v1/admin/affiliate-payouts";
type Policy = { id: string; name: string; partner: string; revision: number; enabled: boolean; rateBps: number; earnedFrom: string };
type Ledger = { config: Policy; commissions: { orderId: string; number: string; partner: string; basisMinor: string; amountMinor: string; earnedAt: string; paid: boolean }[];
  payouts: { id: string; reference: string; amountMinor: string; bookedDate: string; orders: number }[] };
const text = (reason: unknown) => reason instanceof Error ? reason.message : "The affiliate ledger could not complete the request.";
const rupees = (minor: string | number) => money(Number(minor) / 100);

export function AdminAffiliatePayouts({ canPay }: { canPay: boolean }) {
  const [local, setLocal] = useState(false);
  const [open, setOpen] = useState(false);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [ledger, setLedger] = useState<Ledger>();
  const [checked, setChecked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  useEffect(() => { setLocal(localCampaignHost()); }, []);
  const loadCampaign = async (id: string) => {
    setLedger(undefined); setError(""); setChecked([]);
    if (!id) return;
    setBusy(true);
    try { setLedger(await commerceApi<Ledger>(`${api}/${id}`)); }
    catch (reason) { setError(text(reason)); }
    finally { setBusy(false); }
  };
  const load = async () => {
    setError(""); setBusy(true);
    try { setPolicies(await commerceApi<Policy[]>(api)); }
    catch (reason) { setError(text(reason)); }
    finally { setBusy(false); }
  };
  const change = async (id: string, path: string, method: string, body: object, message: string) => {
    setBusy(true); setError(""); setResult("");
    try {
      const data = await commerceApi<{ accrued?: number; adjusted?: number }>(`${api}/${id}/${path}`, { method, body: JSON.stringify(body) });
      setResult(data.accrued === undefined ? message : `${data.accrued} new commissions and ${data.adjusted ?? 0} revised commissions.`);
      setLedger(await commerceApi<Ledger>(`${api}/${id}`));
      setChecked([]);
    } catch (reason) { setError(text(reason)); }
    finally { setBusy(false); }
  };
  if (!local) return null;
  const selected = ledger?.config;
  return <details className="panel trade-workspace trade-block" onToggle={event => { setOpen(event.currentTarget.open); if (event.currentTarget.open) void load(); }}>
    <AdminPanelSummary kind="affiliates" hint="Set commission rates and reconcile partner payments.">Affiliate commission and payouts</AdminPanelSummary>
    {open && <div className="trade-workspace">
      <p>Accrue commission for delivered, funded sales after the return window. Match a separately imported bank debit after the partner is paid.</p>
      {error && <p role="alert">{error}</p>}{result && <p role="status">{result}</p>}
      <div className="trade-form"><label>Affiliate campaign<select defaultValue="" disabled={busy} onChange={event => void loadCampaign(event.target.value)}>
        <option value="">Choose an affiliate campaign</option>{policies.map(policy => <option key={policy.id} value={policy.id}>{policy.name} · {policy.partner}</option>)}
      </select></label><button type="button" disabled={busy} onClick={() => void load()}>Refresh campaigns</button></div>
      {selected && ledger && <>
        <form key={`${selected.id}:${selected.revision}`} className="trade-form" onSubmit={event => {
          event.preventDefault();
          const body = new FormData(event.currentTarget);
          void change(selected.id, "policy", "PUT", { revision: selected.revision, enabled: body.has("enabled"),
            rateBps: Math.round(Number(body.get("rate")) * 100), earnedFrom: body.get("earnedFrom") }, "Commission policy saved.");
        }}><label><input type="checkbox" name="enabled" defaultChecked={selected.enabled} /> Enable commission accrual</label>
          <label>Commission percent<input type="number" name="rate" min="0.01" max="30" step="0.01" defaultValue={selected.rateBps / 100} required /></label>
          <label>Include orders dated from<input type="date" name="earnedFrom" defaultValue={selected.earnedFrom} required /></label>
          <button className="trade-primary" disabled={busy}>Save commission policy</button></form>
        <button type="button" disabled={busy || !selected.enabled} onClick={() => void change(selected.id, "accrue", "POST", {}, "Commission accrued.")}>Accrue and refresh eligible earnings</button>
        <h3>Recent commission entries</h3>
        {!ledger.commissions.length && <p>No commission earned yet.</p>}
        <ul className="trade-list">{ledger.commissions.map(row => <li key={row.orderId} className="trade-line">
          <span>{row.number} · {row.partner} · {row.earnedAt} · {rupees(row.amountMinor)} on {rupees(row.basisMinor)}</span>
          {row.paid ? <strong>Paid</strong> : Number(row.amountMinor) <= 0 ? <span>On hold</span> : canPay ? <label><input type="checkbox" aria-label={`Select commission for ${row.number}`} checked={checked.includes(row.orderId)} disabled={busy || (checked.length >= 50 && !checked.includes(row.orderId))}
            onChange={event => setChecked(event.target.checked ? [...checked, row.orderId] : checked.filter(id => id !== row.orderId))} /> Include in payout</label> : <span>Unpaid</span>}
        </li>)}</ul>
        {canPay && checked.length > 0 && <form className="trade-form" onSubmit={event => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          void change(selected.id, "payout", "POST", { orders: checked, bankReference: data.get("reference"), confirmed: data.has("verified") }, "Affiliate payout recorded.");
        }}><p>{checked.length} selected · {rupees(ledger.commissions.filter(row => checked.includes(row.orderId)).reduce((sum, row) => sum + Number(row.amountMinor), 0))}</p>
          <label>Imported bank debit reference<input name="reference" minLength={2} maxLength={100} required /></label>
          <label><input name="verified" type="checkbox" required /> I verified the already paid bank debit</label>
          <button className="trade-primary" disabled={busy}>Record verified payout</button></form>}
        <h3>Recent verified payouts</h3>
        {!ledger.payouts.length && <p>No recorded bank payouts.</p>}
        <ul className="trade-list">{ledger.payouts.map(row => <li key={row.id} className="trade-line"><span>{row.reference} · {row.bookedDate} · {row.orders} orders</span><strong>{rupees(row.amountMinor)}</strong></li>)}</ul>
      </>}
    </div>}
  </details>;
}
