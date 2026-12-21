import { useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { money } from "@/data/commerce";
import { commerceApi, CommerceApiError, saveCommerceDownload } from "@/lib/commerce-api";
import type { PosAction, PosBasket, PosDashboard, PosPinStatus, PosProduct, PosQuote, PosReport, PosSaleDto, PosShift } from "../../../commerce-api/src/local-pos-contract";
import { PosMerchandise } from "./PosMerchandise";
import "./admin-commerce-evidence.css";
import "./admin-pos-workspace.css";

const pos = "/api/v1/admin/pos";
const currency = (paise: string | number) => money(Number(paise) / 100);
const localTime = (value: string) => new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(value));
const label = (value: string) => value.replaceAll("_", " ").toLowerCase();
const message = (reason: unknown) => reason instanceof Error ? reason.message : "The POS request failed.";
const field = (data: FormData, name: string) => String(data.get(name) ?? "").trim();
const paise = (data: FormData, name: string) => Math.round(Number(field(data, name)) * 100);
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const orderRef = <T,>(path: string, query: Record<string, string>) => commerceApi<T>(`${pos}/${path}?${new URLSearchParams(query)}`);
const post = <T,>(path: string, data: unknown) => commerceApi<T>(`${pos}/${path}`, { method: "POST", body: JSON.stringify(data) });

type Command<T = PosAction> = T extends unknown ? Omit<T, "key"> : never;
type Result = { id: string; orderNumber?: string; replay: boolean };
type Submit = (command: Command) => Promise<Result | null>;
type Register = PosDashboard["registers"][number];
type Customer = { id: string; name: string; email: string };
type CartLine = { product: PosProduct; quantity: number };

function Amount({ name, text, minimum = 0 }: { name: string; text: string; minimum?: number }) {
  return <label>{text}<input name={name} required type="number" min={minimum} max="1000000" step="0.01" inputMode="decimal" defaultValue={minimum === 0 ? "0" : ""} /></label>;
}

function ShiftLedger({ shift }: { shift: PosShift }) {
  return <>
    <p>Opened {localTime(shift.openedAt)} · Opening cash {currency(shift.openingMinor)} · Expected cash {currency(shift.expectedMinor)}
      {shift.closingMinor !== null && ` · Counted ${currency(shift.closingMinor)} · Difference ${currency(shift.differenceMinor ?? 0)}`}</p>
    {shift.cashMoves.length > 0 && <details><summary>Recent cash entries</summary><ul>{shift.cashMoves.map((move, index) =>
      <li key={`${move.createdAt}-${index}`}>{label(move.kind)} · {currency(move.amountMinor)} · {move.note} · {localTime(move.createdAt)}</li>)}</ul></details>}
  </>;
}

function Registers({ data, busy, submit, register }: { data: PosDashboard; busy: boolean; submit: Submit; register?: Register }) {
  const shift = register?.shift;
  return <section className="pos-panel">
    <h3>Registers and cash</h3>
    {data.canManage && <details><summary>Add a register</summary><form onSubmit={async event => {
      event.preventDefault();
      const form = event.currentTarget, fields = new FormData(form);
      if (await submit({ action: "REGISTER", code: field(fields, "code"), name: field(fields, "name"), siteId: field(fields, "siteId") })) form.reset();
    }}>
      <div className="pos-fields">
        <label>Store location<select name="siteId" required><option value="">Choose a location</option>{data.sites.map(site => <option key={site.id} value={site.id}>{site.label}</option>)}</select></label>
        <label>Register code<input name="code" pattern="[A-Za-z0-9_\-]{2,24}" required /></label>
        <label>Register name<input name="name" minLength={2} maxLength={80} required /></label>
      </div>
      <button className="secondary" disabled={busy || !data.sites.length}>Create register</button>
    </form></details>}
    {!register && <p>Choose an assigned store register. A manager can create one from a store or primary inventory location.</p>}
    {register && <>
      {data.canManage && <button className="secondary" disabled={busy || register.occupied} type="button"
        onClick={() => void submit({ action: "REGISTER_STATUS", registerId: register.id, active: !register.active })}>{register.active ? "Disable register" : "Enable register"}</button>}
      {!shift && register.occupied && <p role="status">Another cashier has this register open.</p>}
      {!shift && register.active && !register.occupied && <form onSubmit={event => {
        event.preventDefault();
        void submit({ action: "OPEN", registerId: register.id, openingMinor: paise(new FormData(event.currentTarget), "opening") });
      }}><Amount name="opening" text="Opening cash (₹)" /><button className="primary" disabled={busy}>Open shift</button></form>}
      {shift && <>
        <ShiftLedger shift={shift} />
        <details><summary>Record cash in or out</summary><form onSubmit={async event => {
          event.preventDefault();
          const form = event.currentTarget, fields = new FormData(form);
          if (await submit({ action: "CASH_MOVE", shiftId: shift.id, kind: field(fields, "kind") === "OUT" ? "OUT" : "IN",
            amountMinor: paise(fields, "amount"), note: field(fields, "note") })) form.reset();
        }}>
          <div className="pos-fields">
            <label>Movement<select name="kind"><option value="IN">Cash in</option><option value="OUT">Cash out</option></select></label>
            <Amount name="amount" text="Amount (₹)" minimum={0.01} />
            <label>Reason<input name="note" minLength={3} maxLength={200} required /></label>
          </div>
          <button className="secondary" disabled={busy}>Record cash movement</button>
        </form></details>
        <details><summary>Close shift</summary><form onSubmit={event => {
          event.preventDefault();
          void submit({ action: "CLOSE", shiftId: shift.id, closingMinor: paise(new FormData(event.currentTarget), "closing") });
        }}><Amount name="closing" text="Counted cash (₹)" /><button className="secondary" disabled={busy}>Save closing count and close</button></form></details>
      </>}
    </>}
    {data.recentShifts.length > 0 && <details><summary>Recently closed shifts</summary>
      <ul>{data.recentShifts.map(shift => <li key={shift.id}><strong>{data.registers.find(row => row.id === shift.registerId)?.name ?? "Register"}</strong><ShiftLedger shift={shift} /></li>)}</ul>
    </details>}
  </section>;
}

function ProductSearch({ shiftId, select, scan }: { shiftId: string; select: (product: PosProduct) => void; scan?: boolean }) {
  const [results, setResults] = useState<PosProduct[]>([]);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return <div className="pos-search">
    <form onSubmit={async event => {
      event.preventDefault(); setError(""); setResults([]); setPending(true);
      const q = field(new FormData(event.currentTarget), "query");
      try {
        const products = await orderRef<PosProduct[]>("products", { shiftId, q });
        const exact = products.filter(row => row.barcode === q || row.sku === q);
        if (scan && exact.length === 1 && exact[0]!.available > 0) {
          select(exact[0]!);
          if (input.current) input.current.value = "";
        } else {
          setResults(products);
          if (!products.length) setError("No matching products at this register.");
        }
      } catch (reason) { setError(message(reason)); }
      finally { setPending(false); setTimeout(() => input.current?.focus(), 0); }
    }}>
      <label>{scan ? "Scan barcode or find by SKU or product name" : "Find replacement variant"}
        <input name="query" ref={input} type="search" minLength={2} maxLength={80} required />
      </label>
      <button className="secondary" disabled={pending}>{pending ? "Searching…" : "Find item"}</button>
    </form>
    {error && <p role="status">{error}</p>}
    {results.length > 0 && <ul className="pos-matches">{results.map(row => <li key={row.id}>
      <button type="button" className="secondary" disabled={!row.available} onClick={() => { select(row); if (!scan) setResults([]); }}>
        {row.name} · {row.title} · {row.sku} · {currency(row.unitMinor)} · {row.available} in stock
      </button>
    </li>)}</ul>}
  </div>;
}

function Till({ data, shift, busy, submit, onSale }: { data: PosDashboard; shift: PosShift; busy: boolean; submit: Submit; onSale: (orderNumber: string) => void }) {
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [fulfilment, setFulfilment] = useState<PosBasket["fulfilment"]>("TAKEAWAY");
  const [quote, setQuote] = useState<{ basket: PosBasket; totals: PosQuote; tender: "CASH" | "CARD" | "UPI" } | null>(null);
  const [quoting, setQuoting] = useState(false);
  const change = (newCart: CartLine[]) => { setCart(newCart); setQuote(null); };
  const choose = (product: PosProduct) => {
    const match = cart.find(row => row.product.id === product.id);
    if (match && match.quantity >= Math.min(100, product.available)) { toast.error("The cart already contains the available quantity."); return; }
    change(match ? cart.map(row => row === match ? { product, quantity: row.quantity + 1 } : row) : [...cart, { product, quantity: 1 }]);
  };
  return <section className="pos-panel">
    <h3>New sale</h3>
    <ProductSearch shiftId={shift.id} select={choose} scan />
    {data.canLinkCustomer && <details><summary>{customer ? `Customer · ${customer.name}` : "Link an existing customer"}</summary>
      <form onSubmit={async event => {
        event.preventDefault();
        const email = field(new FormData(event.currentTarget), "email");
        try { setCustomer(await orderRef<Customer>("customer", { email })); setQuote(null); }
        catch (reason) { toast.error(message(reason)); }
      }}>
        <label>Customer sign-in email<input type="email" name="email" maxLength={254} required /></label>
        <button className="secondary">Find customer</button>
      </form>
      {customer && <button className="secondary" type="button" onClick={() => { setCustomer(null); setQuote(null); }}>Remove linked customer</button>}
    </details>}
    {cart.length === 0 ? <p>Scan or find a product to start a sale.</p> : <>
      <ul className="pos-cart">{cart.map(({ product, quantity }) => <li key={product.id}>
        <span><strong>{product.name}</strong> · {product.title} · {currency(product.unitMinor)}</span>
        <label>Quantity<input type="number" value={quantity} min={1} max={Math.min(100, product.available)} inputMode="numeric" onChange={event => {
          const value = Math.trunc(Number(event.target.value));
          change(cart.map(row => row.product.id === product.id ? { ...row, quantity: Math.max(1, Math.min(value, 100, product.available)) } : row));
        }} /></label>
        <button className="secondary" type="button" onClick={() => change(cart.filter(row => row.product.id !== product.id))}>Remove</button>
      </li>)}</ul>
      <form onChange={() => setQuote(null)} onSubmit={async event => {
        event.preventDefault(); setQuoting(true); setQuote(null);
        const data = new FormData(event.currentTarget);
        const phone = field(data, "phone").replace(/[\s-]/g, "");
        const basket: PosBasket = {
          shiftId: shift.id, lines: cart.map(row => ({ variantId: row.product.id, quantity: row.quantity })), customerId: customer?.id,
          discountMinor: paise(data, "discount"), fulfilment,
          contact: fulfilment === "TAKEAWAY" ? undefined : { name: field(data, "name"), phone: phone.startsWith("+91") ? phone : `+91${phone}` },
          address: fulfilment === "LOCAL_DELIVERY" ? { line1: field(data, "line1"), city: field(data, "city"), state: field(data, "state"), postalCode: field(data, "postalCode") } : undefined,
        };
        const tender = field(data, "tender") as "CASH" | "CARD" | "UPI";
        try { setQuote({ basket, totals: await post<PosQuote>("quote", basket), tender }); }
        catch (reason) { toast.error(message(reason)); }
        finally { setQuoting(false); }
      }}>
        <fieldset disabled={quoting || busy} className="pos-fields">
          <legend>Fulfilment and test tender</legend>
          <label>Handoff<select value={fulfilment} onChange={event => setFulfilment(event.target.value as PosBasket["fulfilment"])}>
            <option value="TAKEAWAY">Hand over now</option><option value="PICKUP">Store pickup</option><option value="LOCAL_DELIVERY">Local delivery</option>
          </select></label>
          <label>Test tender<select name="tender"><option value="CASH">Cash</option><option value="CARD">Card fixture</option><option value="UPI">UPI fixture</option></select></label>
          {data.canDiscount && <Amount name="discount" text="Manual discount (₹)" />}
          {fulfilment !== "TAKEAWAY" && <>
            <label>Contact name<input name="name" defaultValue={customer?.name} minLength={2} maxLength={100} required /></label>
            <label>Indian contact phone<input name="phone" type="tel" pattern="(\+91)?[6-9][0-9]{9}" required /></label>
          </>}
          {fulfilment === "LOCAL_DELIVERY" && <>
            <label>Street address<input name="line1" minLength={5} maxLength={150} required /></label>
            <label>City<input name="city" minLength={2} maxLength={70} required /></label>
            <label>State<input name="state" minLength={2} maxLength={70} required /></label>
            <label>PIN code<input name="postalCode" inputMode="numeric" pattern="[1-9][0-9]{5}" required /></label>
          </>}
        </fieldset>
        <button className="secondary" disabled={busy || quoting}>{quoting ? "Pricing…" : "Review totals"}</button>
      </form>
      {quote && <div className="pos-totals" aria-live="polite">
        <p>Subtotal {currency(quote.totals.subtotalMinor)} · Discount {currency(quote.totals.discountMinor)} · Tax added {currency(quote.totals.taxMinor)} · Delivery {currency(quote.totals.deliveryMinor)}</p>
        <strong>Total {currency(quote.totals.totalMinor)}</strong>
        <button className="primary" type="button" disabled={busy} onClick={async () => {
          const result = await submit({ action: "SALE", sale: { ...quote.basket, tender: quote.tender, expectedMinor: quote.totals.totalMinor } });
          if (result?.orderNumber) { change([]); setCustomer(null); setFulfilment("TAKEAWAY"); onSale(result.orderNumber); }
        }}>Record {label(quote.tender)} test sale</button>
      </div>}
    </>}
  </section>;
}

function SaleDetails({ sale, data, busy, register, submit }: { sale: PosSaleDto; data: PosDashboard; busy: boolean; register?: Register; submit: Submit }) {
  const [itemId, setItemId] = useState("");
  const [kind, setKind] = useState<"REFUND" | "EXCHANGE">("REFUND");
  const [replacement, setReplacement] = useState<PosProduct | null>(null);
  const chosen = sale.items.find(item => item.id === itemId);
  const shifts = data.registers.filter(entry => entry.siteId === sale.siteId && entry.shift);
  const available = sale.items.filter(item => item.available > 0);
  const step = sale.fulfilment === "PICKUP"
    ? sale.status === "PENDING" ? "READY" : sale.status === "READY" ? "COLLECTED" : null
    : sale.fulfilment === "LOCAL_DELIVERY"
      ? sale.status === "PENDING" ? "DISPATCHED" : sale.status === "DISPATCHED" ? "DELIVERED" : null : null;
  return <article className="pos-sale">
    <header><strong>{sale.orderNumber}</strong><span>{currency(sale.totalMinor)} · {label(sale.tender)} · {label(sale.fulfilment)} · {label(sale.status)}</span></header>
    <p>{sale.location} · {localTime(sale.createdAt)}</p>
    {sale.customer && step && <p>{sale.customer.name} · {sale.customer.phone} · {sale.customer.address}</p>}
    <ul>{sale.items.map(item => <li key={item.id}>{item.quantity} × {item.name} · {item.sku}{item.returned > 0 && ` · ${item.returned} returned`}</li>)}</ul>
    <div className="pos-actions">
      <button className="secondary" type="button" onClick={() => void saveCommerceDownload(`${pos}/sales/${sale.orderId}/receipt`, `${sale.orderNumber}.pdf`).catch(reason => toast.error(message(reason)))}>Download test receipt</button>
      {step && <button className="primary" type="button" disabled={busy} onClick={() => void submit({ action: "HANDOVER", orderId: sale.orderId, step, revision: sale.revision })}>Mark {label(step)}</button>}
    </div>
    {sale.returns.map(row => <div className="pos-return" key={row.id}>
      <p><strong>{label(row.kind)} · {label(row.status)}</strong> · {row.quantity} item(s) · {row.kind === "REFUND" ? currency(row.amountMinor) : row.replacementSku} · {row.reason}</p>
      {data.canReview && row.status === "PENDING" && <form onSubmit={event => {
        event.preventDefault();
        const selected = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        void submit({ action: "DECIDE_RETURN", returnId: row.id, shiftId: field(new FormData(event.currentTarget), "shift"),
          decision: selected?.value === "REJECT" ? "REJECT" : "APPLY" });
      }}>
        <label>Review register<select name="shift" required><option value="">Choose an open shift at this location</option>{shifts.map(entry => <option key={entry.id} value={entry.shift!.id}>{entry.name}</option>)}</select></label>
        <div className="pos-actions"><button className="primary" value="APPLY" disabled={busy}>Approve and apply</button><button className="secondary" value="REJECT" disabled={busy}>Reject</button></div>
      </form>}
    </div>)}
    {sale.status === "COMPLETE" && available.length > 0 && <details><summary>Request a refund or exchange</summary>
      <div className="pos-fields">
        <label>Order item<select value={itemId} onChange={event => { setItemId(event.target.value); setReplacement(null); }}><option value="">Choose an item</option>
          {available.map(item => <option key={item.id} value={item.id}>{item.name} · {item.sku} · {item.available} available</option>)}</select></label>
        <label>Return type<select value={kind} onChange={event => { setKind(event.target.value === "EXCHANGE" ? "EXCHANGE" : "REFUND"); setReplacement(null); }}>
          <option value="REFUND">Refund to original test tender</option><option value="EXCHANGE">Same-price variant exchange</option>
        </select></label>
      </div>
      {kind === "EXCHANGE" && (register?.shift && register.siteId === sale.siteId
        ? <><ProductSearch shiftId={register.shift.id} select={setReplacement} />{replacement && <p>Replacement · {replacement.name} · {replacement.sku}</p>}</>
        : <p>Open or choose a register at the original sale location to find a replacement.</p>)}
      <form key={itemId} onSubmit={async event => {
        event.preventDefault();
        const form = event.currentTarget, fields = new FormData(form);
        if (await submit({ action: "REQUEST_RETURN", orderId: sale.orderId, itemId, kind, quantity: Number(field(fields, "quantity")),
          reason: field(fields, "reason"), restock: fields.has("restock"), replacementId: kind === "EXCHANGE" ? replacement?.id : undefined })) {
          form.reset(); setItemId(""); setReplacement(null);
        }
      }}>
        <div className="pos-fields">
          <label>Quantity<input name="quantity" type="number" min={1} max={chosen?.available ?? 1} defaultValue={1} required /></label>
          <label>Reason<input name="reason" minLength={3} maxLength={200} required /></label>
          <label className="pos-checkbox"><input name="restock" type="checkbox" /> Restock the inspected item on approval</label>
        </div>
        <button className="secondary" disabled={busy || !chosen || (kind === "EXCHANGE" && !replacement)}>Send to manager for review</button>
      </form>
    </details>}
  </article>;
}

function Report() {
  const [report, setReport] = useState<PosReport | null>(null);
  const [busy, setBusy] = useState(false);
  return <section className="pos-panel">
    <h3>Test tender and settlement report</h3>
    <form onSubmit={async event => {
      event.preventDefault(); setBusy(true);
      const fields = new FormData(event.currentTarget);
      try { setReport(await orderRef<PosReport>("report", { from: field(fields, "from"), through: field(fields, "through") })); }
      catch (reason) { toast.error(message(reason)); }
      finally { setBusy(false); }
    }}>
      <div className="pos-fields"><label>From (IST)<input name="from" type="date" required defaultValue={today()} /></label>
        <label>Through (IST)<input name="through" type="date" required defaultValue={today()} /></label></div>
      <button className="secondary" disabled={busy}>Run report</button>
    </form>
    {report && <>
      <button className="secondary" type="button" onClick={() => void saveCommerceDownload(
        `${pos}/report.csv?${new URLSearchParams({ from: report.from, through: report.through })}`, "pos-fixture-report.csv"
      ).catch(reason => toast.error(message(reason)))}>Download CSV</button>
      {report.rows.length === 0 ? <p>No test sales or adjustments in this range.</p> : <div className="pos-table-wrap" tabIndex={0} role="region" aria-label="POS test tenders by day, site, and register">
        <table>
          <thead><tr><th scope="col">IST date</th><th scope="col">Site</th><th scope="col">Register</th><th scope="col">Tender</th><th scope="col">Sales</th><th scope="col">Refunds</th><th scope="col">Exchanges</th><th scope="col">Net</th></tr></thead>
          <tbody>{report.rows.map(row => <tr key={`${row.day}:${row.site}:${row.register}:${row.tender}`}>
            <td>{row.day}</td><td>{row.site}</td><td>{row.register}</td><td>{row.tender}</td><td>{row.sales} · {currency(row.salesMinor)}</td>
            <td>{row.refunds} · {currency(row.refundMinor)}</td><td>{row.exchanges}</td><td>{currency(row.netMinor)}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </>}
  </section>;
}

function RegisterPin({ status, onChange, selected }: { status: PosPinStatus; onChange: (value: PosPinStatus) => Promise<void>; selected: boolean }) {
  const [waiting, setWaiting] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [problem, setProblem] = useState("");
  const setup = !status.configured || rotating;
  const clear = async () => {
    setWaiting(true); setProblem("");
    try { await onChange(await post<PosPinStatus>("pin/lock", {})); }
    catch (reason) { setProblem(message(reason)); }
    finally { setWaiting(false); }
  };
  return <section className="pos-panel" aria-label="Staff register PIN">
    {selected && <div className="pos-actions">
      <span>Register unlocked until {status.expiresAt && localTime(status.expiresAt)}</span>
      <button type="button" className="secondary" disabled={waiting} onClick={() => void clear()}>Lock register</button>
      <button type="button" className="secondary" disabled={waiting} onClick={() => { setProblem(""); setRotating(value => !value); }}>{rotating ? "Cancel PIN change" : "Change PIN"}</button>
    </div>}
    {(!selected || rotating) && <>
      <h3>{setup ? "Set a staff register PIN" : "Unlock the register"}</h3>
      <p>{setup ? "Choose six digits. Setting or changing the PIN requires a recent sign-in." : "Enter your staff register PIN to access the till and sales."}</p>
      <form onSubmit={async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const pin = field(new FormData(form), "pin");
        setWaiting(true); setProblem("");
        try {
          await onChange(await post<PosPinStatus>(setup ? "pin/setup" : "pin/unlock", { pin }));
          setRotating(false);
        } catch (reason) { setProblem(message(reason)); }
        finally { form.reset(); setWaiting(false); }
      }}>
        <label>Staff register PIN<input name="pin" type="password" inputMode="numeric" autoComplete={setup ? "new-password" : "off"} pattern="[0-9]{6}" maxLength={6} required /></label>
        <button className="primary" disabled={waiting}>{setup ? "Save PIN and unlock" : "Unlock register"}</button>
      </form>
    </>}
    {problem && <p role="alert">{problem}</p>}
  </section>;
}

export default function AdminPosWorkspace() {
  const [data, setData] = useState<PosDashboard | null>(null);
  const [initialError, setInitialError] = useState("");
  const [registerId, setRegisterId] = useState("");
  const [number, setNumber] = useState("");
  const [found, setFound] = useState<PosSaleDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [pin, setPin] = useState<PosPinStatus | null>(null);
  const pending = useRef(new Map<string, string>());
  const active = useRef(false);
  const refresh = async () => {
    const updated = await commerceApi<PosDashboard>(pos);
    setData(updated);
    return updated;
  };
  useEffect(() => {
    let mounted = true;
    void commerceApi<PosDashboard>(pos).then(async result => {
      const status = result.canSell ? await commerceApi<PosPinStatus>(`${pos}/pin`) : null;
      if (mounted) { setData(result); setPin(status); }
    })
      .catch(reason => { if (mounted) setInitialError(message(reason)); });
    return () => { mounted = false; };
  }, []);
  useEffect(() => {
    if (!pin?.expiresAt || !pin.unlocked) return;
    const timer = setTimeout(() => {
      setPin({ configured: true, unlocked: false, expiresAt: null });
      setFound(null);
    }, Math.max(0, Date.parse(pin.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [pin]);
  const updatePin = async (status: PosPinStatus) => {
    setPin(status);
    if (status.unlocked) await refresh();
    else setFound(null);
  };
  const find = async (next: string) => { setFound(await orderRef<PosSaleDto>("sales", { number: next })); };
  const submit: Submit = async action => {
    if (active.current) return null;
    const signature = JSON.stringify(action);
    const key = pending.current.get(signature) ?? crypto.randomUUID();
    pending.current.set(signature, key);
    active.current = true; setBusy(true);
    try {
      const result = await post<Result>("operations", { ...action, key });
      pending.current.delete(signature);
      toast.success(result.orderNumber ? `Test sale recorded · ${result.orderNumber}` : "POS change saved");
      try {
        await refresh();
        if (found) await find(found.orderNumber);
      } catch (reason) { toast.error(message(reason)); }
      return result;
    } catch (reason) {
      if (reason instanceof CommerceApiError && reason.code === "POS_REGISTER_LOCKED") {
        setPin({ configured: true, unlocked: false, expiresAt: null });
        setFound(null);
      }
      toast.error(message(reason));
      return null;
    } finally { active.current = false; setBusy(false); }
  };
  const search = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try { await find(number); } catch (reason) { setFound(null); toast.error(message(reason)); }
  };
  if (initialError) return <section className="admin-commerce-evidence"><h2>Point of sale</h2><p role="alert">{initialError}</p></section>;
  if (!data) return <p role="status">Loading point of sale…</p>;
  const register = data.registers.find(row => row.id === registerId) ?? data.registers.find(row => row.shift) ?? data.registers[0];
  return <section className="admin-commerce-evidence pos-workspace">
    <h2>Point of sale</h2>
    <p>Local test workspace. Cash, card and UPI entries simulate tender. Set up register locations and staff assignments in the warehouse workspace.</p>
    {data.canReadMerchandise && <PosMerchandise sites={data.sites} canEdit={data.canEditMerchandise === true} />}
    {data.canSell && pin && <RegisterPin status={pin} selected={pin.unlocked} onChange={updatePin} />}
    {data.canSell && pin?.unlocked && <>
      <label className="pos-register">Register<select value={register?.id ?? ""} onChange={event => setRegisterId(event.target.value)} disabled={busy}>
        {!data.registers.length && <option value="">No assigned registers</option>}
        {data.registers.map(row => <option key={row.id} value={row.id}>{data.sites.find(site => site.id === row.siteId)?.label} · {row.name} · {row.active ? row.occupied ? "Open" : "Closed" : "Disabled"}</option>)}
      </select></label>
      <Registers data={data} busy={busy} submit={submit} register={register} />
      {register?.shift && <Till key={register.shift.id} data={data} shift={register.shift} busy={busy} submit={submit}
        onSale={ref => { setNumber(ref); void find(ref).catch(reason => toast.error(message(reason))); }} />}
      <section className="pos-panel">
        <h3>Sales, fulfilment and returns</h3>
        <form onSubmit={search}><label>Find by POS order number<input value={number} onChange={event => setNumber(event.target.value.toUpperCase())}
          required pattern="POS-[A-F0-9]{24}" placeholder="POS-…" /></label><button className="secondary">Find sale</button></form>
        {found && <SaleDetails key={found.orderId} data={data} sale={found} submit={submit} busy={busy} register={register} />}
        <h4>Recent sales</h4>
        {data.sales.length ? <ul className="pos-matches">{data.sales.map(sale => <li key={sale.orderId}><button type="button" className="secondary"
          onClick={() => { setNumber(sale.orderNumber); setFound(sale); }}>{sale.orderNumber} · {currency(sale.totalMinor)} · {label(sale.status)}</button></li>)}</ul> : <p>No sales yet.</p>}
      </section>
    </>}
    {data.canReport && <Report />}
  </section>;
}
