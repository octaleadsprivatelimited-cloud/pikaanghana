import { AdminPanelSummary } from "./AdminPanelSummary";
import { useEffect, useState, type FormEvent } from "react";
import { commerceApi } from "@/lib/commerce-api";
import { localCampaignHost } from "@/lib/local-campaign-tracking";
import { money } from "@/data/commerce";
import { savedFixtureInstrumentsChanged } from "./LocalCheckoutPayments";
import "./trade-workspace.css";

type Plan = { id: string; revision: number; name: string; description: string; termDays: number; redeemMinimum: number; enabled: boolean; recurringMinor: number };
type Membership = { planName: string; redeemMinimum: number; start: string; end: string; version: number; status: "ACTIVE" | "CANCELLED" | "EXPIRED";
  billing?: { instrumentId: string; priceMinor: number; termDays: number; cycle: number; renew: boolean; issue: "FIXTURE_UNAVAILABLE" | null } };
type MembershipAccount = { plans: Plan[]; member: Membership | null; cards: { id: string; label: string }[];
  charges: { reference: string; amountMinor: number; cycle: number; capturedAt: string }[] };
const adminPath = "/api/v1/admin/memberships";
const accountPath = "/api/v1/account/membership";
const formatDate = (date: string) => new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" }).format(new Date(date));
const request = <T,>(path: string, method: "POST" | "PUT", body: unknown) => commerceApi<T>(path, { method, body: JSON.stringify(body) });
const errorText = (reason: unknown) => reason instanceof Error ? reason.message : "The local membership request could not be completed.";
export const localMembershipChanged = "pikaanghana:local-membership-changed";

function MembershipPlanForm({ plan, busy, onSave }: { plan?: Plan; busy: boolean; onSave: (body: object, planId?: string) => Promise<boolean> }) {
  return <form className="trade-form" onSubmit={event => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    void onSave({ revision: plan?.revision ?? 0, plan: { name: values.get("name"), description: values.get("description"), termDays: Number(values.get("term")),
      redeemMinimum: Number(values.get("minimum")), recurringMinor: Math.round(Number(values.get("price")) * 100), enabled: values.has("active") } }, plan?.id).then(saved => { if (saved && !plan) form.reset(); });
  }}>
    <label>Plan name<input name="name" defaultValue={plan?.name} minLength={2} maxLength={80} required /></label>
    <label>Description<textarea name="description" defaultValue={plan?.description} minLength={2} maxLength={250} required /></label>
    <label>Term in days<input type="number" name="term" defaultValue={plan?.termDays ?? 30} min="7" max="365" required /></label>
    <label>Minimum reward points to redeem<input type="number" name="minimum" defaultValue={plan?.redeemMinimum ?? 5} min="1" max="10000" required /></label>
    <label>Test price per term in ₹<input type="number" name="price" defaultValue={(plan?.recurringMinor ?? 0) / 100} min="0" max="10000" step="0.01" required /> <small>Use 0 for a complimentary plan.</small></label>
    <label><input type="checkbox" name="active" defaultChecked={plan?.enabled ?? true} /> Open for local enrollment</label>
    <button className="trade-primary" type="submit" disabled={busy}>{plan ? "Save membership plan" : "Create membership plan"}</button>
  </form>;
}

export function AdminMembershipPlans({ canRunBilling = false }: { canRunBilling?: boolean }) {
  const [local, setLocal] = useState(false);
  const [open, setOpen] = useState(false);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => { setLocal(localCampaignHost()); }, []);
  const load = async () => {
    setBusy(true); setError("");
    try { setPlans(await commerceApi<Plan[]>(adminPath)); }
    catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  };
  const save = async (data: object, id?: string) => {
    setBusy(true); setError(""); setMessage("");
    try {
      const plan = await request<Plan>(id ? `${adminPath}/${id}` : adminPath, id ? "PUT" : "POST", data);
      setPlans(current => [...current.filter(item => item.id !== plan.id), plan]); setMessage("Membership plan saved."); return true;
    } catch (reason) { setError(errorText(reason)); return false; }
    finally { setBusy(false); }
  };
  if (!local) return null;
  return <details className="panel trade-workspace trade-block" onToggle={event => { setOpen(event.currentTarget.open); if (event.currentTarget.open) void load(); }}>
    <AdminPanelSummary kind="membership" hint="Manage plan prices, renewal periods and member benefits.">Retail membership plans</AdminPanelSummary>
    {open && <div className="trade-workspace">
      <p>Set up complimentary or recurring test plans with a lower loyalty redemption minimum. Existing members retain their accepted price, interval, and benefit.</p>
      {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
      <details className="trade-block"><summary>Create a membership plan</summary><MembershipPlanForm busy={busy} onSave={save} /></details>
      {canRunBilling && <form className="trade-form" onSubmit={event => {
        event.preventDefault(); setBusy(true); setError(""); setMessage("");
        void request<{ renewed: number; issues: number; paused: boolean }>(`${adminPath}/run-billing`, "POST", { confirmed: true })
          .then(report => setMessage(report.paused ? "The payment simulator is disabled." : `${report.renewed} test renewals captured · ${report.issues} require a saved test card.`))
          .catch(reason => setError(errorText(reason))).finally(() => setBusy(false));
      }}><label><input required type="checkbox" /> Run due cycles using saved test cards</label><button type="submit" disabled={busy}>Process due renewals</button></form>}
      {plans.map(plan => <details key={plan.id} className="trade-block"><summary>{plan.name} · {plan.termDays} days{plan.enabled ? "" : " · Closed for enrollment"}</summary>
        <MembershipPlanForm key={plan.revision} plan={plan} busy={busy} onSave={save} /></details>)}
    </div>}
  </details>;
}

function SavedCardChooser({ cards, chosen }: { cards: MembershipAccount["cards"]; chosen?: string }) {
  return <label>Saved test card<select name="instrument" required defaultValue={cards.some(card => card.id === chosen) ? chosen : ""}>
    <option value="">Choose a saved test card</option>{cards.map(card => <option key={card.id} value={card.id}>{card.label}</option>)}
  </select></label>;
}

export function CustomerMembership() {
  const [local, setLocal] = useState(false);
  const [data, setData] = useState<MembershipAccount>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const reload = async () => setData(await commerceApi<MembershipAccount>(accountPath));
  useEffect(() => {
    if (!localCampaignHost()) return;
    setLocal(true);
    const controller = new AbortController();
    const load = () => void commerceApi<MembershipAccount>(accountPath, { signal: controller.signal }).then(result => { if (!controller.signal.aborted) setData(result); })
      .catch(reason => { if (!controller.signal.aborted) setError(errorText(reason)); });
    load();
    window.addEventListener(savedFixtureInstrumentsChanged, load);
    return () => { controller.abort(); window.removeEventListener(savedFixtureInstrumentsChanged, load); };
  }, []);
  const action = async (mode: "join" | "cancel" | "renewal", payload?: object) => {
    if (!data || busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const member = await request<Membership>(`${accountPath}/${mode}`, mode === "renewal" ? "PUT" : "POST", { confirmed: true, version: data.member?.version ?? 0, ...payload });
      setData(current => current && { ...current, member });
      await reload();
      window.dispatchEvent(new Event(localMembershipChanged));
      setMessage(mode === "join" ? "Membership started." : mode === "renewal" ? "Subscription renewal updated." : "Membership cancelled.");
    } catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  };
  if (!local || (!error && (!data || (!data.member && !data.plans.length)))) return null;
  const billing = data?.member?.billing;
  const fixOrRenew = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void action("renewal", { enabled: true, instrumentId: fields.get("instrument") });
  };
  return <section className="panel trade-workspace trade-block" aria-label="Retail membership">
    <h2>Retail membership</h2>
    {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    {data?.member && <p>{data.member.planName} · {data.member.status.toLowerCase()} · {data.member.status === "ACTIVE" ? `Ends ${formatDate(data.member.end)}. Redeem from ${data.member.redeemMinimum} points, subject to current rewards rules.` : "Choose an available plan to start a new term."}</p>}
    {billing && <section className="trade-block" aria-label="Recurring test subscription">
      <p>{money(billing.priceMinor / 100)} every {billing.termDays} days · {billing.renew ? "Automatic renewal on" : "Automatic renewal off"}</p>
      {billing.renew && <p>Next test renewal {formatDate(data!.member!.end)}.</p>}
      {billing.issue && <p role="alert">The saved test card is unavailable. Select another card and opt in again.</p>}
      {billing.renew && <form className="trade-form" onSubmit={event => { event.preventDefault(); void action("renewal", { enabled: false }); }}>
        <label><input type="checkbox" required /> Stop future test charges. Keep the current term until it ends.</label><button type="submit" disabled={busy}>Cancel automatic renewal</button>
      </form>}
      <form className="trade-form" onSubmit={fixOrRenew}>
        <SavedCardChooser cards={data?.cards ?? []} chosen={billing.instrumentId} />
        <label><input type="checkbox" required /> I agree to test charges of {money(billing.priceMinor / 100)} every {billing.termDays} days until I cancel.</label>
        <button type="submit" disabled={busy || !data?.cards.length}>{billing.renew ? "Update test card" : "Resume automatic renewal"}</button>
      </form>
    </section>}
    {data?.member?.status === "ACTIVE" && !billing ? <form className="trade-form" onSubmit={event => { event.preventDefault(); void action("cancel"); }}>
      <label><input type="checkbox" required /> End my current benefits</label><button disabled={busy} type="submit">Cancel membership</button></form> : null}
    {data?.member?.status !== "ACTIVE" && !billing?.renew &&
      <ul className="trade-list">{data?.plans.map(plan => <li key={plan.id} className="trade-block">
        <h3>{plan.name}</h3><p>{plan.description}</p><p>{plan.recurringMinor ? `${money(plan.recurringMinor / 100)} test charge every ${plan.termDays} days` : `Complimentary · ${plan.termDays} days`} · Redeem from {plan.redeemMinimum} points</p>
        {plan.recurringMinor > 0 ? <form className="trade-form" onSubmit={event => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          void action("join", { planId: plan.id, billing: { instrumentId: fields.get("instrument"), revision: plan.revision, priceMinor: plan.recurringMinor, termDays: plan.termDays, autoRenew: true } });
        }}><SavedCardChooser cards={data.cards} /><label><input type="checkbox" required /> I agree to the first test charge and renewals until I cancel.</label>
          <button type="submit" className="trade-primary" disabled={busy || !data.cards.length}>Start test subscription</button>
          {!data.cards.length && <small>Save a test card under Local test payments and saved instruments.</small>}
        </form> : <button className="trade-primary" type="button" disabled={busy} onClick={() => void action("join", { planId: plan.id })}>{data.member ? `Start a new ${plan.name} term` : `Join ${plan.name}`}</button>}
      </li>)}</ul>}
    {Boolean(data?.charges.length) && <section className="trade-block"><h3>Captured local test charges</h3><ul className="trade-list">{data?.charges.map(charge => <li className="trade-line" key={charge.reference}>
      <span>Cycle {charge.cycle} · {formatDate(charge.capturedAt)} · {charge.reference}</span><strong>{money(charge.amountMinor / 100)}</strong></li>)}</ul></section>}
    {data && <button type="button" disabled={busy} onClick={() => { setError(""); void reload().catch(reason => setError(errorText(reason))); }}>Refresh membership</button>}
  </section>;
}
