import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { CommerceApiError, commerceApi } from "@/lib/commerce-api";

const path = "/api/v1/admin/local-apps";
const scopes = {
  CATALOG_READ: "Read catalog",
  ORDER_STATUS_READ: "Read order status",
  WEBHOOKS_READ: "Read webhook inbox",
  FINANCE_EXPORT_READ: "Export finance reports",
  CRM_EXPORT_READ: "Export consenting test contacts",
  ERP_STOCK_READ: "Read warehouse inventory",
} as const;
const events = ["ORDER_CONFIRMED", "ORDER_STATE", "PRODUCT_CHANGE", "PAYMENT_REFUND", "STOCK_CHANGE"] as const;

type Scope = keyof typeof scopes;
type Plan = "FREE" | "STANDARD";
type Webhook = { id: string; event: string; sink: string };
type LocalApp = {
  id: string; name: string; status: "ACTIVE" | "REMOVED"; scopes: Scope[]; plan: Plan; monthlyMinor: number;
  revision: number; credentials: { id: string; suffix: string }[]; webhooks: Webhook[];
};
type Invoice = { month: string; plan: Plan; amountMinor: number; issuedAt: string };
type Usage = { day: string; route: string; total: number };
type Delivery = {
  id: string; state: "PENDING" | "DELIVERED"; attempts: number; nextAt: string; payload: { type: string };
  history: { number: number; status: number; createdAt: string }[];
};

const newApp = { name: "", plan: "FREE" as Plan, scopes: ["CATALOG_READ"] as Scope[] };
const readable = (value: string) => value.toLowerCase().replaceAll("_", " ");
const date = (value: string) => new Date(value).toLocaleString();
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

export function AdminLocalApps() {
  const [apps, setApps] = useState<LocalApp[]>();
  const [catalog, setCatalog] = useState<typeof newApp[]>([]);
  const [preset, setPreset] = useState("");
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [secret, setSecret] = useState("");
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [usage, setUsage] = useState<Usage[]>([]);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const title = useId();
  const app = apps?.find(row => row.id === selected);

  const load = useCallback(async (signal?: AbortSignal) => {
    const [rows, templates] = await Promise.all([
      commerceApi<LocalApp[]>(path, { signal }), commerceApi<typeof newApp[]>(`${path}/marketplace`, { signal }),
    ]);
    if (!signal?.aborted) { setApps(rows); setCatalog(templates); }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).catch(reason => {
      if (controller.signal.aborted) return;
      if (reason instanceof CommerceApiError && reason.status === 404) setUnavailable(true);
      else setError(reason instanceof Error ? reason.message : "Unable to load test apps.");
    });
    return () => controller.abort();
  }, [load]);
  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    const url = `${path}/${selected}`;
    void Promise.all([
      commerceApi<Invoice[]>(`${url}/billing`, { signal: controller.signal }),
      commerceApi<Usage[]>(`${url}/usage`, { signal: controller.signal }),
      commerceApi<Delivery[]>(`${url}/deliveries?page=${page}`, { signal: controller.signal }),
    ]).then(([billing, records, results]) => {
      if (!controller.signal.aborted) { setInvoices(billing); setUsage(records); setDeliveries(results); }
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Unable to load app activity.");
    });
    return () => controller.abort();
  }, [selected, page, revision]);

  if (unavailable) return null;
  const endpoint = app ? `${path}/${app.id}` : path;
  function select(id: string) {
    setSelected(id); setPreset(""); setSecret(""); setNotice(""); setError(""); setPage(1); setInvoices([]); setUsage([]); setDeliveries([]);
  }
  async function act(run: () => Promise<unknown>, confirmation: string) {
    setBusy(true); setError(""); setNotice("");
    try { await run(); await load(); setRevision(value => value + 1); setNotice(confirmation); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "The app action failed."); }
    finally { setBusy(false); }
  }
  const change = (suffix: string, method = "POST", body?: object) =>
    commerceApi<unknown>(endpoint + suffix, { method, ...(body && { body: JSON.stringify(body) }) });

  return <section className="panel" aria-labelledby={title}>
    <div className="panel-head"><h2 id={title}>Local app integrations</h2><a className="secondary" href="/api/v1/headless/contract" target="_blank" rel="noreferrer">API reference</a></div>
    {error && <p className="settings-error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!apps ? <button type="button" className="secondary" disabled={busy} onClick={() => void act(() => load(), "Apps loaded")}>{busy ? "Loading apps…" : "Load apps"}</button> : <>
      <label>Installed apps <select value={selected} disabled={busy} onChange={event => select(event.target.value)}>
        <option value="">Install an app</option>
        {apps.map(row => <option key={row.id} value={row.id}>{row.name}{row.status === "REMOVED" ? " (uninstalled)" : ""}</option>)}
      </select></label>
      {!app && catalog.length > 0 && <label>App marketplace <select value={preset} disabled={busy} onChange={event => setPreset(event.target.value)}>
        <option value="">Custom app</option>{catalog.map(item => <option key={item.name}>{item.name}</option>)}
      </select></label>}
      <AppConfiguration key={app ? `${app.id}:${app.revision}` : preset} app={app} preset={catalog.find(item => item.name === preset)} busy={busy} save={values => void act(async () => {
        const row = await commerceApi<LocalApp>(endpoint, { method: app ? "PUT" : "POST",
          body: JSON.stringify(app ? { ...values, active: true, revision: app.revision } : values) });
        if (!app) select(row.id);
      }, app ? "App configuration saved" : "Local app installed")} />
      {app?.status === "ACTIVE" && <>
        <div className="theme-editor-buttons">
          <button type="button" className="secondary" disabled={busy} onClick={() => void act(() => change("", "PUT", {
            name: app.name, scopes: app.scopes, plan: app.plan, active: false, revision: app.revision,
          }).then(() => setSecret("")), "App uninstalled and access revoked")}>Uninstall app</button>
        </div>
        <h3>API key</h3>
        <p>{app.credentials[0] ? `Active key ending in ${app.credentials[0].suffix}` : "No active key"}</p>
        <div className="theme-editor-buttons">
          <button type="button" className="secondary" disabled={busy} onClick={() => void act(async () => {
            const result = await commerceApi<{ key: string }>(`${endpoint}/keys`, { method: "POST" });
            setSecret(result.key);
          }, "New key issued")}>{app.credentials.length ? "Rotate key" : "Create key"}</button>
          <button type="button" className="secondary" disabled={busy || !app.credentials.length} onClick={() => void act(
            () => change("/keys", "DELETE").then(() => setSecret("")), "Key revoked")}>Revoke key</button>
        </div>
        <RevealedSecret key={secret} secret={secret} hide={() => setSecret("")} />
        <h3>Webhook subscriptions</h3>
        <form className="campaign-form" onSubmit={event => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          void act(async () => {
            const result = await commerceApi<{ secret: string }>(`${endpoint}/webhooks`, { method: "POST",
              body: JSON.stringify({ event: values.get("event"), sink: values.get("sink") }) });
            setSecret(result.secret);
          }, "Webhook subscription saved");
        }}>
          <div className="form-row">
            <label>Commerce event <select name="event">{events.map(value => <option key={value} value={value}>{readable(value)}</option>)}</select></label>
            <label>Test receiver <select name="sink"><option value="INBOX">Local inbox</option><option value="RETRY_ONCE">Local inbox after one simulated retry</option></select></label>
            <button className="secondary" disabled={busy}>Subscribe</button>
          </div>
        </form>
        {app.webhooks.map(row => <p key={row.id}>{readable(row.event)} · {readable(row.sink)}{" "}
          <button type="button" className="secondary" disabled={busy} onClick={() => void act(
            () => change(`/webhooks/${row.id}`, "DELETE"), "Subscription disabled")}>Disable {readable(row.event)}</button>
        </p>)}
        <button type="button" className="secondary" disabled={busy} onClick={() => {
          setBusy(true); setError("");
          void commerceApi<{ queued: number; delivered: number; retrying: number }>(`${endpoint}/scan`, { method: "POST" })
            .then(result => { setRevision(value => value + 1); setNotice(`${result.queued} queued, ${result.delivered} delivered, ${result.retrying} waiting for retry`); })
            .catch(reason => setError(reason instanceof Error ? reason.message : "Unable to process webhook deliveries."))
            .finally(() => setBusy(false));
        }}>Process webhook events</button>
      </>}
      {app && <>
        <h3>Test billing</h3>
        {invoices.length ? <ul>{invoices.map(row => <li key={row.month}>{row.month} · {row.plan} · {money.format(row.amountMinor / 100)}</li>)}</ul> : <p>No test invoices issued.</p>}
        {app.status === "ACTIVE" && <button type="button" className="secondary" disabled={busy} onClick={() => void act(
          () => change("/billing", "POST", { month: new Date().toISOString().slice(0, 7) }), "Test invoice issued")}>Issue this month's test invoice</button>}
        <h3>API requests</h3>
        {usage.length ? <ul>{usage.map(row => <li key={`${row.day}:${row.route}`}>{row.day.slice(0, 10)} UTC · {readable(row.route)} · {row.total} requests</li>)}</ul> : <p>No requests recorded.</p>}
        <h3>Delivery attempts</h3>
        {deliveries.length ? <ul>{deliveries.map(row => <li key={row.id}>{readable(row.payload.type)} · {readable(row.state)} · {row.attempts} attempts
          {row.history.length > 0 && <ul>{row.history.map(attempt => <li key={attempt.number}>HTTP {attempt.status} · {date(attempt.createdAt)}</li>)}</ul>}
          {row.state === "PENDING" && app.status === "ACTIVE" && <button type="button" className="secondary" disabled={busy} onClick={() => void act(
            () => change(`/deliveries/${row.id}/retry`), "Retry queued. Process events to deliver it now.")}>Queue retry</button>}
        </li>)}</ul> : <p>No deliveries on this page.</p>}
        <div className="theme-editor-buttons">
          <button className="secondary" disabled={page <= 1 || busy} type="button" onClick={() => setPage(value => value - 1)}>Previous deliveries</button>
          <button className="secondary" disabled={deliveries.length < 25 || busy} type="button" onClick={() => setPage(value => value + 1)}>Next deliveries</button>
        </div>
      </>}
    </>}
  </section>;
}

function RevealedSecret({ secret, hide }: { secret: string; hide: () => void }) {
  const [copied, setCopied] = useState(false);
  if (!secret) return null;
  return <div className="campaign-form">
    <label>One-time credential <input value={secret} readOnly onFocus={event => event.target.select()} /></label>
    <div className="theme-editor-buttons">
      <button type="button" className="secondary" onClick={() => void navigator.clipboard?.writeText(secret).then(() => setCopied(true), () => setCopied(false))}>{copied ? "Copied" : "Copy credential"}</button>
      <button type="button" className="secondary" onClick={hide}>Hide credential</button>
    </div>
  </div>;
}

function AppConfiguration({ app, preset, busy, save }: { app?: LocalApp; preset?: typeof newApp; busy: boolean; save: (data: typeof newApp) => void }) {
  const [config, setConfig] = useState(app ? { name: app.name, plan: app.plan, scopes: app.scopes } : preset ?? newApp);
  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); save(config); }

  return <form className="campaign-form" onSubmit={submit}>
    <fieldset disabled={busy}>
      <legend>{app ? "App configuration" : "Install a custom app"}</legend>
      <div className="form-row">
        <label>App name <input required minLength={3} maxLength={80} value={config.name} onChange={event => setConfig({ ...config, name: event.target.value })} /></label>
        <label>Test plan <select value={config.plan} onChange={event => setConfig({ ...config, plan: event.target.value as Plan })}>
          <option value="FREE">Free · 50 requests per day</option>
          <option value="STANDARD">Standard · {money.format(99)} per test month · 500 requests per day</option>
        </select></label>
      </div>
      <fieldset><legend>Permissions</legend>{(Object.keys(scopes) as Scope[]).map(scope => <label key={scope}>
        <input type="checkbox" checked={config.scopes.includes(scope)} onChange={event => setConfig({ ...config,
          scopes: event.target.checked ? [...config.scopes, scope] : config.scopes.filter(value => value !== scope),
        })} /> {scopes[scope]}
      </label>)}</fieldset>
      <button type="submit" className="primary" disabled={!config.scopes.length}>{app ? (app.status === "REMOVED" ? "Reinstall app" : "Save configuration") : "Install app"}</button>
    </fieldset>
  </form>;
}
