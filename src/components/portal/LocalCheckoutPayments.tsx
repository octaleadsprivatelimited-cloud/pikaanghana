import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { money } from "@/data/commerce";
import { commerceApi } from "@/lib/commerce-api";
import { localCampaignHost } from "@/lib/local-campaign-tracking";
import { fixtureInstruments, simulatedPaymentMethods, type FixtureInstrument, type FixturePaymentOrder, type SimulatedPaymentMethod } from "../../../commerce-api/src/local-checkout-payment-contract";
import "./trade-workspace.css";

const account = "/api/v1/account/test-payments";
const admin = "/api/v1/admin/payments/simulator";
export const savedFixtureInstrumentsChanged = "pikaanghana:saved-fixture-instruments-changed";
const errorText = (error: unknown) => error instanceof Error ? error.message : "The payment simulator could not complete the request.";
const request = <T,>(path: string, method: string, body?: unknown) => commerceApi<T>(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
type FixtureAccount = { settings: { enabled: boolean }; saved: FixtureInstrument[]; available: FixtureInstrument[]; orders: FixturePaymentOrder[] };
type AdminView = { settings: { enabled: boolean; mode: "AUTO" | "MANUAL"; revision: number }; orders: FixturePaymentOrder[] };

function FixtureChooser({ method, saved, send, busy }: { method: SimulatedPaymentMethod; saved: FixtureInstrument[]; send: (value: string) => void; busy: boolean }) {
  const options = fixtureInstruments.filter(row => row.method === method);
  return <form className="trade-form" onSubmit={event => {
    event.preventDefault();
    send(String(new FormData(event.currentTarget).get("instrument")));
  }}><label>Sample payment instrument<select name="instrument" defaultValue={saved.find(row => row.method === method)?.id || options[0]?.id} disabled={busy} required>
    {options.map(option => <option value={option.id} key={option.id}>{option.label}{saved.some(row => row.id === option.id) ? " · Saved" : ""}</option>)}
  </select></label><button className="trade-primary" disabled={busy}>Authorize sample payment</button></form>;
}

export function TestPaymentConfirmation({ id, mode, method, number, total, onPaid }: {
  id: string; mode: "AUTO" | "MANUAL"; method: SimulatedPaymentMethod; number: string; total: number; onPaid: () => void;
}) {
  const [data, setData] = useState<FixtureAccount>();
  const [payment, setPayment] = useState<FixturePaymentOrder>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void commerceApi<FixtureAccount>(account, { signal: controller.signal }).then(result => { if (!controller.signal.aborted) { setData(result); setPayment(result.orders.find(row => row.id === id)); } })
      .catch(reason => { if (!controller.signal.aborted) setError(errorText(reason)); });
    return () => controller.abort();
  }, [id]);
  const execute = async (instrumentId?: string) => {
    setBusy(true); setError("");
    try {
      const next = instrumentId ? await request<FixturePaymentOrder>(`${account}/${id}/authorize`, "POST", { instrumentId }) : await commerceApi<FixturePaymentOrder>(`${account}/${id}`);
      setPayment(next);
      if (next.paid) onPaid();
    } catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  };
  return <main className="trade-page trade-workspace">
    <section className="trade-block">
      <h1>Local {simulatedPaymentMethods[method]} payment</h1>
      <p>Order {number} · {money(total)}. Use the supplied test instrument.</p>
      {error && <p role="alert">{error}</p>}
      {payment?.paymentStatus === "AUTHORIZED" ? <p role="status">Test payment authorized. The store can capture it in Payments.</p> :
        (!payment || payment.status === "PAYMENT_PENDING") && data?.settings.enabled && <FixtureChooser method={method} saved={data.saved} send={instrumentId => void execute(instrumentId)} busy={busy} />}
      <div className="trade-actions"><button type="button" disabled={busy} onClick={() => void execute()}>Check {mode === "MANUAL" ? "capture" : "payment"} status</button>
        <Link to="/account" className="trade-link">My account</Link></div>
    </section>
  </main>;
}

export function SavedTestPayments() {
  const [local, setLocal] = useState(false);
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<FixtureAccount>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => { setLocal(localCampaignHost()); }, []);
  const reload = async () => { setError(""); try { setData(await commerceApi<FixtureAccount>(account)); } catch (reason) { setError(errorText(reason)); } };
  const actions = async (operation: () => Promise<unknown>, message: string, instrumentsChanged = false) => {
    setBusy(true); setError(""); setNotice("");
    try {
      await operation();
      if (instrumentsChanged) window.dispatchEvent(new Event(savedFixtureInstrumentsChanged));
      await reload(); setNotice(message);
    }
    catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  };
  if (!local) return null;
  return <details className="panel trade-workspace trade-block" onToggle={event => { setOpen(event.currentTarget.open); if (event.currentTarget.open) void reload(); }}>
    <summary>Local test payments and saved instruments</summary>
    {open && <div className="trade-workspace">
      {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
      {!data && !error && <p role="status">Loading test payments…</p>}
      {data && <>
        <p>Saved instruments are named fixtures for local checkout. Enter payment information only at the store’s live payment provider.</p>
        <form className="trade-form" onSubmit={event => {
          event.preventDefault();
          const instrumentId = String(new FormData(event.currentTarget).get("instrument"));
          void actions(() => request(`${account}/saved`, "POST", { instrumentId }), "Test instrument saved.", true);
        }}><label>Sample instrument<select name="instrument" required><option value="">Choose a fixture</option>
          {data.available.filter(row => !data.saved.some(saved => saved.id === row.id)).map(row => <option key={row.id} value={row.id}>{row.label}</option>)}
        </select></label><button type="submit" disabled={busy || data.available.length === data.saved.length}>Save test instrument</button></form>
        <ul className="trade-list">{data.saved.map(row => <li key={row.id} className="trade-line"><span>{row.label}</span>
          <button type="button" disabled={busy} onClick={() => void actions(() => request(`${account}/saved/${row.id}`, "DELETE"), "Test instrument removed.", true)}>Remove {row.label}</button></li>)}</ul>
        <h3>Recent sample orders</h3>
        {!data.orders.length && <p>No sample payments yet.</p>}
        <ul className="trade-list">{data.orders.map(order => <li key={order.id} className="trade-block">
          <p>{order.number} · {simulatedPaymentMethods[order.method]} · {money(order.total)} · {order.paymentStatus.toLowerCase()}</p>
          {data.settings.enabled && order.status === "PAYMENT_PENDING" && order.paymentStatus === "CREATED" && <FixtureChooser method={order.method} saved={data.saved} busy={busy}
            send={instrumentId => void actions(() => request(`${account}/${order.id}/authorize`, "POST", { instrumentId }), "Sample payment updated.")} />}
        </li>)}</ul>
        <button type="button" onClick={() => void reload()} disabled={busy}>Refresh test payments</button>
      </>}
    </div>}
  </details>;
}

export function AdminPaymentSimulator({ canUpdate }: { canUpdate: boolean }) {
  const [local, setLocal] = useState(false);
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<AdminView>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => { setLocal(localCampaignHost()); }, []);
  const reload = async () => { setError(""); try { setData(await commerceApi<AdminView>(admin)); } catch (reason) { setError(errorText(reason)); } };
  const action = async (operation: () => Promise<unknown>, message: string) => {
    setBusy(true); setError(""); setNotice("");
    try { await operation(); await reload(); setNotice(message); } catch (reason) { setError(errorText(reason)); } finally { setBusy(false); }
  };
  if (!local) return null;
  return <details className="panel trade-workspace trade-block" onToggle={event => { setOpen(event.currentTarget.open); if (event.currentTarget.open) void reload(); }}>
    <summary>Local payment simulator</summary>
    {open && <div className="trade-workspace">
      {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
      <p>Offer sample UPI, card, net banking and wallet choices to verified customers on localhost. Capture changes the saved test order and inventory.</p>
      {!data && !error && <p role="status">Loading payment simulator…</p>}
      {data && <>
        {canUpdate && <form key={data.settings.revision} className="trade-form" onSubmit={event => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          void action(() => request(admin, "PUT", { enabled: fields.has("enabled"), mode: fields.get("mode"), revision: data.settings.revision }), "Simulator settings saved.");
        }}><label><input type="checkbox" name="enabled" defaultChecked={data.settings.enabled} /> Enable test payment methods</label>
          <label>Capture mode<select name="mode" defaultValue={data.settings.mode}><option value="AUTO">Automatically capture after authorization</option><option value="MANUAL">Authorize and capture separately</option></select></label>
          <button className="trade-primary" disabled={busy}>Save simulator settings</button></form>}
        <h3>Recent sample payments</h3>
        {!data.orders.length && <p>No sample orders yet.</p>}
        <ul className="trade-list">{data.orders.map(order => <li className="trade-line" key={order.id}>
          <span>{order.number} · {simulatedPaymentMethods[order.method]} · {money(order.total)} · {order.paymentStatus.toLowerCase()}</span>
          {data.settings.enabled && canUpdate && order.mode === "MANUAL" && order.paymentStatus === "AUTHORIZED" && <button type="button" disabled={busy} onClick={() => void action(() =>
            request(`${admin}/${order.id}/capture`, "POST", { confirmed: true }), "Test payment captured.")}>Capture {order.number}</button>}
        </li>)}</ul>
        <button type="button" onClick={() => void reload()} disabled={busy}>Refresh sample payments</button>
      </>}
    </div>}
  </details>;
}
