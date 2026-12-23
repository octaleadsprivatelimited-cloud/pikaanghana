import { AdminPanelSummary } from "./AdminPanelSummary";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { CommerceApiError, commerceApi } from "@/lib/commerce-api";
import {
  approvalActionLabels, approvalKinds, approvalOperations, automationTriggers, workflowChangedEvent,
  type ApprovalKind, type ApprovalOperation, type AutomationTrigger,
} from "../../../commerce-api/src/commerce-workflow-contract";
import "./admin-merchant-workflows.css";

type Approval = { id: string; operation: ApprovalOperation; categories: ApprovalKind[]; target: string; status: string; note?: string;
  createdAt: string; expiresAt: string; requester: boolean; mayReview: boolean; mayApply: boolean };
type ApprovalDetails = Approval & { body: unknown; headers: Record<string, string> };
type Policy = { revision: number; kinds: ApprovalKind[] };
const approvalPath = "/api/v1/admin/workflow-approvals";
const notificationPath = "/api/v1/admin/merchant-workflows";
const errorText = (value: unknown) => value instanceof Error ? value.message : "The request did not complete.";
const clock = (time: string) => new Date(time).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const statusLabel = (value: string) => value.toLowerCase().replaceAll("_", " ");

export function AdminCommerceWorkflowApprovals({ editPolicy }: { editPolicy: boolean }) {
  const [rows, setRows] = useState<Approval[]>();
  const [policy, setPolicy] = useState<Policy>();
  const [selected, setSelected] = useState<ApprovalDetails>();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");
  const [failure, setFailure] = useState("");
  const [opened, setOpened] = useState(false);
  const load = useCallback(async () => {
    try { setRows(await commerceApi(approvalPath)); }
    catch (error) {
      if (error instanceof CommerceApiError && error.status === 404) return;
      setFailure(errorText(error));
    }
  }, []);
  useEffect(() => {
    void load();
    const refresh = () => { setOpened(true); void load(); };
    window.addEventListener(workflowChangedEvent, refresh);
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 20_000);
    return () => { window.removeEventListener(workflowChangedEvent, refresh); clearInterval(timer); };
  }, [load]);
  useEffect(() => {
    if (editPolicy) void commerceApi<Policy>(`${approvalPath}/policy`).then(setPolicy).catch(() => {});
  }, [editPolicy]);
  const view = async (id: string) => {
    setBusy("details"); setFailure("");
    try { setSelected(await commerceApi(`${approvalPath}/${id}`)); setNote(""); }
    catch (error) { setFailure(errorText(error)); }
    finally { setBusy(""); }
  };
  const decide = async (action: "WITHDRAW" | "APPROVE" | "REJECT") => {
    if (!selected) return;
    setBusy(action); setFailure("");
    try {
      await commerceApi(`${approvalPath}/${selected.id}/decision`, { method: "POST", body: JSON.stringify({ action, note }) });
      toast.success("Approval decision recorded"); setSelected(undefined); await load();
    } catch (error) { setFailure(errorText(error)); }
    finally { setBusy(""); }
  };
  const apply = async () => {
    if (!selected) return;
    setBusy("apply"); setFailure("");
    try {
      const { path, method } = approvalOperations[selected.operation];
      const endpoint = selected.operation === "TRANSLATION_PUBLICATION"
        ? selected.target.split("/").reduce((url, segment, index) => url.replace([":kind", ":key", ":language"][index] ?? "", encodeURIComponent(segment)), path)
        : path.replace(":id", encodeURIComponent(selected.target));
      await commerceApi(endpoint, { method, body: JSON.stringify(selected.body),
        headers: { ...selected.headers, "X-Workflow-Approval": selected.id } });
      setSelected(undefined); toast.success("Approved change applied"); await load();
    } catch (error) { setFailure(errorText(error)); }
    finally { setBusy(""); }
  };
  if (!rows && !policy && !failure) return null;
  return <details className="panel admin-commerce-evidence admin-local-workflows" open={opened} onToggle={event => setOpened(event.currentTarget.open)}>
    <AdminPanelSummary kind="approvals" hint="Choose which changes need a second reviewer and review pending requests.">Local approvals {rows?.some(row => row.status === "PENDING") && <span>· Review pending</span>}</AdminPanelSummary>
    {policy && <form onSubmit={async event => {
      event.preventDefault(); setBusy("policy"); setFailure("");
      try {
        setPolicy(await commerceApi<Policy>(`${approvalPath}/policy`, { method: "PUT", body: JSON.stringify(policy) }));
        toast.success("Approval policy saved");
      } catch (error) { setFailure(errorText(error)); } finally { setBusy(""); }
    }}>
      <fieldset><legend>Require a separate reviewer</legend>
        {approvalKinds.map(kind => <label key={kind}><input type="checkbox" checked={policy.kinds.includes(kind)} onChange={event =>
          setPolicy({ ...policy, kinds: event.target.checked ? [...policy.kinds, kind] : policy.kinds.filter(value => value !== kind) })} /> {approvalActionLabels[kind]}</label>)}
      </fieldset>
      <button className="primary" disabled={Boolean(busy)}>Save approval policy</button>
    </form>}
    {failure && <p className="settings-error" role="alert">{failure}</p>}
    <p>Make the change in its usual admin screen to submit it. A separate authorized staff account reviews the exact request before you can apply it here.</p>
    <button className="secondary" type="button" onClick={() => void load()}>Refresh approvals</button>
    {rows && rows.length === 0 && <p>No approval requests yet.</p>}
    {!!rows?.length && <ul>{rows.map(row => <li key={row.id}><button type="button" className="secondary" disabled={Boolean(busy)} onClick={() => void view(row.id)}>
      {row.categories.map(kind => approvalActionLabels[kind]).join(" / ")} · {row.target} · {statusLabel(row.status)}{row.requester ? " · Your request" : ""}
    </button></li>)}</ul>}
    {selected && <section aria-label="Selected approval" className="merchant-workflow-detail">
      <h3>{selected.categories.map(kind => approvalActionLabels[kind]).join(" / ")}</h3>
      <p>{selected.target} · {statusLabel(selected.status)} · Expires {clock(selected.expiresAt)}</p>
      {selected.note && <p>{selected.note}</p>}
      <details><summary>Review exact submitted values</summary><pre>{JSON.stringify(selected.body, null, 2)}</pre></details>
      {selected.mayApply && selected.status === "APPROVED" && <button className="primary" type="button" disabled={Boolean(busy)} onClick={() => void apply()}>Apply approved change</button>}
      {(selected.status === "PENDING" || selected.status === "APPROVED") && (selected.requester || selected.mayReview) && <>
        <label>Decision note<textarea value={note} onChange={event => setNote(event.target.value)} maxLength={500} /></label>
        <div className="merchant-workflow-actions">
          {selected.requester ? <button type="button" className="secondary" disabled={note.trim().length < 3 || Boolean(busy)} onClick={() => void decide("WITHDRAW")}>Withdraw request</button> :
            selected.status === "PENDING" ? <><button type="button" className="primary" disabled={note.trim().length < 3 || Boolean(busy)} onClick={() => void decide("APPROVE")}>Approve</button>
              <button type="button" className="secondary" disabled={note.trim().length < 3 || Boolean(busy)} onClick={() => void decide("REJECT")}>Reject</button></> : null}
        </div>
      </>}
      {selected.status === "REVIEW" && <p>The previous result needs review. Inspect the target record before making a new request.</p>}
    </section>}
  </details>;
}

type Rule = { name: string; trigger: AutomationTrigger; event: string; scheduleTime?: string; enabled: boolean; channel: "BOTH" | "INBOX" | "EMAIL_PREVIEW"; minQuantity?: number };
type SavedRule = Rule & { id: string; revision: number };
type Preferences = { revision: number; inbox: boolean; emailPreview: boolean; sender: string; from: string; replyTo: string; recipient: string; subject: string; body: string };
type Preview = { sender: string; from: string; replyTo: string; recipient: string; subject: string; message: string };
type WorkflowEvent = Pick<Preview, "subject" | "message"> & { id: string; createdAt: string; trigger: AutomationTrigger; email?: Partial<Preview> };
type WorkflowRun = { id: string; createdAt: string; status: "SUCCEEDED" | "FAILED"; mode: "MANUAL" | "WORKER"; durationMs: number; created?: number; processed?: number; rules?: number };
type WorkflowState = { preferences: Preferences; rules: SavedRule[]; events: WorkflowEvent[]; runs: WorkflowRun[]; triggerOptions: Record<AutomationTrigger, string[]> };
const initialRule: Rule = { name: "", trigger: "ORDER", event: "CONFIRMED", enabled: true, channel: "BOTH" };

export function AdminMerchantNotifications({ editable }: { editable: boolean }) {
  const [state, setState] = useState<WorkflowState>();
  const [rule, setRule] = useState<Rule>(initialRule);
  const [selection, setSelection] = useState<SavedRule>();
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setState(await commerceApi<WorkflowState>(notificationPath)); }
    catch (failure) { if (!(failure instanceof CommerceApiError && failure.status === 404)) setError(errorText(failure)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  if (!state) return error ? <p role="alert">{error}</p> : null;
  const { preferences, rules, events, runs, triggerOptions } = state;
  const withResult = async (key: string, run: () => Promise<void>) => {
    setError(""); setBusy(key);
    try { await run(); } catch (failure) { setError(errorText(failure)); } finally { setBusy(""); }
  };
  const updatePref = (patch: Partial<Preferences>) => setState({ ...state, preferences: { ...preferences, ...patch } });
  const updateRule = (patch: Partial<Rule>) => setRule({ ...rule, ...patch });
  const saveRule = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void withResult("rule", async () => {
      await commerceApi(selection ? `${notificationPath}/rules/${selection.id}` : `${notificationPath}/rules`,
        { method: selection ? "PUT" : "POST", body: JSON.stringify(selection ? { revision: selection.revision, rule } : rule) });
      setSelection(undefined); setRule(initialRule); await load(); toast.success("Notification rule saved");
    });
  };
  return <details className="panel admin-commerce-evidence admin-local-workflows">
    <summary>Local workflow notifications</summary>
    {error && <p role="alert" className="settings-error">{error}</p>}
    <div className="merchant-workflow-actions"><button className="secondary" onClick={() => void load()} disabled={Boolean(busy)}>Refresh</button>
      {editable && <button className="secondary" onClick={() => void withResult("scan", async () => {
        const result = await commerceApi<{ created: number }>(`${notificationPath}/scan`, { method: "POST" });
        await load(); toast.success(`${result.created} workflow notices recorded`);
      })} disabled={Boolean(busy)}>Run rules now</button>}
    </div>
    {editable && <><form onSubmit={event => {
      event.preventDefault(); void withResult("preferences", async () => {
        const saved = await commerceApi<Preferences>(`${notificationPath}/preferences`, { method: "PUT", body: JSON.stringify(preferences) });
        setState({ ...state, preferences: saved }); toast.success("Notification preferences saved");
      });
    }}>
      <fieldset><legend>Sender, template and channels</legend>
        <label><input type="checkbox" checked={preferences.inbox} onChange={event => updatePref({ inbox: event.target.checked })} /> Staff inbox</label>
        <label><input type="checkbox" checked={preferences.emailPreview} onChange={event => updatePref({ emailPreview: event.target.checked })} /> Local email previews</label>
        <label>Sender name<input required maxLength={80} value={preferences.sender} onChange={event => updatePref({ sender: event.target.value })} /></label>
        {(["from", "replyTo", "recipient"] as const).map(field => <label key={field}>{field === "from" ? "From address" : field === "replyTo" ? "Reply-to address" : "Sample recipient"}
          <input type="email" required value={preferences[field]} onChange={event => updatePref({ [field]: event.target.value })} /></label>)}
        <small>Use addresses ending in @example.test. Template tokens are {"{{rule}}"}, {"{{event}}"} and {"{{quantity}}"}.</small>
        <label>Subject<input value={preferences.subject} required maxLength={100} onChange={event => updatePref({ subject: event.target.value })} /></label>
        <label>Message<textarea required value={preferences.body} maxLength={2000} onChange={event => updatePref({ body: event.target.value })} /></label>
      </fieldset>
      <div className="merchant-workflow-actions"><button className="primary" disabled={Boolean(busy)}>Save notifications</button>
        <button type="button" className="secondary" disabled={Boolean(busy)} onClick={() => void withResult("preview", async () =>
          setPreview(await commerceApi<Preview>(`${notificationPath}/preview`, { method: "POST", body: JSON.stringify(preferences) })))}>Preview sample email</button>
      </div>
      {preview && <div className="merchant-workflow-detail"><strong>{preview.subject}</strong><p>{preview.sender} · {preview.from} · To {preview.recipient}</p><p>{preview.message}</p></div>}
    </form>
    <form onSubmit={saveRule}>
      <fieldset><legend>{selection ? "Edit notification rule" : "New notification rule"}</legend>
        <label>Rule name<input value={rule.name} maxLength={80} required onChange={event => updateRule({ name: event.target.value })} /></label>
        <label>Trigger<select value={rule.trigger} onChange={event => {
          const trigger = event.target.value as AutomationTrigger;
          updateRule({ trigger, event: triggerOptions[trigger][0], scheduleTime: trigger === "SCHEDULE" ? "09:00" : undefined, minQuantity: undefined });
        }}>{automationTriggers.map(trigger => <option key={trigger} value={trigger}>{statusLabel(trigger)}</option>)}</select></label>
        <label>Event<select value={rule.event} onChange={event => updateRule({ event: event.target.value })}>
          {triggerOptions[rule.trigger].map(item => <option key={item} value={item}>{statusLabel(item)}</option>)}</select></label>
        {rule.trigger === "SCHEDULE" && <label>Daily time (IST)<input type="time" required value={rule.scheduleTime} onChange={event => updateRule({ scheduleTime: event.target.value })} /></label>}
        {rule.trigger === "INVENTORY" && <label>Minimum quantity changed<input type="number" min={1} value={rule.minQuantity ?? ""} onChange={event => updateRule({ minQuantity: event.target.value ? Number(event.target.value) : undefined })} /></label>}
        <label>Channel<select value={rule.channel} onChange={event => updateRule({ channel: event.target.value as Rule["channel"] })}>
          <option value="BOTH">Staff inbox and email preview</option><option value="INBOX">Staff inbox</option><option value="EMAIL_PREVIEW">Email preview</option>
        </select></label>
        <label><input type="checkbox" checked={rule.enabled} onChange={event => updateRule({ enabled: event.target.checked })} /> Enabled</label>
      </fieldset>
      <button className="primary" disabled={Boolean(busy)}>{selection ? "Save rule" : "Create rule"}</button>
      {selection && <button type="button" className="secondary" onClick={() => { setSelection(undefined); setRule(initialRule); }}>New rule</button>}
    </form></>}
    <h3>Saved rules</h3>
    {rules.length === 0 ? <p>No rules configured.</p> : <ul>{rules.map(item => <li key={item.id}>
      {item.name} · {statusLabel(item.event)} · {item.enabled ? "Enabled" : "Disabled"}{" "}
      {editable && <button type="button" className="secondary" onClick={() => {
        const { id: _id, revision: _revision, ...form } = item; setSelection(item); setRule(form);
      }}>Edit {item.name}</button>}
    </li>)}</ul>}
    <h3>Notification history</h3>
    {events.length === 0 ? <p>No rule matches recorded.</p> : <ul>{events.map(item => <li key={item.id}>
      <details><summary>{item.subject} · {clock(item.createdAt)}</summary><p>{item.message}</p>
        {item.email && <small>Local preview · {item.email.sender} · {item.email.from} · To {item.email.recipient}</small>}
      </details>
    </li>)}</ul>}
    <h3>Job execution history</h3>
    {runs.length === 0 ? <p>No scans recorded.</p> : <ul>{runs.map(run => <li key={run.id}>
      <strong>{run.mode === "MANUAL" ? "Manual scan" : "Scheduled scan"} · {statusLabel(run.status)}</strong> · {clock(run.createdAt)}
      <p>{run.status === "FAILED" ? "The scan ended early. Refresh to see the next scheduled attempt." : `${run.created} notices, ${run.processed} items and ${run.rules} enabled rules in ${run.durationMs} ms.`}</p>
    </li>)}</ul>}
  </details>;
}
